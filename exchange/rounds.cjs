'use strict';
// Local controls live outside the exchange root. Renewing never extends the deadline.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {fileBytes}=require('./link.cjs');
const fresh=()=>crypto.randomBytes(16).toString('hex');
const valid=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const assert=(v,msg)=>{if(!v)throw Error(msg)};
function control(dir){
  const owner=path.join(dir,'receiver.lock');
  const state=token=>path.join(dir,'receiver-'+token+'.json');
  const request=(token,n)=>path.join(dir,'renew-'+token+'-'+n);
  function load(f){
    assert(fs.lstatSync(f).size<=1024,'invalid state');
    return JSON.parse(fileBytes(f));
  }
  function create(f,x){fs.writeFileSync(f,JSON.stringify(x),{mode:0o600,flag:'wx'})}
  function inspect(){
    if(!fs.existsSync(owner))return {state:'stopped'};
    const {token,pid}=load(owner);
    assert(valid(token)&&Number.isSafeInteger(pid)&&pid>0,'invalid receiver record');
    try{process.kill(pid,0)}catch(e){if(e.code==='ESRCH')return {state:'stale',token}}
    if(!fs.existsSync(state(token)))return {state:'starting',token};
    return {...load(state(token)),token};
  }
  function status(){
    const {token,...s}=inspect();
    if(s.until&&Date.now()>=s.until&&s.state!=='working')return {...s,state:'expired'};
    return s;
  }
  function renew(){
    const s=inspect();
    assert(s.state==='limit'&&s.accept&&s.calls===8&&s.until>Date.now()&&Number.isInteger(s.round),
      'renewal requires an exhausted active receiver');
    create(request(s.token,s.round),{token:s.token,round:s.round});
    return {state:'requested',until:s.until,round:s.round};
  }
  function start(options){
    const initial=inspect();
    if(initial.state==='stale'){
      // Only a dead local owner is reclaimable. A readable live record always wins.
      assert(load(owner).token===initial.token,'receiver changed');
      fs.unlinkSync(owner);
    }else assert(initial.state==='stopped','receiver active, use status or renew');
    const token=fresh(),file=state(token),until=Date.now()+options.minutes*60000;
    const data={state:'starting',calls:options.count?.calls??0,round:options.count?.round??1,until,accept:!!options.accept,share:!!options.share};
    create(owner,{pid:process.pid,token});
    function update(mode){
      options.persist?.(data);
      data.state=mode;
      const tmp=file+'.'+fresh();
      create(tmp,data);fs.renameSync(tmp,file);
    }
    function idle(){
      if(data.calls===8&&options.roll&&Date.now()<until){data.calls=0;data.round++}
      if(data.calls===8){
        const f=request(token,data.round);
        if(fs.existsSync(f)&&Date.now()<until){
          const a=load(f);
          fs.unlinkSync(f);
          if(a.token===token&&a.round===data.round){data.calls=0;data.round++}
        }
      }
      const mode=data.calls>=8?'limit':data.accept?'ready':'notes';
      if(data.state!==mode)update(mode);
    }
    return {until,idle,available:()=>data.accept&&data.calls<8&&Date.now()<until,
      begin(model){
        if(model){
          assert(data.accept&&data.calls<8&&Date.now()<until,'receiver limit');
          data.calls++;
        }
        update('working');
      },
      offline(){if(data.state!=='offline')update('offline')},
      close(){
        if(fs.existsSync(owner)&&load(owner).token===token)fs.unlinkSync(owner);
        for(const f of [file,request(token,data.round)])if(fs.existsSync(f))fs.unlinkSync(f);
      }};
  }
  return {status,renew,start};
}
module.exports={control};
