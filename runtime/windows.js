;(()=>{
  // Installed in the main process, never in the renderer. Only local, recent
  // thread IDs are accepted. No URLs, scripts or message bodies are read.
  let active=false;
  globalThis.__harmonyReleasedThread=makeWindow=>{
    if(active||typeof makeWindow!=='function')return;
    active=true;
    delete globalThis.__harmonyReleasedThread;
    const dir=path.join('/data/storage/el2/base/files/home','.harmony-link','windows');
    const seen=new Set(),events=[];
    let busy=false,quit=false;
    const valid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
    async function tick(){
      if(busy||quit)return;
      busy=true;
      try{
        if(!fs.existsSync(dir)||fs.realpathSync.native(dir)!==dir||fs.existsSync(path.join(dir,'disabled')))return;
        const file=fs.readdirSync(dir).find(n=>/^[0-9a-f]{32}\.(?:open|ping)$/.test(n));
        if(!file)return;
        const src=path.join(dir,file),status=src+'.status';
        let result='invalid';
        try{
          const stat=fs.lstatSync(src);
          if(!stat.isFile()||stat.nlink!==1||stat.size>220)throw Error();
          const fd=fs.openSync(src,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
          let ticket;
          try{
            const s=fs.fstatSync(fd);
            if(s.ino!==stat.ino||!s.isFile()||s.size>220||s.nlink!==1)throw Error();
            ticket=JSON.parse(fs.readFileSync(fd,'utf8'));
          }finally{fs.closeSync(fd)}
          const t=Date.now();
          if(Object.keys(ticket).sort().join()!=='at,thread,v'||ticket.v!==1||
             !Number.isSafeInteger(ticket.at)||Math.abs(t-ticket.at)>45000||
             (file.endsWith('.ping')?ticket.thread!==null:typeof ticket.thread!=='string'||!valid.test(ticket.thread)))throw Error();
          if(ticket.thread===null)result='online';
          else if(seen.has(ticket.thread))result='duplicate';
          else{
            while(events.length&&t-events[0]>=1800000)events.shift();
            if(events.length>=8)result='limited';
            else{
              events.push(t);seen.add(ticket.thread);
              if(seen.size>256)seen.delete(seen.values().next().value);
              const previous=new Set(BrowserWindow.getAllWindows().map(w=>w.id));
              result='failed';
              const w=await makeWindow('/local/'+ticket.thread);
              if(!quit&&w&&!w.isDestroyed()&&!previous.has(w.id)){
                w.showInactive?.();
                result=w.isVisible?.()?'visible':'created';
              }
            }
          }
        }catch{}
        try{fs.unlinkSync(src)}catch{}
        try{fs.writeFileSync(status,result,{mode:0o600,flag:'wx'})}catch{}
      }catch{}finally{busy=false}
    }
    const t=setInterval(tick,1500);
    t.unref?.();
    app.once('before-quit',()=>{quit=true;clearInterval(t)});
  };
})();
