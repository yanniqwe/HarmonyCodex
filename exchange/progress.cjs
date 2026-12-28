'use strict';
// Signed textual handoff only. There is deliberately no execution path.
const jobs=require('./jobs.cjs'),link=require('./link.cjs');
const crypto=require('node:crypto'),fs=require('node:fs');
const prefix=who=>'HX-progress-'+who.slice(0,16)+'-';
async function post(io,k,text){
  const id=crypto.randomBytes(16).toString('hex');
  const packet=jobs.sign(k,{id,kind:'progress',action:'note',time:Math.floor(Date.now()/1000),text:jobs.plain(text)});
  await jobs.deliver(io,prefix(k.to)+id+'.json',packet);
  return {id,state:'stored'};
}
async function read(io,k){
  const re=new RegExp('^'+prefix(k.me)+'([0-9a-f]{32})[.]json$');
  const out=[];
  for(const name of await io.list()){
    const id=re.exec(name)?.[1];
    if(!id)continue;
    const bytes=await io.read(name);
    try{
      const doc=jobs.verify(k,bytes,'progress',id);
      if(doc.action==='note')out.push({id,time:doc.time,text:doc.text});
    }catch{/* Ignore incomplete, expired or untrusted records. */}
  }
  return out.sort((a,b)=>b.time-a.time).slice(0,10);
}
async function main([op,route,file]){
  jobs.prepare();
  const k=jobs.keys(),io=jobs.transport(route);
  if(op==='read')return read(io,k);
  if(op==='post'){
    const data=file==='-'?fs.readFileSync(0):link.fileBytes(file);
    return post(io,k,new TextDecoder('utf8',{fatal:true}).decode(data));
  }
  throw Error('read route | post route file');
}
module.exports={post,read};
if(require.main===module)main(process.argv.slice(2)).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.message);process.exitCode=2});
