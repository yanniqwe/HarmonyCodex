function launchLocalHost(file) {
  const {Worker,MessageChannel}=require("node:worker_threads");
  const EventEmitter=require("node:events").EventEmitter;
  const fs=require('node:fs');
  const trace=(phase,error)=>{
    if(process.env.CODEH_DIAGNOSTICS!=="1")return;
    try{
    const str=String(error?.stack??'');
    const frame=str.match(/[/\\]app-server-host\.js:(\d+):(\d+)/);
    const match=str.match(/(WebAssembly|parentPort|worker_threads|app is not ready|is not a function|Electron|Cannot find module|does not exist|timed out|not defined|not supported|invalid flag|invalid argument)/i);
    const code=String(error?.code??'').replace(/[^A-Za-z0-9_]/g,'').slice(0,38);
    fs.appendFileSync('/data/storage/el2/base/cache/pc-worker-events',JSON.stringify({phase,code,reason:match?.[0],location:frame?.slice(1),subsystem:str.match(/lazyllhttp|internal\/deps\/undici|internal\/modules\/esm|internal\/worker|parentPort|app-server-host\.js|node:internal\/[^ :]{1,38}/)?.[0]})+'\n',{mode:0o600});
  }catch{}};
  trace('start-'+require('node:path').basename(file));
  const nativeApp=require('electron').app;
  const pcMeta={packaged:nativeApp.isPackaged,path:nativeApp.getAppPath(),locale:nativeApp.getLocale(),version:nativeApp.getVersion(),userData:nativeApp.getPath('userData'),resources:process.resourcesPath};
  const worker=new Worker(file,{name:'app-server-host',execArgv:[],workerData:{pcAppHost:true,pcMeta}});
  const endpoint=new EventEmitter(),closers=new Set();
  function adapt(port){
    const {port1:local,port2:other}=new MessageChannel();
    let done=false;
    function close(){
      if(done)return;
      done=true;
      closers.delete(close);
      try{local.close()}catch{}
      try{port.close()}catch{}
    }
    closers.add(close);
    port.on('message',e=>{if(!done)try{local.postMessage(e.data)}catch(error){trace('send',error);close()}});
    local.on('message',value=>{if(!done)try{port.postMessage(value)}catch(error){trace('receive',error);close()}});
    local.once('close',close);
    port.once('close',close);
    port.start();
    return other;
  }
  endpoint.postMessage=(data,portList=[])=>{
    const ports=portList.map(adapt);
    worker.postMessage({data,ports},ports);
  };
  endpoint.kill=()=>{worker.terminate();return true};
  endpoint.terminate=()=>worker.terminate();
  endpoint.unref=()=>{worker.unref();return endpoint};
  worker.once('online',()=>{trace('online');endpoint.emit('spawn')});
  worker.on('message',msg=>endpoint.emit('message',msg));
  worker.on('error',error=>trace('error',error));
  worker.once('exit',code=>{trace('exit-'+code);for(const close of closers)close();endpoint.emit('exit',code)});
  return endpoint;
}
