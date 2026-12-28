import { spawn as hcStart } from 'node:child_process';
import { createHash as hcHash } from 'node:crypto';
;(()=>{
  // A locally prepared, version-pinned peer plan is the only startup entry.
  if(process.platform!=='openharmony'||process.type!=='browser')return;
  try{
    const home='/data/storage/el2/base/files/home',dir=path.join(home,'.harmony-link');
    const boot=path.join(dir,'boot'),ticket=path.join(dir,'dispatch','plan.json');
    if(!fs.existsSync(ticket)||fs.realpathSync.native(ticket)!==ticket)return;
    const stat=fs.lstatSync(ticket);
    if(!stat.isFile()||stat.nlink!==1||stat.size>8192)return;
    const p=JSON.parse(fs.readFileSync(ticket,'utf8'));
    if(p.role!=='peer'||p.startup!==true||![1,7,30].includes(p.days)||!Number.isSafeInteger(p.start)||
       p.start>Date.now()||(!p.renew&&p.start+p.days*86400000<=Date.now()))return;
    const manifest=__HC_MODULES__;
    if(fs.realpathSync.native(boot)!==boot||fs.readdirSync(boot).length!==Object.keys(manifest).length)return;
    for(const [name,expected] of Object.entries(manifest)){
      const file=path.join(boot,name),s=fs.lstatSync(file);
      if(!s.isFile()||s.nlink!==1||s.size>131072||fs.realpathSync.native(file)!==file)return;
      if(hcHash('sha256').update(fs.readFileSync(file)).digest('hex')!==expected)return;
    }
    const env={...process.env,HOME:home,HARMONY_LINK_PROFILE:dir,NODE_OPTIONS:'--jitless'};
    for(const name of ['NODE_PATH','NODE_EXTRA_CA_CERTS','ELECTRON_RUN_AS_NODE','HARMONY_CODEX_BIN'])delete env[name];
    const peer=hcStart('/data/app/bin/node.bin',[path.join(boot,'session.cjs'),'resume'],
       {cwd:boot,env,stdio:'ignore'});
    peer.on('error',()=>{});peer.unref();
    app.once('before-quit',()=>{if(peer.exitCode===null&&peer.signalCode===null)try{peer.kill('SIGTERM')}catch{}});
  }catch{}
})();
