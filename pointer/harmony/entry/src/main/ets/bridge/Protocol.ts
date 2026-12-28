// Shared by the ArkTS adapter and the Node test runner. No OS APIs here.
export class Packet {
  version: number = 1
  id: string = ''
  session: string = ''
  op: string = ''
  revision: number = 0
  deadline: number = 0
  text: string = ''
}
export class Reply {
  version: number = 1
  id: string = ''
  session: string = ''
  code: string = 'denied'
  revision: number = 0
  text: string = ''
}
export interface Board {
  allowed(): boolean
  revision(): number
  read(): Promise<string>
  write(value: string): Promise<void>
}

export function safeText(value: string): boolean {
  if (typeof value !== 'string' || value.length < 1 || value.length > 32768) return false
  let size = 0
  for (let i = 0; i < value.length; ++i) {
    const c = value.charCodeAt(i)
    if (c === 0) return false
    if (c < 128) size += 1
    else if (c < 2048) size += 2
    else if (c >= 0xd800 && c <= 0xdbff) {
      if (++i >= value.length) return false
      const low = value.charCodeAt(i)
      if (low < 0xdc00 || low > 0xdfff) return false
      size += 4
    } else if (c >= 0xdc00 && c <= 0xdfff) return false
    else size += 3
    if (size > 32768) return false
  }
  return true
}
function token(value: string): boolean {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value)
}
export function valid(p: Packet, now: number): boolean {
  if (!p || p.version !== 1 || !token(p.session) || !token(p.id)) return false
  if (!Number.isSafeInteger(p.deadline) || p.deadline <= now || p.deadline > now + 7500) return false
  if (!Number.isSafeInteger(p.revision) || p.revision < 0) return false
  if (p.op === 'push') return safeText(p.text)
  return (p.op === 'hello' || p.op === 'pull') && p.text === ''
}

export class Protocol {
  private session: string = ''
  private seen: string[] = []
  private active: boolean = true
  stop(): void {
    this.active = false
    this.session = ''
  }
  async exchange(p: Packet, board: Board): Promise<Reply | null> {
    if (!this.active || !valid(p, Date.now()) || this.seen.indexOf(p.id) !== -1) return null
    if (p.op !== 'hello' && this.session !== p.session) return null
    this.seen.push(p.id)
    if (this.seen.length > 64) this.seen.shift()
    let a = new Reply()
    a.id = p.id
    a.session = p.session
    if (!board.allowed()) return a
    const before = board.revision()
    a.revision = before
    if (p.op === 'hello') {
      this.session = p.session
      a.code = 'ready'
    } else if (p.op === 'push') {
      if (before !== p.revision) {
        a.code = 'conflict'
      } else {
        if (!this.active || Date.now() >= p.deadline || !board.allowed()) return null
        await board.write(p.text)
        if (!this.active || Date.now() >= p.deadline || !board.allowed()) return null
        a.revision = board.revision()
        a.code = 'stored'
      }
    } else if (p.revision === before) {
      a.code = 'same'
    } else {
      const value = await board.read()
      if (!this.active || this.session !== p.session || Date.now() >= p.deadline ||
          !board.allowed() || board.revision() !== before) return null
      if (safeText(value)) {
        a.code = 'text'
        a.text = value
      } else {
        a.code = 'skip'
      }
    }
    return a
  }
}
