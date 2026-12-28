'use strict';
// Local HAP staging only. This utility never installs, signs, or removes the original.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os');
const directory=path.join(os.homedir(),'.harmony-stage');
const check=(v,msg='unsafe stage')=>{if(!v)throw Error(msg)};
const file=(id,ext)=>{
  check(/^[0-9a-f]{32}$/.test(id));
  return path.join(directory,id+ext);
};
function regular(f){
  const s=fs.lstatSync(f);
  check(s.isFile()&&s.nlink===1&&fs.realpathSync.native(f)===f&&s.size<=4294967296);
  return s;
}
function digest(f){
  const before=regular(f);
  const fd=fs.openSync(f,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{
    const st=fs.fstatSync(fd),hash=crypto.createHash('sha256'),buf=Buffer.alloc(1048576);
    check(st.ino===before.ino&&st.dev===before.dev);
    let n,total=0;
    while((n=fs.readSync(fd,buf,0,buf.length,null))>0){hash.update(buf.subarray(0,n));total+=n}
    const after=regular(f);
    check(total===st.size&&after.ino===st.ino&&after.mtimeMs===st.mtimeMs);
    return hash.digest('hex');
  }finally{fs.closeSync(fd)}
}
function prepare(src){
  const original=path.resolve(src);
  check(original.toLowerCase().endsWith('.hap')&&regular(original).size>0,'select a nonempty HAP');
  const id=crypto.randomBytes(16).toString('hex'),dest=file(id,'.hap');
  const info={id,pid:process.pid,bytes:regular(original).size,sha256:digest(original)};
  fs.writeFileSync(file(id,'.json'),JSON.stringify(info),{mode:0o600,flag:'wx'});
  fs.copyFileSync(original,dest,fs.constants.COPYFILE_EXCL);
  check(digest(dest)===info.sha256,'copy incomplete, retained for inspection');
  return {...info,state:'verified',copy:dest};
}
function inspect(id){
  const record=file(id,'.json'),copy=file(id,'.hap');
  check(regular(record).size<=2048);
  const info=JSON.parse(fs.readFileSync(record));
  check(info.id===id&&Number.isSafeInteger(info.pid)&&info.pid>0&&/^[0-9a-f]{64}$/.test(info.sha256));
  let busy=true;
  try{process.kill(info.pid,0)}catch(e){if(e.code==='ESRCH')busy=false}
  let state='missing';
  if(fs.existsSync(copy))state=regular(copy).size===info.bytes&&digest(copy)===info.sha256?'verified':'changed';
  return {id,state,busy,bytes:info.bytes,sha256:info.sha256};
}
function main([cmd,arg,confirm]){
  check(['prepare','check','list','clean'].includes(cmd),'prepare file.hap | check id | list | clean id --confirm');
  if(!fs.existsSync(directory)){
    if(cmd==='list')return [];
    check(cmd==='prepare','no stage');
    fs.mkdirSync(directory,{mode:0o700});
  }
  check(fs.realpathSync.native(directory)===directory&&fs.lstatSync(directory).isDirectory());
  if(cmd==='prepare')return prepare(arg);
  if(cmd==='list')return fs.readdirSync(directory).filter(n=>/^[0-9a-f]{32}\.json$/.test(n)).map(n=>n.slice(0,32));
  const info=inspect(arg);
  if(cmd==='check')return info;
  check(confirm==='--confirm'&&!info.busy&&info.state==='verified','retained: check owner, copy and confirmation');
  fs.unlinkSync(file(arg,'.hap'));fs.unlinkSync(file(arg,'.json'));
  return {id:arg,state:'removed-verified-copy'};
}
if(require.main===module)try{console.log(JSON.stringify(main(process.argv.slice(2))))}catch(e){console.error(e.message);process.exitCode=2}
