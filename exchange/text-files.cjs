'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const field={type:'string'};
const schema={type:'object',additionalProperties:false,required:['summary','files'],properties:{
  summary:field,files:{type:'array',items:{type:'object',additionalProperties:false,required:['name','text'],properties:{name:field,text:field}}}
}};
function check(ok){if(!ok)throw Error('invalid text output')}
function parse(value){
  const obj=JSON.parse(value);
  check(obj&&Object.keys(obj).sort().join()==='files,summary'&&typeof obj.summary==='string'&&obj.summary.trim()&&Array.isArray(obj.files)&&obj.files.length<=5);
  const names=new Set();let size=0;
  for(const file of obj.files){
    check(file&&Object.keys(file).sort().join()==='name,text'&&typeof file.name==='string'&&typeof file.text==='string'&&
      /^[\p{L}\p{N}_-][\p{L}\p{N}_ -]{0,64}\.(?:md|txt|json|csv)$/iu.test(file.name)&&
      !/^(?:aux|prn|nul|con|com\d|lpt\d) *\./i.test(file.name));
    const name=file.name.normalize('NFC').toLowerCase();
    size+=Buffer.byteLength(file.text);
    check(size<=65536&&!names.has(name)&&!file.text.includes('\0'));
    if(name.endsWith('.json'))JSON.parse(file.text);
    // Restricted flat CSV only. Formulas, quoted/multiline cells and control codes are excluded.
    if(name.endsWith('.csv')){
      check(file.text.trim()&&!/[\x00-\x09\x0b\x0c\x0e-\x1f]/.test(file.text));
      const rows=file.text.trimEnd().split(/\r?\n/).map(line=>line.split(','));
      check(rows.every(row=>row.length===rows[0].length&&row.every(cell=>
        !/[";\x00-\x1f]/.test(cell)&&!/^[=+@-]/.test(cell.trimStart()))));
    }
    names.add(name);
  }
  return obj;
}
function commit(cwd,value){
  const result=parse(value);
  check(fs.realpathSync.native(cwd)===cwd&&fs.lstatSync(cwd).isDirectory());
  const out=path.join(cwd,'Documents');
  if(!result.files.length)return result.summary;
  const tmp=fs.mkdtempSync(path.join(cwd,'.save-'));
  const notes=[];
  try{
    for(const f of result.files){
      const target=path.join(tmp,f.name),buf=Buffer.from(f.text);
      fs.writeFileSync(target,buf,{flag:'wx',mode:0o600});
      check(fs.readFileSync(target).equals(buf));
      notes.push(f.name+' ('+buf.length+' B)');
    }
    check(!fs.existsSync(out));
    fs.renameSync(tmp,out);
    for(const f of result.files)check(fs.readFileSync(path.join(out,f.name),'utf8')===f.text);
    return result.summary+'\n已写入并回读 Documents/\n'+notes.join('\n');
  }finally{
    if(fs.existsSync(tmp))fs.rmSync(tmp,{recursive:true,force:true});
  }
}
async function openLocal(thread){
  if(process.platform!=='openharmony')return 'unsupported';
  if(thread!==null&&!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(thread))return 'invalid';
  const dir=path.join('/data/storage/el2/base/files/home','.harmony-link','windows');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  check(fs.realpathSync.native(dir)===dir);
  if(fs.existsSync(path.join(dir,'disabled')))return 'disabled';
  const dest=path.join(dir,crypto.randomBytes(16).toString('hex')+(thread===null?'.ping':'.open'));
  fs.writeFileSync(dest+'.tmp',JSON.stringify({v:1,thread,at:Date.now()}),{flag:'wx',mode:0o600});
  fs.renameSync(dest+'.tmp',dest);
  for(let i=0;i<20;i++){
    await new Promise(r=>setTimeout(r,400));
    if(fs.existsSync(dest+'.status')){
      const state=fs.readFileSync(dest+'.status','utf8');
      fs.unlinkSync(dest+'.status');
      if(['online','visible','created','duplicate','limited','invalid','failed'].includes(state))return state;
      return 'unconfirmed';
    }
  }
  try{fs.unlinkSync(dest)}catch{}
  return 'unconfirmed';
}
module.exports={commit,parse,schema,openLocal};
