'use strict';
// The sender adds a text file to the peer's explicitly shared folder.
// Only the receiver can create a local receipt. It is never an instruction or a model response.
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
const {request,identity,profile,fileBytes,folder}=require('./link.cjs');
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const valid=id=>/^[a-f0-9]{64}$/.test(id);
function check(ok){if(!ok)throw Error('Invalid message, digest or arguments')}
function note(id){check(valid(id));return 'Note-'+id+'.txt'}
function ack(id){check(valid(id));return 'Ack-'+id+'.json'}
function receive(dir,id){
  const bytes=fileBytes(path.join(dir,note(id)));
  check(bytes.length<=65536&&hash(bytes)===id);
  const msg=JSON.parse(bytes);
  check(msg.kind==='text'&&typeof msg.text==='string'&&typeof msg.sent==='string');
  return msg;
}
async function main([op,a,b,c]){
  if(op==='inbox'||op==='ack'){
    const dir=folder(a);
    if(op==='inbox'){
      for(const file of fs.readdirSync(dir)){
        const m=/^Note-([0-9a-f]{64})[.]txt$/.exec(file);
        if(!m)continue;
        try{
          const msg=receive(dir,m[1]);
          console.log(JSON.stringify({id:m[1],sent:msg.sent,text:msg.text,receipt:fs.existsSync(path.join(dir,ack(m[1])))}));
        }catch{console.warn('Skipped invalid message')}
      }
      return;
    }
    receive(dir,b);
    const receipt={kind:'received',id:b,at:new Date().toISOString()};
    fs.writeFileSync(path.join(dir,ack(b)),JSON.stringify(receipt),{flag:'wx',mode:0o600});
    console.log(JSON.stringify(receipt));return;
  }
  check(op==='post'||op==='check');
  const peer=identity(JSON.parse(fs.readFileSync(path.join(profile,'pair.json'))));
  const tmp=fs.mkdtempSync(path.join(profile,'mail-'));
  try{
    const data=path.join(tmp,'text');
    if(op==='post'){
      const text=new TextDecoder('utf8',{fatal:true}).decode(fileBytes(c));
      const body=JSON.stringify({kind:'text',nonce:crypto.randomUUID(),sent:new Date().toISOString(),text});
      check(text.trim()&&Buffer.byteLength(body)<=65536);
      fs.writeFileSync(data,body,{flag:'wx',mode:0o600});
      const id=hash(body);
      await request(peer,a,b,'new',note(id),data);
      console.log(JSON.stringify({id,stored:true}));return;
    }
    check(valid(c));
    const files=await request(peer,a,b,'ls');
    if(!files.includes(ack(c))){console.log(JSON.stringify({id:c,receipt:false}));return}
    await request(peer,a,b,'get',ack(c),data);
    const result=JSON.parse(fileBytes(data));
    check(result.kind==='received'&&result.id===c&&typeof result.at==='string');
    console.log(JSON.stringify({id:c,receipt:true,at:result.at}));
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
main(process.argv.slice(2)).catch(e=>{console.error(e.code||e.message);process.exitCode=2});
