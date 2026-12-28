import { abilityAccessCtrl, bundleManager, Permissions } from '@kit.AbilityKit'
import { pasteboard } from '@kit.BasicServicesKit'
import { fileIo as fs } from '@kit.CoreFileKit'
import { Board, Packet, Protocol, Reply, valid } from './Protocol'

export const READ_BOARD: Permissions = 'ohos.permission.READ_PASTEBOARD'

class LocalBoard implements Board {
  private token: number = bundleManager.getBundleInfoForSelfSync(
    bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_APPLICATION).appInfo.accessTokenId
  private manager: abilityAccessCtrl.AtManager = abilityAccessCtrl.createAtManager()
  private system: pasteboard.SystemPasteboard = pasteboard.getSystemPasteboard()
  allowed(): boolean {
    try {
      return this.manager.checkAccessTokenSync(this.token, READ_BOARD) ===
        abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED
    } catch (_) {
      return false
    }
  }
  revision(): number {
    return Number(this.system.getChangeCount())
  }
  async read(): Promise<string> {
    try {
      if (!this.allowed() || this.system.isRemoteData()) return ''
      const data = await this.system.getData()
      if (!data.hasType(pasteboard.MIMETYPE_TEXT_PLAIN) ||
          data.getProperty().shareOption === pasteboard.ShareOption.INAPP) return ''
      return data.getPrimaryText()
    } catch (_) {
      throw new Error('clipboard operation unavailable')
    }
  }
  async write(value: string): Promise<void> {
    try {
      const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, value)
      const property = data.getProperty()
      property.shareOption = pasteboard.ShareOption.LOCALDEVICE
      data.setProperty(property)
      await this.system.setData(data)
    } catch (_) {
      throw new Error('clipboard operation unavailable')
    }
  }
}

// Only the debug build's own app cache is used. No listener or network permission.
export class Companion {
  private board: LocalBoard = new LocalBoard()
  private protocol: Protocol = new Protocol()
  private timer: number = -1
  private busy: boolean = false
  private input: string
  private output: string
  private stage: string
  private eraseAt: number = 0
  private status: (s: string, stopped: boolean) => void
  constructor(cache: string, status: (s: string, stopped: boolean) => void) {
    this.input = cache + '/pointer-in.json'
    this.output = cache + '/pointer-out.json'
    this.stage = cache + '/pointer-part.json'
    this.status = status
    this.clean()
  }
  private exists(path: string): boolean {
    try {
      return fs.accessSync(path)
    } catch (_) {
      return false
    }
  }
  private remove(path: string): void {
    try {
      if (fs.accessSync(path)) fs.unlinkSync(path)
    } catch (_) {}
  }
  private clean(): void {
    this.remove(this.input)
    this.remove(this.output)
    this.remove(this.stage)
    this.eraseAt = 0
  }
  start(): void {
    if (this.timer >= 0) return
    this.clean()
    this.protocol = new Protocol()
    this.timer = setInterval(() => { this.poll() }, 160)
  }
  stop(): void {
    if (this.timer >= 0) clearInterval(this.timer)
    this.timer = -1
    this.protocol.stop()
    this.clean()
  }
  private save(response: Reply, deadline: number): void {
    try {
      const json = JSON.stringify(response)
      this.remove(this.stage)
      const handle = fs.openSync(this.stage, fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC)
      try {
        fs.writeSync(handle.fd, json)
        fs.fsyncSync(handle.fd)
      } finally {
        fs.closeSync(handle)
      }
      this.remove(this.output)
      fs.renameSync(this.stage, this.output)
      this.eraseAt = deadline
    } catch (_) {
      throw new Error('clipboard operation unavailable')
    }
  }
  private async poll(): Promise<void> {
    if (this.busy || this.timer < 0) return
    this.busy = true
    const current = this.protocol
    try {
      if (this.eraseAt > 0 && Date.now() >= this.eraseAt) {
        this.remove(this.output)
        this.eraseAt = 0
      }
      if (!this.board.allowed()) {
        this.stop()
        this.status('系统未允许读取剪贴板，已停止。', true)
        return
      }
      if (!this.exists(this.input)) return
      const info = fs.statSync(this.input)
      if (info.size > 205000) {
        this.remove(this.input)
        return
      }
      let r: Packet
      try {
        r = JSON.parse(fs.readTextSync(this.input)) as Packet
      } catch (_) {
        // A partial transfer may still be open.
        if (Date.now() - info.mtime * 1000 > 10000) this.remove(this.input)
        return
      }
      this.remove(this.input)
      if (!valid(r, Date.now())) return
      const reply = await current.exchange(r, this.board)
      if (current !== this.protocol || this.timer < 0 || reply === null || r.deadline <= Date.now()) return
      if (reply.code === 'denied') {
        this.stop()
        this.status('系统未允许读取剪贴板，已停止。', true)
        return
      }
      this.save(reply, r.deadline)
      if (reply.code === 'ready') this.status('电脑已连接。复制文字后移动鼠标跨屏。', false)
      if (reply.code === 'stored') this.status('已收到电脑文字，可以粘贴。', false)
      if (reply.code === 'text') this.status('已向电脑提供文字，请等待电脑确认。', false)
      if (reply.code === 'skip') this.status('这次没有可共享的纯文本。', false)
      if (reply.code === 'conflict') this.status('两端都复制了新内容，未覆盖。请在电脑重新开启。', false)
    } catch (_) {
      if (current === this.protocol && this.timer >= 0) {
        this.stop()
        this.status('剪贴板或缓存不可用，已停止。请检查系统授权。', true)
      }
    } finally {
      this.busy = false
    }
  }
}
