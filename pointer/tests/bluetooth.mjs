import { Recovery } from '../harmony/entry/src/main/ets/bluetooth/Recovery.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { stripTypeScriptTypes } from 'node:module'
let count = 0
function test(ok,name) { assert.ok(ok,name);count++ }
const r = new Recovery()
const tick = (t,up=false,changing=false) => r.step(t,true,true,up,changing)
test(!tick(0),'initially off')
r.start(0)
test(!tick(3499) && !tick(3500,false,true),'grace and OS transition')
test(tick(4200) && !tick(4800),'no overlap')
r.complete()
test(!tick(16199)&&tick(16200),'12 second delay')
r.complete()
test(!tick(51199)&&tick(51200),'35 second delay')
r.complete()
test(!tick(141199)&&tick(141200),'90 second delay')
r.complete()
test(!tick(161200)&&r.stopped&&r.attempts()===4,'stop after 4')
r.start(0)
test(tick(3500)&&!tick(40000)&&r.stopped,'hung request')
r.start(0);tick(3500);r.complete()
test(!tick(4000,true)&&!tick(15000,true)&&r.attempts()===0,'reset on stable HID')
test(!tick(16000)&&!tick(19499)&&tick(19500),'new gap grace')
r.lostByUser()
test(!tick(66000)&&r.stopped,'manual disconnect')
r.start(0)
test(!r.step(5000,true,false,false,false)&&r.stopped,'never unpaired')
r.start(0)
test(!r.step(5000,false,true,false,false)&&r.stopped,'power off')
// Execute the actual adapter against simulated public kit calls. No radio access.
const src = fs.readFileSync(new URL('../harmony/entry/src/main/ets/bluetooth/LinkGuard.ets',import.meta.url),'utf8')
const code = stripTypeScriptTypes(src.replace(/^import .*$/gm,'').replace(/^export /gm,''))
let now=0, h=null, power=null, poll=null, state=0, requests=[], bg=0
const call = id=>{requests.push(id);return Promise.resolve()}
const ctx = {
  Recovery,Date:{now:()=>now},setInterval:f=>{poll=f;return 42},clearInterval:()=>{poll=null},
  access:{getState:()=>2,BluetoothState:{STATE_ON:2},on:(_,f)=>{power=f},off:()=>{power=null}},
  baseProfile:{DisconnectCause:{USER_DISCONNECT:0}},
  constant:{ProfileConnectionState:{STATE_DISCONNECTED:0,STATE_CONNECTED:2}},
  connection:{getPairedDevices:()=>['pc','other'],getRemoteDeviceName:id=>id,connectAllowedProfiles:call},
  hid:{createHidHostProfile:()=>({on:(_,f)=>{h=f},off:()=>{h=null},getConnectionState:()=>state})},
  wantAgent:{OperationType:{START_ABILITY:1},WantAgentFlags:{UPDATE_PRESENT_FLAG:1},getWantAgent:async()=>({})},
  backgroundTaskManager:{BackgroundMode:{BLUETOOTH_INTERACTION:5},
    startBackgroundRunning:async()=>{bg++},stopBackgroundRunning:async()=>{bg--}}
}
const {LinkGuard,paired} = vm.runInNewContext(code+'\n;({LinkGuard,paired})',ctx)
let notices=[]
const make = () => new LinkGuard({abilityInfo:{bundleName:'test',name:'test'}},'pc',(s,stopped)=>notices.push({s,stopped}))
test(paired().length===2,'paired list')
const g = make()
await g.start()
test(bg===1&&poll&&h&&power&&!requests.length,'listeners and task')
now=5000
h({deviceId:'other',state:0,cause:0})
test(!requests.length&&poll,'ignore other peripherals')
poll();await Promise.resolve()
test(requests.join(',')==='pc','one approved target')
state=2;now=25000;poll()
test(requests.length===1,'no action if HID connected')
h({deviceId:'pc',state:0,cause:0})
test(!poll&&!h&&!power&&bg===0&&notices.at(-1).stopped,'honor user and dispose')
ctx.backgroundTaskManager.startBackgroundRunning=async()=>{throw new Error('unavailable')}
const second=make()
await second.start()
test(poll&&notices.at(-1).s.includes('窗口可见'),'foreground fallback')
power(0)
test(!poll&&!h&&!power&&bg===0,'stop when disabled')
test(!src.includes('.disconnect(')&&!src.includes('enableBluetooth('),'no forced radio control')
console.log('Bluetooth recovery: '+count+' passed')
