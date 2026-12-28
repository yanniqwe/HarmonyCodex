import assert from 'node:assert/strict'
import { Protocol, Packet, safeText, valid } from '../harmony/entry/src/main/ets/bridge/Protocol.ts'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { slots } = require('../../exchange/clip.cjs')
const id = () => randomBytes(16).toString('hex')
const session = id()
const make = (op, revision = 0, text = '') => Object.assign(new Packet(), {
  op, revision, text, session, id: id(), deadline: Date.now() + 5000
})
let calls = 0
function test(ok, label) { assert.ok(ok, label); ++calls }
let seq = 30, text = '旧内容', reads = 0, writes = 0, granted = true
const board = {
  revision: () => seq, allowed: () => granted,
  read: async () => { ++reads; return text },
  write: async s => { ++writes; ++seq; text = s }
}
const p = new Protocol()
const run = r => p.exchange(JSON.parse(JSON.stringify(r)), board)
test(await run(make('pull')) === null, 'must enable')
const hello = make('hello')
const a = await run(hello)
test(a.code === 'ready' && a.revision === seq && a.text === '' && !reads, 'no reading during handshake')
test(await run(hello) === null, 'replay')
test((await run(make('pull',seq))).code === 'same' && !reads, 'skip unchanged')
const sample = '跨屏 🦕\nA&B;\t"$()\\ /'
const push = make('push',seq,sample)
const receipt = await run(push)
test(receipt.code === 'stored' && text === sample && receipt.revision === seq && writes === 1, 'push')
test(await run(push) === null && writes === 1, 'deduplicate')
test((await run(make('pull',seq))).code === 'same' && !reads, 'no echo')
++seq; text = '来自平板'
const received = await run(make('pull',receipt.revision))
test(received.code === 'text' && received.text === text && reads === 1, 'pull')
test((await run(make('push',seq-1,'conflict'))).code === 'conflict' && writes === 1, 'pad copy wins')
++seq; text = ''
test((await run(make('pull',seq-1))).code === 'skip', 'not text')
for (const invalid of [null, false, {}, {...hello,id:'bad'}, {...hello,version:2}, {...hello,op:'command'},
  {...hello,revision:-1}, {...hello,deadline:Date.now()-100}, {...hello,deadline:Date.now()+30000},
  {...hello,op:'pull',text:'surprise'}, {...hello,op:'push',text:'a\0b'}])
  test(!valid(invalid,Date.now()),'reject invalid input')
for (const [s,ok] of [['',false], ['\ud800',false], ['\udfff',false], ['a'.repeat(32768),true],
  ['a'.repeat(32769),false], ['中'.repeat(10922),true],['中'.repeat(10923),false],
  ['🦕'.repeat(8192),true],['🦕'.repeat(8193),false]]) test(safeText(s)===ok,'utf8 boundary')
granted=false
test((await run(make('push',seq,'forbidden'))).code==='denied' && writes===1,'revocation')
granted=true
test(await run({...make('pull'),session:id()})===null,'other session')
board.read = async () => { ++seq; return 'outdated' }
test(await run(make('pull'))===null,'changed while awaiting')
board.read = async () => { p.stop();return 'cancelled' }
test(await run(make('pull'))===null,'stopped while awaiting')
test(await run(make('hello'))===null,'no re-enable after stop')
const app = new URL('../harmony/AppScope/app.json5',import.meta.url)
const moduleFile = new URL('../harmony/entry/src/main/module.json5',import.meta.url)
const manifest = JSON.parse(fs.readFileSync(moduleFile)).module
const name = JSON.parse(fs.readFileSync(app)).app.bundleName
const windows = fs.readFileSync(new URL('../ClipboardLink.cs',import.meta.url),'utf8')
const client = fs.readFileSync(new URL('../harmony/entry/src/main/ets/bridge/Companion.ets',import.meta.url),'utf8')
test(windows.includes('"'+name+'"'),'bundle ID matches')
test(manifest.requestPermissions.map(x=>x.name).sort().join(',')==='ohos.permission.ACCESS_BLUETOOTH,ohos.permission.KEEP_BACKGROUND_RUNNING,ohos.permission.READ_PASTEBOARD','least privilege')
test(['pointer-in.json','pointer-out.json'].every(v=>windows.includes(v)&&client.includes(v)),'cache names')
test(typeof slots === 'function','optional manual relay module')
test(windows.includes('Cable.FindBoundUsb()')&&windows.includes('pin!=Profile.UsbId'),'USB target recheck')
test(windows.includes('Hotspot.Active(addr)==pin'),'hotspot identity check')
console.log('Tablet protocol and manifests: '+calls+' passed')

const box = slots(15)
box.put('test',Buffer.from(sample))
assert.throws(()=>box.put('test',Buffer.from('overwrite')))
test(box.take('test').toString()===sample,'manual preserves exact bytes')
assert.throws(()=>box.take('test'))
box.put('test',Buffer.from('expires'))
await new Promise(resolve=>setTimeout(resolve,45))
assert.throws(()=>box.take('test'))
assert.throws(()=>box.put('bad',Buffer.from('a\0b')))
assert.throws(()=>box.put('bad',Buffer.alloc(32769,42)))
box.close()
console.log('Manual store: 6 passed')
