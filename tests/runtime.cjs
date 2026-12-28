'use strict';
const assert=require('node:assert/strict'), os=require('node:os'), vm=require('node:vm');
const fs=require('node:fs'), path=require('node:path'), {MessageChannel,Worker}=require('node:worker_threads');
const {EventEmitter,once}=require('node:events');
const script=name=>fs.readFileSync(path.join(__dirname,'..','runtime',name+'.js'),'utf8');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'runtime-test-'));
function catalogTest(){
  const cfg=path.join(dir,'settings.toml'),cache=path.join(dir,'models_cache.json');
  const env={};
  const evaluate=()=>vm.runInNewContext(script('catalog'),{fs,path,process:{env,pid:123},codehCodexHome:dir,codehConfigPath:cfg});
  evaluate();assert.equal(env.CODEH_LOCAL_CATALOG,undefined);
  const models=[{slug:'sample',tool_mode:'code_mode_only',visibility:'list',shell_type:'unified_exec'}];
  const raw=JSON.stringify({models});
  fs.writeFileSync(cache,raw);
  evaluate();assert.equal(JSON.parse(fs.readFileSync(env.CODEH_LOCAL_CATALOG)).models[0].tool_mode,null);
  assert.equal(fs.readFileSync(cache,'utf8'),raw);
  fs.writeFileSync(cfg,'model_catalog_json = "custom.json"');
  evaluate();assert.equal(env.CODEH_LOCAL_CATALOG,undefined);
  fs.writeFileSync(cfg,'');
  for(const data of ['{','{}',JSON.stringify({models:[{slug:'x',tool_mode:'unknown'}]})]){
    fs.writeFileSync(cache,data); evaluate();assert.equal(env.CODEH_LOCAL_CATALOG,undefined);
  }
}
function parserTest(){
  const p=new EventEmitter();p.env={};
  vm.runInNewContext(script('worker'),{process:p,WebAssembly:undefined,require});
  const error=new ReferenceError('WebAssembly is not defined');
  error.stack='other runtime';
  assert.throws(()=>p.emit('unhandledRejection',error),ReferenceError);
  error.stack='lazyllhttp';
  p.emit('unhandledRejection',error);
  assert.equal(p.listenerCount('unhandledRejection'),0);
}
async function roundTrip(){
  const worker=path.join(dir,'roundtrip.cjs');
  fs.writeFileSync(worker,script('worker')+
    'pcRpcPort.once("message",({data,ports})=>ports[0].postMessage([data,pcDesktopApi.app.getLocale()]));');
  const app={getPath:()=>dir,getAppPath:()=>dir,getLocale:()=>'zh',getVersion:()=>'1'};
  const launch=vm.runInNewContext(script('host')+'\nlaunchLocalHost',
    {process,require:x=>x==='electron'?{app}:require(x)});
  const backend=launch(worker);
  const {port1,port2}=new MessageChannel();
  const proxy=new EventEmitter();
  proxy.close=()=>port1.close();proxy.start=()=>port1.start();
  proxy.postMessage=x=>port1.postMessage(x);
  port1.on('message',data=>proxy.emit('message',{data}));
  const abort=setTimeout(()=>{console.error('worker timeout');process.exit(1)},8000);
  try{
    const result=once(port2,'message');
    backend.postMessage('hello',[proxy]);
    const [reply]=await result;
    assert.deepEqual(reply,['hello','zh']);
  }finally{
    clearTimeout(abort);await backend.terminate();port1.close();port2.close();
  }
}
(async()=>{
  try{catalogTest();parserTest();await roundTrip();console.log('PASS catalog, error filtering, worker RPC');}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
