import { Protocol, valid } from '../harmony/entry/src/main/ets/bridge/Protocol.ts'
import fs from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
const src = fs.readFileSync(new URL('../harmony/entry/src/main/ets/bridge/Companion.ets',import.meta.url),'utf8')
const code = stripTypeScriptTypes(src.replace(/^import .*$/gm,'').replace(/^export /gm,''))
let count=0, boardText='ignored', rev=0, permission=0, timer=null, time=Date.now(), reads=0, writes=0
const mem = new Map()
const data = text=>({text,getPrimaryText:()=>text,hasType:t=>t==="text/plain",getProperty:()=>({shareOption:2}),setProperty:()=>{}})
const mock = {
  Protocol,valid,setInterval:f=>{timer=f;return 1},clearInterval:()=>{timer=null},Date:{now:()=>time},
  abilityAccessCtrl:{createAtManager:()=>({checkAccessTokenSync:()=>permission}),GrantStatus:{PERMISSION_GRANTED:0}},
  bundleManager:{BundleFlag:{},getBundleInfoForSelfSync:()=>({appInfo:{accessTokenId:1}})},
  pasteboard:{
    getSystemPasteboard:()=>({getChangeCount:()=>rev,isRemoteData:()=>false,
      setData:async d=>{rev++;writes++;boardText=d.text},getData:async()=>{reads++;return data(boardText)}}),
    ShareOption:{INAPP:0,LOCALDEVICE:1},createData:(_,v)=>data(v),MIMETYPE_TEXT_PLAIN:'text/plain'
  },
  fs:{accessSync:path=>mem.has(path),unlinkSync:path=>mem.delete(path),readTextSync:path=>mem.get(path),
    statSync:path=>({size:Buffer.byteLength(mem.get(path)),mtime:Math.floor(time/1000)}),
    OpenMode:{CREATE:1,WRITE_ONLY:2,TRUNC:4},openSync:path=>({fd:path}),writeSync:(fd,text)=>mem.set(fd,text),
    closeSync:()=>{},fsyncSync:()=>{},renameSync:(a,b)=>{mem.set(b,mem.get(a));mem.delete(a)}}
}
const Companion = vm.runInNewContext(code+'\n;Companion',mock)
const input='/cache/pointer-in.json',output='/cache/pointer-out.json'
let stopped=false
const c = new Companion('/cache',(_,off)=>{stopped=off})
const uid=()=>randomBytes(16).toString('hex'), session=uid()
const exchange=async(op,revision,text='')=>{
  mem.set(input,JSON.stringify({version:1,op,session,id:uid(),deadline:Date.now()+5000,revision,text}))
  await c.poll()
  return JSON.parse(mem.get(output)||'null')
}
const test=(ok,name)=>{assert.ok(ok,name);count++}
c.start()
test((await exchange('hello',0)).code==='ready'&&reads===0,'consent baseline')
test((await exchange('push',0,'你好 ✍️')).code==='stored'&&boardText==='你好 ✍️'&&writes===1,'system write')
test((await exchange('pull',1)).code==='same'&&reads===0,'skip echo')
rev++;boardText='edited'
test((await exchange('pull',1)).text==='edited'&&reads===1,'system read')
test(mem.size===1&&mem.has(output),'consume request and stage')
time+=6500;await c.poll()
test(mem.size===0,'delete stale response')
time=Date.now();permission=-1
test(await exchange('pull',1)===null&&stopped&&timer===null,'revocation cancels')
test(mem.size===0&&reads===1,'purge with no read')
permission=0;stopped=false;c.start()
await exchange('hello',0)
permission=-1;await c.poll()
test(stopped&&timer===null&&mem.size===0,'idle revocation clears cached data')
permission=0;stopped=false;c.start()
mock.fs.fsyncSync=()=>{throw Error('storage unavailable')}
await exchange('hello',0)
test(stopped&&mem.size===0&&timer===null,'no partial reply if flush fails')
console.log('Tablet cache and permission adapter: '+count+' passed')
