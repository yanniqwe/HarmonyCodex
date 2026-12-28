'use strict';
// Explicitly paired, signed work queue. The same program runs at either end.
// Transport certificates and permission to dispatch work are separate.
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const {profile,folder,fileBytes,identity,endpoint,request}=require('./link.cjs');
const {execute}=require('./codex.cjs');
const diagnostics=require('./diagnostics.cjs');
const output=require('./text-files.cjs');
const products=require('./products.cjs');
const data=path.join(profile,'dispatch');
const rounds=require('./rounds.cjs').control(data);
const mine=path.join(data,'signing.pem'),other=path.join(data,'peer.pem');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const now=()=>Math.floor(Date.now()/1000);
const check=(ok,reason)=>{if(!ok)throw Error(reason)};
const valid=s=>typeof s==='string'&&/^[0-9a-f]{32}$/.test(s);
const id32=()=>crypto.randomBytes(16).toString('hex');
const delay=t=>new Promise(resolve=>setTimeout(resolve,t));
const raw=x=>Buffer.from(JSON.stringify(x),'utf8');
const exclusive=(f,x)=>fs.writeFileSync(f,x,{flag:'wx',mode:0o600});
function get(f,max=131072){
  check(fs.lstatSync(f).size<=max,'oversize');return fileBytes(f);
}
function save(f,obj){
  const t=f+'.'+id32();
  exclusive(t,raw(obj));fs.renameSync(t,f);
}
function plain(text){
  check(typeof text==='string'&&text.trim()&&Buffer.byteLength(text)<=8192&&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text),'invalid text');
  check(!/-----BEGIN [A-Z0-9 ]*PRIVATE KEY|bearer\s+\S{12,}|(?:sk-|ghp_)[\w-]{14,}|(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|密码|口令)\s*[:=：]\s*\S+/i.test(text),'sensitive text');
  return text;
}
function prepare(){
  check(fs.existsSync(path.join(profile,'pair.json')),'pair the file transport first');
  if(!fs.existsSync(data))fs.mkdirSync(data,{mode:0o700});
  check(fs.lstatSync(data).isDirectory()&&fs.realpathSync.native(data)===data,'unsafe local profile');
  if(process.platform!=='win32')check(!(fs.statSync(data).mode&0o077),'private folder required');
}
function init(pub){
  check(!fs.existsSync(pub),'file exists');
  if(!fs.existsSync(mine)){
    const k=crypto.generateKeyPairSync('ed25519');
    exclusive(mine,k.privateKey.export({type:'pkcs8',format:'pem'}));
  }
  const key=crypto.createPublicKey(get(mine,2048)).export({type:'spki',format:'pem'});
  exclusive(pub,key);return {publicKey:sha(key)};
}
function trust(pub,hash){
  const bytes=get(pub,2048);
  check(sha(bytes)===hash&&bytes.toString('ascii').startsWith('-----BEGIN PUBLIC KEY-----'),'verify the fingerprint in person');
  const peer=crypto.createPublicKey(bytes);
  check(peer.asymmetricKeyType==='ed25519'&&!peer.equals(crypto.createPublicKey(get(mine,2048))),'different peer required');
  exclusive(other,bytes);return {paired:true};
}
function keys(){
  const secret=crypto.createPrivateKey(get(mine,2048));
  const peer=crypto.createPublicKey(get(other,2048));
  const fingerprint=k=>sha(k.export({type:'spki',format:'der'}));
  return {secret,peer,me:fingerprint(crypto.createPublicKey(secret)),to:fingerprint(peer)};
}
function sign(k,payload){
  const body=raw({v:1,from:k.me,to:k.to,...payload});
  return raw({body:body.toString('base64'),signature:crypto.sign(null,body,k.secret).toString('base64')});
}
function verify(k,bytes,kind,id,at=now()){
  check(valid(id)&&bytes.length<=49152,'invalid envelope');
  const box=JSON.parse(bytes);
  const body=Buffer.from(box.body,'base64');
  check(crypto.verify(null,body,k.peer,Buffer.from(box.signature,'base64')),'untrusted signature');
  const x=JSON.parse(body);
  check(x.from===k.to&&x.to===k.me&&x.v===1&&x.kind===kind&&x.id===id,'unexpected packet');
  check(Number.isSafeInteger(x.time)&&x.time<=at+120&&at-x.time<=(kind==='job'?900:604800),'expired');
  check(['task','chat','note'].includes(x.action),'unsupported action');
  plain(x.text);
  if(kind==='reply')check(typeof x.ok==='boolean'&&/^[a-f0-9]{64}$/.test(x.ref),'invalid reply');
  if(x.files!==undefined){check(kind==='reply'&&x.ok&&x.action==='task','unexpected files');products.verify(x.files)}
  return x;
}
function transport(route){
  if(!route)throw Error('specify a shared folder or private IPv4:port');
  const ip=/^(\d+[.]\d+[.]\d+[.]\d+):(\d+)$/.exec(route);
  if(ip){
    const port=endpoint(ip[1],ip[2]);
    const tls=identity(JSON.parse(get(path.join(profile,'pair.json'))));
    const api=(op,n,f)=>request(tls,ip[1],port,op,n,f);
    const temp=async fn=>{
      const d=fs.mkdtempSync(path.join(data,'transfer-'));
      try{return await fn(path.join(d,'message'))}finally{fs.rmSync(d,{recursive:true,force:true})}
    };
    return {status:async()=>{
        const doc=await api('status');
        check(doc.version===1&&typeof doc.edit==='boolean','unknown file service');
        return doc.edit?'paired-write':'paired-read';
      },list:()=>api('ls'),
      read:(n,max=65536)=>temp(async t=>{await api('get',n,t);return get(t,max)}),
      create:(n,bytes)=>temp(async t=>{exclusive(t,bytes);await api('new',n,t)})};
  }
  const dir=folder(route);
  return {status:async()=>{fs.readdirSync(folder(dir));return 'local-directory'},list:async()=>fs.readdirSync(folder(dir)),
    read:async (n,max=65536)=>get(path.join(folder(dir),n),max),
    create:async(n,bytes)=>exclusive(path.join(folder(dir),n),bytes)};
}
const dest=(k,kind,id)=>'HX-'+kind+'-'+k.to.slice(0,16)+'-'+id+'.json';
const source=(k,kind,id)=>'HX-'+kind+'-'+k.me.slice(0,16)+'-'+id+'.json';
function record(side,id){check(valid(id),'invalid id');return path.join(data,side+'-'+id+'.json')}
async function deliver(io,n,bytes){
  try{await io.create(n,bytes)}catch(e){
    if(!(await io.list()).includes(n))throw e;
  }
  check((await io.read(n)).equals(bytes),'remote file mismatch');
}
// Check our own signed request against the local index before display and delivery.
function outgoing(k,id,s){
  const bytes=Buffer.from(s.packet,'base64');
  check(s.id===id&&s.state==='sending'&&s.ref===sha(bytes),'local task changed');
  const self={peer:crypto.createPublicKey(k.secret),to:k.me,me:k.to};
  const job=verify(self,bytes,'job',id,s.time);
  check(job.time===s.time&&job.action===s.action&&job.time<=now()+120,'local task changed');
  return job;
}
function draft(k,id){
  const job=outgoing(k,id,JSON.parse(get(record('queued',id))));
  check(job.action==='task','invalid draft');
  return job;
}
function stage(k,action,text,queue=false){
  check(['task','chat','note'].includes(action),'invalid action');
  if(queue){
    check(action==='task','only tasks may be queued');
    plain(text);
    for(const name of fs.readdirSync(data)){
      const m=/^queued-([a-f0-9]{32})[.]json$/.exec(name);
      if(!m)continue;
      let previous;
      try{previous=draft(k,m[1])}catch{continue}
      if(previous.text===text&&now()-previous.time<=900){
        return {id:previous.id,action,state:'queued',existing:true};
      }
    }
  }
  const id=id32(),time=now();
  const packet=sign(k,{id,time,kind:'job',action,text:plain(action==='chat'?'new conversation':text)});
  const local=record(queue?'queued':'sent',id);
  const state={id,action,time,ref:sha(packet),packet:packet.toString('base64'),state:'sending'};
  exclusive(local,raw(state));
  return {id,action,state:queue?'queued':'sending'};
}
function drop(id){
  // A local draft can be dropped only while the exclusive queue entry exists.
  fs.unlinkSync(record('queued',id));
  return {id,state:'discarded'};
}
async function submit(io,k,id){
  const f=record('queued',id),s=draft(k,id);
  check(now()-s.time<=900,'draft expired');
  // Either this rename wins or a concurrent drop wins. No delivery before rename.
  fs.renameSync(f,record('sent',id));
  return resend(io,k,id);
}
async function send(io,k,action,text){
  const {id}=stage(k,action,text);
  try{await resend(io,k,id)}catch{throw Error('delivery unconfirmed; retry same ID '+id)}
  return {id,action,state:'stored'};
}
async function resend(io,k,id){
  const local=record('sent',id),s=JSON.parse(get(local));
  check(s.state==='sending'&&now()-s.time<=900,'not retryable');
  outgoing(k,id,s);
  await deliver(io,dest(k,'job',id),Buffer.from(s.packet,'base64'));
  delete s.packet;s.state='stored';save(local,s);return {id,state:s.state};
}
async function receive(io,k,id){
  const bytes=await io.read(source(k,'job',id));
  return {...verify(k,bytes,'job',id),ref:sha(bytes)};
}
async function withdraw(io,k,id){
  const file=record('sent',id),s=JSON.parse(get(file));
  check(['stored','withdraw-requested'].includes(s.state)&&s.action!=='note'&&now()-s.time<=900,'not pending');
  const name=dest(k,'withdraw',id);
  // Keep the original timestamp for idempotent delivery across transport failures.
  const packet=sign(k,{id,time:s.time,kind:'withdraw',ref:s.ref,action:s.action,text:'withdraw'});
  await deliver(io,name,packet);
  if(JSON.parse(get(file)).state!=='returned'){s.state='withdraw-requested';save(file,s)}
  return {id,state:'withdraw-requested'};
}
async function cancelled(io,k,j,entries){
  if(j.action==='note')return false;
  const name=source(k,'withdraw',j.id);
  if(!(entries||await io.list()).includes(name))return false;
  const x=verify(k,await io.read(name),'withdraw',j.id);
  check(x.ref===j.ref&&x.action===j.action&&x.time===j.time&&x.text==='withdraw','unexpected withdrawal');
  return true;
}
async function list(io,k){
  const found=[];
  const pat=new RegExp('^HX-job-'+k.me.slice(0,16)+'-([a-f0-9]{32})[.]json$');
  const entries=await io.list();
  for(const n of entries){
    const match=pat.exec(n);if(!match)continue;
    const id=match[1],local=record('in',id);
    if(fs.existsSync(local)){
      const s=JSON.parse(get(local));found.push({id,time:s.time,action:s.action,state:s.state,text:s.text});continue;
    }
    try{
      const j=await receive(io,k,id);
      found.push({id,time:j.time,action:j.action,state:await cancelled(io,k,j,entries)?'withdrawal':'pending',text:j.text});
    }catch{/* Ignore unrelated, expired or unsigned data. */}
  }
  return found.sort((a,b)=>a.time-b.time);
}
async function reply(io,k,id){
  const sent=record('sent',id),s=JSON.parse(get(sent));
  if(s.state==='returned')return s;
  const name=source(k,'reply',id);
  if(!(await io.list()).includes(name))return {id,state:s.state};
  const r=verify(k,await io.read(name),'reply',id);
  check(s.ref===r.ref&&s.action===r.action&&r.time>=s.time-120,'reply mismatch');
  delete s.packet;Object.assign(s,{state:'returned',ok:r.ok,result:r.text});
  if(r.files)s.files=r.files;
  save(sent,s);return s;
}
async function flush(io,k,id){
  const local=record('in',id),s=JSON.parse(get(local));
  check(s.state==='returning','no pending reply');
  await products.exportFiles(s,io,deliver);
  await deliver(io,dest(k,'reply',id),Buffer.from(s.packet,'base64'));
  delete s.packet;s.state='returned';save(local,s);
  return {id,state:s.state,ok:s.ok};
}
function makeWork(parent,id){
  check(valid(id),'invalid id');
  const p=folder(parent);
  const cwd=path.join(p,'Job-'+id);
  fs.mkdirSync(cwd,{mode:0o700});
  check(fs.realpathSync.native(cwd)===cwd,'unsafe workspace');return cwd;
}
async function run(io,k,id,opts={}){
  const j=await receive(io,k,id);
  const local=record('in',id);
  const s={id,action:j.action,ref:j.ref,time:j.time,state:'running',text:j.text};
  check(!fs.existsSync(local),'job already handled');
  const withdrawn=await cancelled(io,k,j);
  check(!opts.cancelOnly||withdrawn,'withdrawal unavailable');
  const special=diagnostics.parse(j.action,j.text);
  if(!withdrawn){
    if(opts.build||special.kind==='build'){
      check(opts.build&&special.kind==='build'&&special.body,'review a marked build task and run it with --build');
      check(!opts.files&&!opts.share&&!opts.write&&!opts.verifyNpu,'conflicting build options');
    }
    if(opts.verifyNpu)check(special.kind==='verify','expected a marked NPU receipt');
    if(j.action!=='note'&&special.kind!=='verify')check(opts.work,'select a private work directory');
  }
  // Claim once before opening a new thread. Never replay an interrupted task.
  exclusive(local,raw(s));
  let result=withdrawn?'接收端已在执行前撤回。':'received',ok=!withdrawn;
  try{
    if(!withdrawn&&special.kind==='verify'){
      ({ok,result}=diagnostics.verify(special.body));
    }else if(!withdrawn&&j.action!=='note'){
      const cwd=makeWork(opts.work,id);
      s.work=cwd;save(local,s);
      const answer=await (opts.execute||execute)({cwd,action:j.action,text:opts.build?special.body:j.text,
        build:!!opts.build,write:!!opts.write||!!opts.build,files:!!opts.files,
        signal:opts.signal,started:tid=>{s.thread=tid;save(local,s)}});
      if(opts.files&&j.action==='task'){
        const doc=output.parse(answer);
        plain(doc.summary+'\n'+doc.files.map(f=>f.name).join('\n')+' '.repeat(140));
        result=plain(output.commit(cwd,answer));
        if(opts.share)s.files=products.describe(doc.files);
      }else result=plain(answer);
      if(opts.open&&s.thread)s.window=await output.openLocal(s.thread).catch(()=>'unconfirmed');
    }
  }catch(e){
    ok=false;delete s.files;
    result=e.message==='stopped'?'任务已停止。':'未能完成或回传，请在接收端核对会话。';
  }
  const packet=sign(k,{id,time:now(),kind:'reply',action:j.action,text:result,ref:j.ref,ok,files:s.files});
  Object.assign(s,{state:'returning',ok,packet:packet.toString('base64')});save(local,s);
  return flush(io,k,id);
}
async function watch(io,k,opts){
  const session=opts.session;
  const end=session.until;
  let last=0,delayMs=1500;
  while(Date.now()<end&&!opts.signal.aborted){
    try{
      const items=await list(io,k);
      session.idle();
      if(opts.tick)await opts.tick(io,k,opts.signal);
      if(opts.signal.aborted||Date.now()>=end)break;
      for(const item of items){
        if(opts.signal.aborted||Date.now()>=end||opts.allowed&&!opts.allowed())break;
        if(item.state==='returning'){await flush(io,k,item.id);continue}
        if(item.state==='withdrawal'){
          await run(io,k,item.id,{cancelOnly:true});
          continue;
        }
        if(item.state!=='pending')continue;
        // A listener must not consume or grant a one-off build request.
        if(diagnostics.parse(item.action,item.text).kind==='build')continue;
        if(item.action!=='note'){
          if(!session.available()||Date.now()-last<30000)continue;
          last=Date.now();
        }
        session.begin(item.action!=='note');
        await run(io,k,item.id,opts);
        session.idle();
      }
      delayMs=2000;
    }catch{session.offline();delayMs=Math.min(30000,delayMs*2)}
    const wake=Math.min(end,Date.now()+delayMs);
    while(!opts.signal.aborted&&Date.now()<wake)await delay(Math.min(300,wake-Date.now()));
  }
}
async function cli(args){
  let [op,route,id,...flags]=args;
  if(op==='verify-npu'){
    check(args.length===2,'verify-npu <file or ->');
    const bytes=route==='-'?fs.readFileSync(0):get(path.resolve(route),1024);
    check(bytes.length<=1024,'receipt too long');
    const decision=diagnostics.verify(new TextDecoder('utf8',{fatal:true}).decode(bytes));
    if(!decision.ok)process.exitCode=1;
    return decision;
  }
  const connecting=op==='connect';
  let host,port;
  if(connecting){
    [host,port,id,...flags]=args.slice(2);
    endpoint(host,port);
    op='listen';
  }
  prepare();
  if(op==='status')return rounds.status();
  if(op==='renew')return rounds.renew();
  if(op==='popup')return {window:await output.openLocal(null)};
  if(args.includes('--build')||args.includes('--verify-npu')){
    check(op==='run','special execution modes require a single run');
    const build=flags.includes('--build');
    check(build ? flags.length===3&&flags.includes('--work')&&!flags.includes('--verify-npu') :
      flags.length===1&&flags[0]==='--verify-npu','run route ID --work Jobs --build | run route ID --verify-npu');
  }
  if(op==='init')return init(route);
  if(op==='trust')return trust(route,id);
  const k=keys();
  if(op==='queue'){
    check(route&&id===undefined,'queue textfile');
    const input=route==='-'?fs.readFileSync(0):get(path.resolve(route),8192);
    return stage(k,'task',new TextDecoder('utf8',{fatal:true}).decode(input),true);
  }
  if(op==='drop')return drop(route);
  if(op==='history'){
    return fs.readdirSync(data).filter(n=>/^(?:in|sent|queued)-[0-9a-f]{32}\.json$/.test(n)).map(n=>{
      if(n.startsWith('queued-')){
        const id=n.slice(7,-5);
        try{
          const {time,action,text}=draft(k,id);
          return {id,state:now()-time>900?'expired':'queued',side:'sent',time,action,text};
        }catch{return {id,state:'invalid',side:'sent',time:0,action:'task',text:'暂存校验失败，请取消后重新核对。'}}
      }
      const {id,state,action,time,work,ok,window,thread}=JSON.parse(get(path.join(data,n)));
      return {id,state,action,time,work,ok,window,thread,side:n.split('-')[0]};
    }).sort((a,b)=>b.time-a.time);
  }
  const io=transport(route);
  if(op==='recover'){
    const state=await reply(io,k,id);
    if(state.state==='returned'||state.state==='stored'||state.state==='withdraw-requested')return state;
    check(state.state==='sending'&&flags.length===1&&flags[0]==='--confirm','explicit retry confirmation required');
    return resend(io,k,id);
  }
  if(op==='submit')return submit(io,k,id);
  if(op==='withdraw')return withdraw(io,k,id);
  if(op==='inspect'){
    let transport='unavailable';
    try{transport=await io.status()}catch{}
    return {transport,receiver:rounds.status(),model:'not-tested'};
  }
  if(op==='list')return list(io,k);
  if(op==='get'||op==='fetch'){
    check(flags.length===(op==='get'?2:1),'get route ID filename directory | fetch route ID directory');
    return products.collect(io,await reply(io,k,id),flags.at(-1),op==='get'?flags[0]:undefined);
  }
  if(op==='chat')return send(io,k,'chat','');
  let waiting=id;
  if(op==='task'||op==='note'||op==='ask'){
    if(op==='ask'&&flags.length)check(flags.length===1&&/^[0-9]+$/.test(flags[0])&&Number(flags[0])>=1&&Number(flags[0])<=900,'invalid duration');
    const input=id==='-'?fs.readFileSync(0):get(path.resolve(id),8192);
    const submitted=await send(io,k,op==='ask'?'task':op,new TextDecoder('utf8',{fatal:true}).decode(input));
    if(op!=='ask')return submitted;
    waiting=submitted.id;console.error('Stored '+waiting);
  }
  if(op==='result')return reply(io,k,id);
  if(op==='retry'){const prior=await reply(io,k,id);return prior.state==='sending'?resend(io,k,id):prior}
  if(op==='flush')return flush(io,k,id);
  if(op==='wait'||op==='ask'){
    const seconds=Number(flags[0]||90);
    check(Number.isInteger(seconds)&&seconds>=1&&seconds<=900,'invalid duration');
    const end=Date.now()+seconds*1000;
    do{
      try{const r=await reply(io,k,waiting);if(r.state==='returned')return r}
      catch(e){if(!['ETIMEDOUT','ECONNRESET','ECONNREFUSED','EHOSTUNREACH','ENETUNREACH'].includes(e.code)&&e.message!=='timeout')throw e}
      await delay(1800);
    }while(Date.now()<end);
    return {id:waiting,state:'waiting'};
  }
  const controller=new AbortController();
  process.once('SIGINT',()=>controller.abort());
  process.once('SIGTERM',()=>controller.abort());
  const destIndex=flags.indexOf('--work');
  for(let i=0;i<flags.length;i++){
    if(flags[i]==='--work'){check(++i<flags.length&&!flags[i].startsWith('--'),'missing directory');continue}
    check(['--open','--files','--write','--accept','--share-files','--build','--verify-npu'].includes(flags[i]),'unknown option');
  }
  check(flags.filter(x=>x==='--work').length<=1,'duplicate work directory');
  check(!(flags.includes('--write')&&flags.includes('--files')),'choose one output mode');
  check(!flags.includes('--share-files')||flags.includes('--files'),'--share-files requires --files');
  const opts={build:flags.includes('--build'),verifyNpu:flags.includes('--verify-npu'),share:flags.includes('--share-files'),open:flags.includes('--open'),files:flags.includes('--files'),write:flags.includes('--write'),accept:flags.includes('--accept'),
              work:destIndex<0?null:flags[destIndex+1],signal:controller.signal};
  if(opts.work){
    opts.work=folder(opts.work);
    if(!/^\d+[.]\d+[.]\d+[.]\d+:\d+$/.test(route)){
      const r=folder(route);
      check(opts.work!==r&&!opts.work.startsWith(r+path.sep)&&!r.startsWith(opts.work+path.sep),'separate shared and task folders');
    }
  }
  if(op==='run')return run(io,k,id,opts);
  if(op==='listen'){
    opts.minutes=Number(id||30);
    check(Number.isInteger(opts.minutes)&&opts.minutes>=1&&opts.minutes<=480,'duration 1-480');
    check(!opts.accept||opts.work,'--accept requires --work');
    let server;
    opts.session=rounds.start(opts);
    try{
    if(connecting){
      const dir=folder(route);
      const tls=identity(JSON.parse(get(path.join(profile,'pair.json'))));
      server=require('./link.cjs').serve(tls,dir,host,port,true);
      await require('node:events').once(server,'listening');
      server.once('close',()=>controller.abort());
    }
    await watch(io,k,opts);return {state:'stopped'}
    }finally{
      opts.session.close();
      if(server){server.close();server.closeAllConnections()}
    }
  }
  throw Error('init, trust, note, task, ask, chat, list, run, result, wait, retry, flush, history, listen, connect, status, renew, popup, get, fetch, inspect, withdraw, queue, submit, drop, verify-npu');
}
module.exports={deliver,stage,drop,submit,products,withdraw,init,trust,prepare,keys,sign,verify,plain,transport,send,list,run,flush,reply,watch,receive};
if(require.main===module)cli(process.argv.slice(2)).then(v=>console.log(JSON.stringify(v))).catch(e=>{
  console.error(e.code||e.message);process.exitCode=2;
});
