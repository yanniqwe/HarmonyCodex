'use strict';
// Fixed local operations only. A signed record never supplies a command, path or URL.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const jobs=require('./jobs.cjs'),link=require('./link.cjs');
const {processVideo}=require('./video.cjs');
const state=path.join(link.profile,'dispatch');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const raw=x=>Buffer.from(JSON.stringify(x));
const now=()=>Math.floor(Date.now()/1000);
const check=(v,msg='invalid computation')=>{if(!v)throw Error(msg)};
const valid=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join()===keys;
const integer=Number.isSafeInteger;
const limit=op=>op==='frames'?4194304:16777216;
const prefix=(key,id)=>'HX-cpu-'+key.slice(0,16)+'-'+id;
const record=(which,id)=>{check(valid(id));return path.join(state,'cpu-'+which+'-'+id+'.json')};
const write=(file,b)=>fs.writeFileSync(file,b,{mode:0o600,flag:'wx'});
function stats(bytes,validateOnly=false){
  check(bytes.length>0&&bytes.length<=limit('frames'));
  const obj=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes));
  const {width:w,height:h,groups}=obj;
  check(exact(obj,'groups,height,width')&&[w,h].every(a=>integer(a)&&a>0&&a<=16384));
  check(Array.isArray(groups)&&groups.length>=1&&groups.length<=8);
  let last=-1;
  const x=Math.ceil(w/20),y=Math.ceil(h/20);
  return groups.map(g=>{
    check(exact(g,'alpha,frames')&&integer(g.alpha)&&g.alpha>last&&g.alpha<=255);
    last=g.alpha;
    check(Array.isArray(g.frames)&&g.frames.length>=1&&g.frames.length<=30000&&g.frames.length===groups[0].frames.length);
    let prev=-1,empty=0,outside=0,maxOverPx=0,peakFrame=null;
    for(const [i,row] of g.frames.entries()){
      check(Array.isArray(row)&&row.length===2);
      const [n,b]=row;
      check(integer(n)&&n>prev&&n<2147483648&&n===groups[0].frames[i][0]&&Array.isArray(b));
      prev=n;
      if(!b.length){empty++;continue}
      check(b.length===4&&b.every(integer));
      const [left,top,right,bottom]=b;
      check(0<=left&&left<right&&right<=w&&0<=top&&top<bottom&&bottom<=h);
      if(validateOnly)continue;
      const d=Math.max(0,x-left,y-top,right-w+x,bottom-h+y);
      if(d>0)outside++;
      if(d>maxOverPx){maxOverPx=d;peakFrame=n}
    }
    return {alpha:g.alpha,frames:g.frames.length,empty,outside,maxOverPx,peakFrame};
  });
}
function evaluate(op,b){
  if(op==='frames')return {values:stats(b)};
  check(op==='video'&&b.length>=248);
  const {output,decoded,rendered,luma}=processVideo(b,b.readUInt32LE(48));
  return {output,values:{decoded,rendered,luma,sha256:hash(output),bytes:output.length}};
}
function checkTask(v){
  check(['frames','video'].includes(v.text)&&v.action==='task'&&hex(v.sha256)&&integer(v.bytes)
    &&v.bytes>0&&v.bytes<=limit(v.text)&&now()-v.time<=900,'invalid or expired task');
}
async function send(io,k,op,file){
  check(['frames','video'].includes(op));
  const b=link.fileBytes(file);
  if(op==='frames')stats(b);
  else check(b.length>=248&&b.length<=limit(op)&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='AVI ');
  const id=crypto.randomBytes(16).toString('hex'),base=prefix(k.to,id);
  const packet=jobs.sign(k,{kind:'compute',id,action:'task',time:now(),text:op,sha256:hash(b),bytes:b.length});
  write(record('sent',id),raw({id,to:k.to,op,sha256:hash(b),ref:hash(packet),time:now()}));
  // Payload first. The receiver will not start until the signed manifest is complete.
  try{
    await jobs.deliver({...io,read:n=>io.read(n,limit(op))},base+'.bin',b);
    await jobs.deliver(io,base+'.json',packet);
  }catch{throw Error('submission unconfirmed, inspect original '+id)}
  return {id,op,state:'stored'};
}
async function run(io,k,id,op,allowed=()=>true,plan=null){
  check(valid(id)&&allowed());
  const base=prefix(k.me,id),packet=await io.read(base+'.json');
  const task=jobs.verify(k,packet,'compute',id);
  checkTask(task);
  check(op===task.text,'wrong operation');
  const dest=prefix(k.to,id)+'-result';
  const mark=record('in',id),saved=record('ready',id),file=mark+'.avi';
  if(!fs.existsSync(mark)){
    const bytes=await io.read(base+'.bin',limit(op));
    check(bytes.length===task.bytes&&hash(bytes)===task.sha256,'payload changed');
    check(allowed());checkTask(task);
    if(task.window!==undefined)check(plan&&op==='frames'&&valid(task.window),'scheduled work requires its original receiver');
    if(plan&&op==='frames')require('./schedule.cjs').reserve(plan,task,allowed);
    write(mark,raw({id,ref:hash(packet)}));
    const {output,values}=evaluate(op,bytes);
    if(output)write(file,output);
    write(saved,jobs.sign(k,{kind:'computed',id,action:'task',text:op,time:now(),ref:hash(packet),
      input:task.sha256,values}));
  }
  check(JSON.parse(link.fileBytes(mark)).ref===hash(packet)&&fs.existsSync(saved),'already claimed, check locally');
  const receipt=link.fileBytes(saved);
  const own=jobs.verify({...k,peer:crypto.createPublicKey(k.secret),to:k.me,me:k.to},receipt,'computed',id);
  check(own.ref===hash(packet)&&allowed());
  if(op==='video'){
    const output=link.fileBytes(file);
    check(own.values.sha256===hash(output));
    await jobs.deliver({...io,read:n=>io.read(n,limit(op))},dest+'.avi',output);
  }
  await jobs.deliver(io,dest+'.json',receipt);
  return {id,op,state:'returned'};
}
async function collect(io,k,id,original,directory){
  check(valid(id));
  const sent=JSON.parse(link.fileBytes(record('sent',id)));
  check(sent.to===k.to&&sent.id===id);
  const name=prefix(k.me,id)+'-result';
  const result=jobs.verify(k,await io.read(name+'.json'),'computed',id);
  check(result.ref===sent.ref&&result.input===sent.sha256&&result.text===sent.op&&result.time>=sent.time-120);
  const source=link.fileBytes(original);
  check(hash(source)===sent.sha256,'input changed');
  const {values,output}=evaluate(sent.op,source);
  check(raw(values).equals(raw(result.values)),'result does not match local recomputation');
  let file;
  if(output){
    const b=await io.read(name+'.avi',limit(sent.op));
    check(output.equals(b),'preview changed');
    file=path.join(link.folder(directory),'Review-'+id+'.avi');
    write(file,b);check(hash(link.fileBytes(file))===values.sha256);
  }
  return {id,state:'verified',op:sent.op,values,file};
}
async function poll(io,k,types,allowed,plan=null){
  const items=await io.list();
  const re=new RegExp('^HX-cpu-'+k.me.slice(0,16)+'-([a-f0-9]{32})[.]json$');
  for(const n of items){
    const id=re.exec(n)?.[1];
    if(!id||items.includes(prefix(k.to,id)+'-result.json'))continue;
    if(!allowed())return;
    try{
      const task=jobs.verify(k,await io.read(n),'compute',id);
      checkTask(task);
      if(types.includes(task.text))return await run(io,k,id,task.text,allowed,plan);
    }catch{/* A bad item cannot block later requests. */}
  }
}
async function main([cmd,route,a,b,c]){
  if(cmd==='local'){
    const {values,output}=evaluate(route,link.fileBytes(a));
    if(output)write(b,output);
    return values;
  }
  jobs.prepare();
  const io=jobs.transport(route),k=jobs.keys();
  if(cmd==='send')return send(io,k,a,b);
  if(cmd==='run')return run(io,k,b,a);
  if(cmd==='collect')return collect(io,k,a,b,c);
  if(cmd==='list'){
    const found=[];
    for(const n of await io.list()){
      const id=/^HX-cpu-[a-f0-9]{16}-([a-f0-9]{32})[.]json$/.exec(n)?.[1];
      if(!id||n!==prefix(k.me,id)+'.json')continue;
      try{
        const t=jobs.verify(k,await io.read(n),'compute',id);checkTask(t);
        found.push({id,op:t.text,bytes:t.bytes,sha256:t.sha256,state:fs.existsSync(record('in',id))?'claimed':'pending'});
      }catch{}
    }
    return found;
  }
  throw Error('local type input [output] | send route type input | list route | run route type id | collect route id original [folder]');
}
module.exports={evaluate,stats,send,run,collect,poll};
if(require.main===module)main(process.argv.slice(2)).then(v=>console.log(JSON.stringify(v))).catch(e=>{console.error(e.message);process.exitCode=2});
