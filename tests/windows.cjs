'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'windows-')));
const dir=path.join(root,'.harmony-link','windows');
fs.mkdirSync(dir,{recursive:true});
async function test(){
  const routes=[],existing={id:1};
  let tick,exit,fail=false,visible=true;
  const id=()=>crypto.randomUUID();
  const src=fs.readFileSync(path.resolve(__dirname,'../runtime/windows.js'),'utf8')
    .replace("'/data/storage/el2/base/files/home'",JSON.stringify(root));
  const c={fs,path,app:{once:(name,f)=>{exit=f}},BrowserWindow:{getAllWindows:()=>[existing]},
    setInterval:f=>{tick=f;return {}},clearInterval:()=>{}};
  vm.runInNewContext(src,c);
  c.__harmonyReleasedThread(route=>{
    routes.push(route);
    if(fail)throw Error('refused');
    return {id:2,isDestroyed:()=>false,showInactive(){},isVisible:()=>visible};
  });
  assert.equal(c.__harmonyReleasedThread,undefined);
  async function send(ticket,kind='open'){
    const n=path.join(dir,crypto.randomBytes(16).toString('hex')+'.'+kind);
    fs.writeFileSync(n,JSON.stringify(ticket));
    await tick();
    if(fs.existsSync(n)){fs.unlinkSync(n);return 'skipped'}
    return fs.readFileSync(n+'.status','utf8');
  }
  const ticket={at:Date.now(),thread:id(),v:1};
  assert.equal(await send({...ticket,thread:null},'ping'),'online');
  assert.equal(await send({...ticket,thread:null}),'invalid');
  assert.equal(await send({...ticket,at:0}),'invalid');
  assert.equal(await send({...ticket,thread:'https://invalid.example'}),'invalid');
  assert.equal(await send({...ticket,extra:1}),'invalid');
  const off=path.join(dir,'disabled');fs.writeFileSync(off,'');
  assert.equal(await send(ticket),'skipped');fs.unlinkSync(off);
  assert.equal(await send(ticket),'visible');
  assert.equal(await send(ticket),'duplicate');
  assert.deepEqual(routes,['/local/'+ticket.thread]);
  fail=true;assert.equal(await send({...ticket,thread:id()}),'failed');fail=false;
  visible=false;
  for(let i=2;i<8;i++)assert.equal(await send({...ticket,thread:id()}),'created');
  assert.equal(await send({...ticket,thread:id()}),'limited');
  exit();assert.equal(await send(ticket),'skipped');
  console.log('PASS window ping, local route, strict tickets, duplicates, expiry, disable, rate limit and quit');
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(root,{recursive:true,force:true}));
