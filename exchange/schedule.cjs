'use strict';
// Only explicitly selected coordinate sets can be scheduled. No project discovery or media upload.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {performance}=require('node:perf_hooks');
const link=require('./link.cjs'),jobs=require('./jobs.cjs');
const folder=path.join(link.profile,'dispatch'),planFile=path.join(folder,'plan.json');
const raw=x=>Buffer.from(JSON.stringify(x));
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const fresh=()=>crypto.randomBytes(16).toString('hex');
const epoch=()=>Math.floor(Date.now()/1000);
const sleep=t=>new Promise(done=>setTimeout(done,t));
const check=(v,reason='invalid scheduling record')=>{if(!v)throw Error(reason)};
const valid=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const read=f=>JSON.parse(link.fileBytes(f));
const put=(f,x)=>fs.writeFileSync(f,x,{mode:0o600,flag:'wx'});
const local=(type,id)=>{check(valid(id));return path.join(folder,'auto-'+type+'-'+id)};
const stopFile=path.join(folder,'dispatch-paused');
const fileName=(k,id,action)=>'HX-window-'+k.slice(0,16)+'-'+id+'-'+action+'.json';
const inputName=(k,id)=>'HX-cpu-'+k.slice(0,16)+'-'+id;
const capacity=64,day=86400;
const nowWindow=(p,t=epoch())=>{
  check(valid(p.id)&&Number.isSafeInteger(p.start)&&[1,7,30].includes(p.days));
  const start=Math.floor(p.start/1000),term=Math.floor((t-start)/day);
  if(term<0||(!p.renew&&term>=p.days))return null;
  return {window:hash(p.id+':'+term).slice(0,32),until:start+(term+1)*day};
};
function room(v,reserved=0,t=epoch()){
  return !!v&&valid(v.window)&&Number.isSafeInteger(v.until)&&v.until>t+30&&v.until<=t+day+120&&
    Number.isInteger(v.used)&&v.used>=0&&Number.isInteger(reserved)&&reserved>=0&&v.used+reserved<capacity;
}
function quota(p){
  const w=nowWindow(p);
  if(!w||!p.types.includes('frames'))return null;
  const count=local('window',w.window);
  const ids=fs.existsSync(count)?read(count):[];
  check(Array.isArray(ids)&&ids.every(valid)&&ids.length<=capacity&&new Set(ids).size===ids.length);
  return {...w,used:ids.length,ids};
}
function reserve(p,job,allowed){
  check(allowed()&&valid(job.id),'plan stopped');
  const q=quota(p);
  check(q&&(!job.window||q.window===job.window)&&!q.ids.includes(job.id)&&room(q),'window changed, closing or full');
  const target=local('window',q.window),tmp=target+'.'+fresh();
  put(tmp,raw([...q.ids,job.id]));
  check(allowed()&&nowWindow(p)?.window===q.window,'plan changed');
  fs.renameSync(tmp,target);
}
async function respond(io,k,p,items,allowed){
  if(!p.types.includes('frames'))return;
  const re=new RegExp('^HX-window-'+k.me.slice(0,16)+'-([a-f0-9]{32})-ask[.]json$');
  for(const n of items){
    const id=re.exec(n)?.[1];
    if(!id||items.includes(fileName(k.to,id,'answer')))continue;
    try{
      const req=await io.read(n),q=jobs.verify(k,req,'ask-window',id);
      if(q.text!=='frames'||Math.abs(epoch()-q.time)>25||!allowed())continue;
      const v=quota(p);
      if(!v)return;
      // Include a hash of accepted IDs so the sender can account for its own outstanding submissions.
      const packet=jobs.sign(k,{id,time:epoch(),kind:'window',text:'frames',action:'note',ref:hash(req),
        ...v,ids:v.ids.map(x=>hash(x))});
      if(allowed())await jobs.deliver(io,fileName(k.to,id,'answer'),packet);
    }catch{/* expired or malformed requests carry no authority */}
  }
}
async function ask(io,k,active){
  const id=fresh(),req=jobs.sign(k,{id,kind:'ask-window',action:'note',text:'frames',time:epoch()});
  check(active(),'paused or expired');
  await jobs.deliver(io,fileName(k.to,id,'ask'),req);
  const answer=fileName(k.me,id,'answer'),end=Date.now()+10000;
  while(Date.now()<end&&active()){
    if((await io.list()).includes(answer)){
      const v=jobs.verify(k,await io.read(answer),'window',id);
      check(v.ref===hash(req)&&v.text==='frames'&&Math.abs(v.time-epoch())<=20&&Array.isArray(v.ids)&&
        v.ids.length===v.used&&v.used<=capacity&&new Set(v.ids).size===v.used&&v.ids.every(x=>/^[a-f0-9]{64}$/.test(x)));
      return v;
    }
    await sleep(250);
  }
  throw Error('no current signed availability');
}
function planFor(route,k){
  const p=read(planFile),digest=hash(raw(p));
  if(p.role==='host')route=link.folder(route);
  const live=()=>{
    try{
      const v=read(planFile);
      return !!nowWindow(v)&&hash(raw(v))===digest&&v.route===route&&v.to===k.to&&v.me===k.me&&
        hash(link.fileBytes(path.join(link.profile,'pair.json')))===v.pair;
    }catch{return false}
  };
  return {live,allowed:()=>!fs.existsSync(stopFile)&&live()};
}
function ordered(list){return list.sort((a,b)=>a-b)}
function median(values){
  const m=ordered(values.slice()),i=m.length>>1;
  return m.length%2?m[i]:(m[i]+m[i-1])/2;
}
function choose({frames,cpu,free,history,estimate,force}){
  if(force)return 'paired';
  if(frames<1000||!(cpu>=85||free<2*1024**3))return 'local';
  if(history.length>=3&&estimate*3<median(history))return 'local';
  return 'paired';
}
function times(){
  let cpus;
  try{cpus=os.cpus()}catch{return null}
  if(!cpus.length)return null;
  return cpus.reduce((v,c)=>[v[0]+c.times.idle,v[1]+Object.values(c.times).reduce((a,b)=>a+b,0)],[0,0]);
}
async function sample(){
  const before=times();
  await sleep(250);
  const after=times();
  return {cpu:before&&after&&after[1]>before[1]?Math.max(0,Math.min(100,100*(1-(after[0]-before[0])/(after[1]-before[1])))):0,free:os.freemem()};
}
function estimateMs(obj){
  const n=obj.groups[0].frames.length;
  const step=Math.ceil(n/256);
  const probe=raw({...obj,groups:obj.groups.map(g=>({alpha:g.alpha,frames:g.frames.filter((_,i)=>i%step===0)}))});
  const start=performance.now();
  for(let i=0;i<3;i++)require('./compute.cjs').stats(probe);
  return (performance.now()-start)*n/Math.ceil(n/step)/3;
}
function records(k){
  return fs.readdirSync(folder).filter(n=>/^auto-task-[a-f0-9]{32}$/.test(n)).map(n=>read(path.join(folder,n)))
    .filter(x=>x.to===k.to&&valid(x.id));
}
function pending(v,rows){
  return rows.filter(r=>r.window===v.window&&r.attempted&&!v.ids.includes(hash(r.id))).length;
}
function receipt(k,r,input,packet){
  const result=jobs.verify(k,packet,'computed',r.id);
  check(result.ref===r.ref&&result.input===r.digest&&result.text==='frames'&&result.time>=r.time-120&&hash(input)===r.digest);
  check(raw(result.values).equals(raw(require('./compute.cjs').stats(input))),'result mismatch');
  return result.values;
}
async function collect(io,k,id,active=()=>true){
  const r=read(local('task',id)),b=link.fileBytes(local('data',id));
  check(r.to===k.to&&r.id===id&&active());
  const mark=local('receipt',id);
  if(fs.existsSync(mark)){
    const doc=read(mark),packet=Buffer.from(doc.packet,'base64');
    return {id,state:'verified',cached:true,values:receipt(k,r,b,packet)};
  }
  const n=inputName(k.me,id)+'-result.json';
  if(!(await io.list()).includes(n))return {id,state:'pending'};
  const packet=await io.read(n),values=receipt(k,r,b,packet);
  check(active(),'plan stopped');
  try{put(mark,raw({packet:packet.toString('base64'),elapsed:Date.now()-r.start}))}
  catch(e){if(e.code!=='EEXIST')throw e;return collect(io,k,id,active)}
  return {id,state:'verified',cached:false,values};
}
async function tick(io,k,p,allowed){
  const items=await io.list();
  await respond(io,k,p,items,allowed);
  for(const r of records(k)){
    if(!allowed())return;
    if(epoch()-r.time>day||fs.existsSync(local('receipt',r.id))||!items.includes(inputName(k.me,r.id)+'-result.json'))continue;
    try{await collect(io,k,r.id,allowed)}catch{/* leave the original request available for inspection */}
  }
}
function history(rows){
  return rows.filter(r=>fs.existsSync(local('receipt',r.id))).sort((a,b)=>a.start-b.start).slice(-24)
    .map(r=>read(local('receipt',r.id)).elapsed).filter(x=>Number.isFinite(x)&&x>0&&x<=day*1000);
}
async function submit(io,k,route,file,force=false){
  const src=link.fileBytes(file);
  check(src.length<=4194304,'4 MiB maximum');
  const obj=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(src));
  const values=require('./compute.cjs').stats(src,true);
  const b=raw({width:obj.width,height:obj.height,groups:obj.groups.map(({alpha,frames})=>({alpha,frames}))});
  const localOnly=reason=>({state:'local',reason,values:require('./compute.cjs').stats(src),sent:false});
  const digest=hash(b),rows=records(k),found=rows.find(x=>x.digest===digest);
  if(found){
    if(fs.existsSync(local('receipt',found.id))){
      if(epoch()-found.time>604800)return localOnly('archived receipt');
      return collect(io,k,found.id);
    }
    if(!force&&(!found.attempted||epoch()-found.time>900))return {...localOnly('original retained'),id:found.id};
    return {id:found.id,state:found.attempted?'pending':'held',sent:false,reason:'existing request'};
  }
  const frames=values[0].frames,hist=history(rows);
  if(!force&&frames<1000)return localOnly('small');
  const loads=await sample(),estimate=estimateMs(obj);
  if(choose({...loads,frames,estimate,history:hist,force})==='local')return localOnly('load or estimated transfer cost');
  let active;
  try{active=planFor(route,k).allowed}catch{return force?{state:'waiting',sent:false}:localOnly('no plan')}
  if(!active())return force?{state:'waiting',sent:false}:localOnly('dispatch paused');
  const lock=path.join(folder,'auto-submit.lock');
  if(fs.existsSync(lock)){
    const {pid}=read(lock);
    check(Number.isSafeInteger(pid)&&pid>0);
    try{process.kill(pid,0)}catch(e){if(e.code==='ESRCH'&&read(lock).pid===pid)fs.unlinkSync(lock)}
  }
  put(lock,raw({pid:process.pid}));
  try{
    const seen=records(k);
    if(seen.some(r=>r.digest===digest))return {state:'waiting',sent:false,reason:'duplicate'};
    if(seen.some(r=>r.attempted&&epoch()-r.time<=900&&!fs.existsSync(local('receipt',r.id))))
      return force?{state:'waiting',sent:false,reason:'peer busy'}:localOnly('peer busy');
    let first;
    try{first=await ask(io,k,active)}catch{return force?{state:'waiting',sent:false}:localOnly('no signed peer')}
    if(!room(first,pending(first,seen)))return force?{state:'waiting',sent:false}:localOnly('quota or deadline');
    const id=fresh(),base=inputName(k.to,id),start=Date.now();
    const state={id,to:k.to,start,digest,window:first.window,time:epoch(),attempted:false};
    put(local('data',id),b);put(local('task',id),raw(state));
    try{
      check(active()&&room(first,pending(first,seen)));
      await jobs.deliver({...io,read:n=>io.read(n,4194304)},base+'.bin',b);
      const v=await ask(io,k,active);
      check(active()&&v.window===first.window&&room(v,pending(v,seen)),'window changed');
      const packet=jobs.sign(k,{kind:'compute',id,action:'task',time:epoch(),text:'frames',window:v.window,sha256:digest,bytes:b.length});
      state.ref=hash(packet);state.attempted=true;
      const tmp=local('task',id)+'.'+fresh();
      put(tmp,raw(state));fs.renameSync(tmp,local('task',id));
      check(active()&&room(v,pending(v,seen)));
      await jobs.deliver(io,base+'.json',packet);
      return {id,state:'stored',sent:true};
    }catch{return {id,state:state.attempted?'unconfirmed':'held',sent:state.attempted?null:false}}
  }finally{fs.unlinkSync(lock)}
}
async function main([op,route,arg]){
  jobs.prepare();
  const k=jobs.keys();
  if(op==='pause'){if(!fs.existsSync(stopFile))put(stopFile,'paused');return {state:'paused'}}
  if(op==='enable'){if(fs.existsSync(stopFile))fs.unlinkSync(stopFile);return {state:'enabled'}}
  if(op==='list')return {paused:fs.existsSync(stopFile),jobs:records(k).map(r=>({id:r.id,at:r.time,
    state:fs.existsSync(local('receipt',r.id))?'saved':r.attempted?'submitted':'held'}))};
  const io=jobs.transport(route);
  if(op==='result')return collect(io,k,arg);
  if(op==='auto'||op==='paired')return submit(io,k,route,arg,op==='paired');
  throw Error('auto route file | paired route file | result route id | list | pause | enable');
}
module.exports={reserve,quota,room,nowWindow,choose,pending,respond,collect,submit,tick};
if(require.main===module)main(process.argv.slice(2)).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.message);process.exitCode=2});
