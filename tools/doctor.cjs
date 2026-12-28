'use strict';
// Offline check. No project content, command output, account data, full paths or device identifiers.
const cp=require('node:child_process'),fs=require('node:fs');
function probe(file,args,ok){
  const r=cp.spawnSync(file,args,{timeout:5000,windowsHide:true,encoding:'utf8',maxBuffer:65536});
  return r.status===0&&ok(r.stdout)?'ok':r.error?.code||'failed';
}
async function ipc(executable){
  return new Promise(resolve=>{
    let answered=false;
    const options={silent:true,windowsHide:true,execArgv:process.execArgv.filter(x=>x==='--jitless')};
    if(executable)options.execPath=executable;
    const p=cp.fork(__filename,['--child'],options);
    const timer=setTimeout(()=>{p.kill();resolve('timeout')},6000);
    p.on('message',x=>{answered=x===42});
    p.on('error',e=>{clearTimeout(timer);resolve(e.code||'failed')});
    p.on('exit',code=>{clearTimeout(timer);resolve(answered&&code===0?'ok':'failed')});
  });
}
async function main(){
  const harmony=process.platform==='openharmony';
  const result={runtime:process.version,wasmAvailable:typeof WebAssembly==='object'};
  result.node=probe('node',['-p','6*7'],s=>s.trim()==='42');
  result.fork=await ipc();
  if(harmony&&fs.existsSync('/data/app/bin/node.bin'))result.explicitFork=await ipc('/data/app/bin/node.bin');
  for(const exe of ['git','rg','codex','bash']){
    if(exe==='bash'&&process.platform==='win32'){result[exe]='skipped';continue}
    result[exe]=probe(exe,['--version'],s=>/\d+\.\d+/.test(s));
  }
  if(harmony)result.pipe=probe('bash',['--noprofile','--norc','-c','printf %s "$((6*7))"'],s=>s==='42');
  console.log(JSON.stringify(result,null,2));
  if(Object.values(result).some(v=>typeof v==='string'&&v!=='ok'&&v!=='skipped'&&v!==process.version))process.exitCode=1;
}
if(process.argv[2]==='--child'&&process.send){process.send(6*7,()=>process.disconnect())}
else main().catch(()=>{console.error('check failed');process.exitCode=1});
