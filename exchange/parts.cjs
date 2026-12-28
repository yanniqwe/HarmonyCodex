'use strict';
// Retry an existing preview transfer without re-running the receiver's task.
const jobs=require('./jobs.cjs'),link=require('./link.cjs'),cpu=require('./compute.cjs');
const crypto=require('node:crypto'),path=require('node:path');
const unit=96*1024,limit=16*1024*1024;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function check(ok){if(!ok)throw Error('invalid or incomplete preview')}
const stem=(to,id)=>'HX-cpu-'+to.slice(0,16)+'-'+id+'-result';
const part=(name,i)=>name+'-p'+String(i).padStart(4,'0')+'.bin';
async function offer(io,k,id){
  const dir=path.join(link.profile,'dispatch');
  const packet=link.fileBytes(path.join(dir,'cpu-ready-'+id+'.json'));
  const own={peer:crypto.createPublicKey(k.secret),to:k.me,me:k.to};
  const v=jobs.verify(own,packet,'computed',id);
  check(v.text==='video');
  const data=link.fileBytes(path.join(dir,'cpu-in-'+id+'.json.avi'));
  check(data.length===v.values.bytes&&hash(data)===v.values.sha256);
  const name=stem(k.to,id),n=Math.ceil(data.length/unit);
  for(let i=0;i<n;i++){
    await jobs.deliver({...io,read:x=>io.read(x,unit)},part(name,i),data.subarray(i*unit,(i+1)*unit));
  }
  await jobs.deliver(io,name+'.json',packet);
  return {id,parts:n,state:'available'};
}
async function collect(io,k,id,input,dest){
  const name=stem(k.me,id);
  const packet=await io.read(name+'.json');
  const v=jobs.verify(k,packet,'computed',id);
  check(v.text==='video'&&Number.isSafeInteger(v.values.bytes)&&v.values.bytes>0&&v.values.bytes<=limit);
  const count=v.values.bytes;
  const parts={
    async read(key){
      if(key===name+'.json')return packet;
      check(key===name+'.avi');
      const chunks=[];
      for(let offset=0;offset<count;offset+=unit){
        const b=await io.read(part(name,offset/unit),unit);
        check(b.length===Math.min(unit,count-offset));chunks.push(b);
      }
      const b=Buffer.concat(chunks);check(hash(b)===v.values.sha256);
      return b;
    }
  };
  return cpu.collect(parts,k,id,input,dest);
}
async function main([op,route,id,file,folder]){
  check(typeof id==='string'&&/^[a-f0-9]{32}$/.test(id));
  jobs.prepare();
  const io=jobs.transport(route),k=jobs.keys();
  if(op==='offer')return offer(io,k,id);
  if(op==='collect')return collect(io,k,id,file,folder);
  throw Error('offer route id | collect route id input folder');
}
main(process.argv.slice(2)).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.message);process.exitCode=2});
