if (typeof globalThis.WebAssembly === 'undefined') {
 // The Node version in this port starts undici's optional parser compilation on
 // first use of Response/Headers. A failed preload is not an HTTP request.
 const preflight = reason => {
  const trace=String(reason?.stack||'');
  const unavailable=reason?.name==='ReferenceError' &&
    /^WebAssembly is not defined\b/.test(String(reason?.message)) &&
    /\blazyllhttp\b|node:internal\/deps\/undici\/undici/.test(trace);
  if (unavailable) {
   process.removeListener('unhandledRejection',preflight);
   if(process.env.CODEH_DIAGNOSTICS==='1') try{require('node:fs').appendFileSync('/data/storage/el2/base/cache/pc-worker-events','{"phase":"no-wasm-llhttp-preload"}\n',{mode:0o600})}catch{}
   return;
  }
  if (process.listenerCount('unhandledRejection')===1) throw reason;
 };
 process.prependListener('unhandledRejection',preflight);
}
const pcMeta=require('node:worker_threads').workerData?.pcMeta;
const pcDesktopApi=pcMeta?Object.freeze({app:Object.freeze({
 isPackaged:pcMeta.packaged,getAppPath:()=>pcMeta.path,getLocale:()=>pcMeta.locale,getVersion:()=>pcMeta.version,
 getPath:key=>{if(key==='userData')return pcMeta.userData;throw Error("Unsupported worker path")}
})}):null;
if(pcMeta?.resources&&!process.resourcesPath)process.resourcesPath=pcMeta.resources;
function pcManagerDiagnostic(error){
 if(process.env.CODEH_DIAGNOSTICS!=='1')return;
 try{
  const stack=String(error?.stack||'');
  const loc=[...stack.matchAll(/[/\\]app-server-host(?:-(\d+)-[\da-f]+)?\.js:(\d+):(\d+)/g)].slice(0,4).map(m=>m.slice(1));
  const msg=stack.match(/(?:Cannot find module|Cannot read properties of undefined|WebAssembly|identity is not ready|has already|permission denied|connection closed|IPC|Unsupported worker path|\b\w{1,25} is not a function|\b\w{1,25} is not defined|RPC session|not supported|unknown session|ENOENT|EACCES|unsupported platform)/i)?.[0];
  const code=String(error?.code??error?.name).replace(/[^a-zA-Z0-9_]/g,"").slice(0,35);
  require('node:fs').appendFileSync('/data/storage/el2/base/cache/pc-manager-events',JSON.stringify({code,loc,msg})+'\n',{mode:0o600});
 }catch{}
}
const pcRpcPort=(()=>{
 const {parentPort,workerData}=require('node:worker_threads');
 if(!workerData?.pcAppHost||!parentPort)return process.parentPort;
 const EventEmitter=require('node:events').EventEmitter;
 function wrap(p){
  const e=new EventEmitter();
  e.start=()=>{p.start()};
  e.close=()=>p.close();
  e.postMessage=value=>p.postMessage(value);
  p.on('message',data=>e.emit('message',{data,ports:[]}));
  p.once('close',()=>e.emit('close'));
  return e;
 }
 const port=new EventEmitter();
 port.postMessage=data=>parentPort.postMessage(data);
 parentPort.on('message',message=>port.emit('message',{data:message.data,ports:message.ports.map(wrap)}));
 return port;
})();
