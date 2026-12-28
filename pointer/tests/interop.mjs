import { spawn } from 'node:child_process'
import { once } from 'node:events'
import readline from 'node:readline'
import assert from 'node:assert/strict'
import { Protocol } from '../harmony/entry/src/main/ets/bridge/Protocol.ts'
import path from 'node:path'
const exe=path.resolve(process.argv[2] || 'out/ClipboardTests.exe')
const child = spawn(exe,['--interop'],{windowsHide:true,stdio:['pipe','pipe','inherit']})
const done = once(child,'exit')
const io = readline.createInterface({input:child.stdout,crlfDelay:Infinity})
const p = new Protocol()
let seq=3, text='', count=0
const board = {allowed:()=>true,revision:()=>seq,read:async()=>text,write:async t=>{text=t;seq++}}
try {
  for await (const line of io) {
    count++
    const r=JSON.parse(line.replace(/^\uFEFF/,''))
    if(count===4){text='平板 🐈\n测试';seq++}
    const a=await p.exchange(r,board)
    assert.ok(a)
    if(count===2)assert.equal(text,"电脑 🐈\r\n'&|$\\\t")
    if(count===5)assert.equal(text,'x'.repeat(32768))
    if(count===6)assert.equal(text,'\u0001'.repeat(32768))
    child.stdin.write(JSON.stringify(a)+'\n')
  }
  const [code]=await done
  assert.equal(code,0)
  assert.equal(count,6)
  console.log('C# ↔ tablet protocol: 6 exchanges passed')
} finally {
  child.stdin.end()
  if(child.exitCode===null)child.kill()
}
