'use strict';
// A local, revocable plan. Neither a file on the share nor the peer can grant permissions.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {once}=require('node:events');
const jobs=require('./jobs.cjs'),link=require('./link.cjs'),compute=require('./compute.cjs');
const scheduler=require('./schedule.cjs');
const dir=path.join(link.profile,'dispatch'),rounds=require('./rounds.cjs').control(dir);
const plan=path.join(dir,'plan.json'),pair=path.join(link.profile,'pair.json');
const guard=(ok,s)=>{if(!ok)throw Error(s)};
const day=86400000;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const load=f=>JSON.parse(link.fileBytes(f));
const save=(f,v)=>fs.writeFileSync(f,JSON.stringify(v),{mode:0o600,flag:'wx'});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function period(p,t=Date.now()){
  const length=p.days*day;
  if(![1,7,30].includes(p.days)||!Number.isSafeInteger(p.start)||t<p.start)return null;
  const term=Math.floor((t-p.start)/length)+1;
  if(term>1&&!p.renew)return null;
  return {term,until:p.start+term*length};
}
function configure([role,...args],k){
  guard(!fs.existsSync(plan),'stop the previous plan first');
  guard(['host','peer'].includes(role),'choose host or peer');
  const root=role==='host'?link.folder(args.shift()):null;
  const [host,port,n,...flags]=args;
  link.endpoint(host,port);
  const days=Number(n);
  guard([1,7,30].includes(days),'choose 1, 7 or 30 days');
  let work=null;
  const i=flags.indexOf('--accept');
  if(i>=0){
    guard(flags[i+1]&&!flags[i+1].startsWith('--'),'choose a private work folder');
    work=link.folder(flags[i+1]);flags.splice(i,2);
    if(root)guard(work!==root&&!work.startsWith(root+path.sep)&&!root.startsWith(work+path.sep),'separate task folder required');
  }
  const has=x=>flags.includes('--'+x);
  guard(flags.every(x=>['--renew','--roll','--startup','--frames','--video','--return-files'].includes(x)),'unsupported option');
  guard(work||(!has('roll')&&!has('return-files')),'model permissions required');
  const p={id:crypto.randomBytes(16).toString('hex'),role,host,port:Number(port),days,start:Date.now(),
    route:root||host+':'+port,work,share:has('return-files'),renew:has('renew'),roll:has('roll'),
    startup:has('startup'),types:['frames','video'].filter(has),me:k.me,to:k.to,pair:sha(link.fileBytes(pair))};
  save(plan,p);
  return summary();
}
function summary(){
  const receiver=rounds.status();
  if(!fs.existsSync(plan))return {state:'disabled',receiver};
  const p=load(plan),range=period(p);
  const {role,days,renew,roll,types,share,startup}=p;
  const q=scheduler.quota(p);
  return {frames:q?{until:q.until,used:q.used,limit:64}:null,state:range?'configured':'expired',...range,role,days,renew,roll,types,share,startup,models:!!p.work,receiver};
}
function stop(){
  if(fs.existsSync(plan))fs.unlinkSync(plan);
  return {state:'revoked',receiver:rounds.status()};
}
function install(){
  const p=load(plan);
  guard(p.startup&&p.role==='peer'&&period(p),'peer plan with --startup required');
  const target=path.join(link.profile,'boot');
  fs.mkdirSync(target,{mode:0o700});
  for(const name of ['session','link','jobs','rounds','compute','schedule','video','codex','text-files','products','diagnostics']){
    const file=name+'.cjs';
    const body=link.fileBytes(path.join(__dirname,file)).toString('utf8').replace(/\r\n/g,'\n');
    fs.writeFileSync(path.join(target,file),body,{mode:0o600,flag:'wx'});
  }
  return {state:'prepared',requires:'matching HarmonyOS client'};
}
async function cycle(p,k,controller,current){
  const usage=path.join(dir,'budget-'+p.id+'.json');
  const count=fs.existsSync(usage)?load(usage):{round:1,calls:0};
  guard(Number.isSafeInteger(count.round)&&count.round>0&&Number.isInteger(count.calls)&&count.calls>=0&&count.calls<=8,'invalid counter');
  const persist=({round,calls})=>{
    const scratch=usage+'.'+crypto.randomBytes(8).toString('hex');
    save(scratch,{round,calls});fs.renameSync(scratch,usage);
  };
  const io=jobs.transport(p.route);
  const opts={minutes:Math.min(480,(period(p).until-Date.now())/60000),accept:!!p.work,work:p.work,files:true,share:p.share,
    roll:p.roll,signal:controller.signal,allowed:current,count,persist};
  guard(opts.minutes>0&&current(),'expired');
  opts.session=rounds.start(opts);
  let server,timer;
  try{
    if(p.role==='host'){
      const identity=link.identity(load(pair));
      server=link.serve(identity,p.route,p.host,p.port,true);
      await once(server,'listening');
      server.once('close',()=>controller.abort());
    }
    opts.tick=async(io,k)=>{
      const allowed=()=>current()&&!controller.signal.aborted;
      await scheduler.tick(io,k,p,allowed);
      if(allowed()&&p.types.length)await compute.poll(io,k,p.types,allowed,p);
    };
    timer=setInterval(()=>{if(!current())controller.abort()},400);

    await jobs.watch(io,k,opts);
  }finally{
    clearInterval(timer);
    if(server){server.close();server.closeAllConnections()}
    opts.session.close();
  }
}
async function run(automatic=false){
  const p=load(plan),k=jobs.keys();
  guard(!automatic||p.startup,'local startup not authorized');
  guard(period(p)&&p.me===k.me&&p.to===k.to&&sha(link.fileBytes(pair))===p.pair,'expired or identity changed');
  const initial=sha(link.fileBytes(plan));
  let exit=false,controller;
  const current=()=>{
    try{return !exit&&!!period(p)&&sha(link.fileBytes(plan))===initial&&sha(link.fileBytes(pair))===p.pair}
    catch{return false}
  };
  const finish=()=>{exit=true;controller?.abort()};
  process.once('SIGINT',finish);process.once('SIGTERM',finish);
  try{
    let retry=1000;
    while(current()){
      controller=new AbortController();
      try{await cycle(p,k,controller,current);retry=1000}
      catch(e){
        if(!['EADDRNOTAVAIL','ENETDOWN','ENETUNREACH'].includes(e.code))throw e;
        retry=Math.min(30000,retry*2);
      }
      const at=Date.now()+retry;
      while(current()&&Date.now()<at)await delay(250);
    }
    return {state:'stopped'};
  }finally{process.off('SIGINT',finish);process.off('SIGTERM',finish)}
}
async function main([action,...args]){
  jobs.prepare();
  if(action==='status')return summary();
  if(action==='stop')return stop();
  if(action==='plan')return configure(args,jobs.keys());
  if(action==='boot')return install();
  if(action==='run'||action==='resume')return run(action==='resume');
  throw Error('plan host dir IPv4 port days | plan peer IPv4 port days | run | status | stop | boot | resume');
}
module.exports={period,summary,configure,stop,run};
if(require.main===module)main(process.argv.slice(2)).then(v=>console.log(JSON.stringify(v))).catch(e=>{console.error(e.message);process.exitCode=2});
