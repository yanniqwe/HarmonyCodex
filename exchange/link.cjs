'use strict';
// Two explicit peers. Single-directory, single-file transfer. No remote shell or background installer.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const https=require('node:https'),net=require('node:net'),crypto=require('node:crypto');
const MAX=16*1024*1024;
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const isHash=s=>typeof s==='string' && /^[0-9a-f]{64}$/.test(s);
function check(ok,reason){if(!ok)throw Error(reason)}
const profile=path.resolve(process.env.HARMONY_LINK_PROFILE||path.join(os.homedir(),'.harmony-link'));
const keyFile=path.join(profile,'identity.pem');
const bundle=path.join(profile,'pair.json');
function init(outfile){
  fs.mkdirSync(profile,{recursive:true,mode:0o700});
  check(!fs.lstatSync(profile).isSymbolicLink(),'profile');
  const key=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const pub=key.publicKey.export({format:'pem',type:'spki'});
  check(!fs.existsSync(outfile),'exists');
  fs.writeFileSync(keyFile,key.privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600,flag:'wx'});
  fs.writeFileSync(outfile,pub,{flag:'wx',mode:0o600});
  console.log('Public key SHA-256',sha(pub));
}
function identity(doc){
  const key=fs.readFileSync(keyFile);
  const s=fs.lstatSync(keyFile);
  check(s.isFile()&&(process.platform==='win32'||!(s.mode&0o077)),'private key permissions');
  const privateKey=crypto.createPrivateKey(key);
  check(doc.devices.length===2,'pair');
  const certs=doc.devices.map(x=>new crypto.X509Certificate(x));
  const i=certs.findIndex(c=>c.checkPrivateKey(privateKey));
  check(i>=0&&!certs[1-i].checkPrivateKey(privateKey),'pair mismatch');
  const issuer=new crypto.X509Certificate(doc.ca);
  check(issuer.ca&&certs.every(c=>!c.ca&&c.verify(issuer.publicKey)),'certificate');
  return {tls:{key,cert:doc.devices[i],ca:doc.ca,minVersion:'TLSv1.3',rejectUnauthorized:true},
          peer:certs[1-i].fingerprint256};
}
function bind(file,hash){
  const bytes=fs.readFileSync(file);
  check(isHash(hash)&&sha(bytes)===hash,'pair digest mismatch');
  identity(JSON.parse(bytes));
  fs.writeFileSync(bundle,bytes,{flag:'wx',mode:0o600});
  console.log('Pair saved');
}
function endpoint(address,port){
  check(net.isIPv4(address)&&/^(?:127\.0\.0\.1$|10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(address),'private IPv4 only');
  check(/^\d{4,5}$/.test(String(port))&&Number(port)>=1024&&Number(port)<=65535,'invalid port');
  return Number(port);
}
function allowed(n){
  return typeof n==='string'&&Buffer.byteLength(n)<=160&&
    /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(n)&&!/[ .]$/.test(n)&&
    !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(n)&&
    !/(?:^|[ ._-])(?:auth|cookies?|passwords?|secrets?|tokens?|sessions?|login|id_rsa|id_ed25519|config|credentials?)(?:[ ._-]|$)|私钥|密码|密钥|凭据|令牌|证书/i.test(n)&&
    !/\.(?:pem|key|pub|p12|pfx|jks|keystore|crt|cer|db|sqlite3?|env|lnk|url|cmd|bat|exe|dll|ps1)$/i.test(n);
}
function fileBytes(f){
  const st=fs.lstatSync(f);
  check(st.isFile()&&st.nlink===1&&st.size<=MAX,'not an ordinary file');
  const fd=fs.openSync(f,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{
    const opened=fs.fstatSync(fd);
    check(st.dev===opened.dev&&st.ino===opened.ino&&opened.nlink===1&&opened.size<=MAX,'file changed');
    const data=fs.readFileSync(fd);
    check(data.length===opened.size,'file changed');return data;
  }finally{fs.closeSync(fd)}
}
function collect(input,limit){
  return new Promise((resolve,reject)=>{
    let size=0;const chunks=[];
    input.on('data',b=>{size+=b.length;if(size>limit){reject(Error('too large'));input.destroy()}else chunks.push(b)});
    input.once('end',()=>resolve(Buffer.concat(chunks)));
    input.once('aborted',()=>reject(Error('transfer interrupted')));
    input.once('error',reject);
  });
}
function folder(p){
  const target=path.resolve(p);
  check(fs.lstatSync(target).isDirectory()&&fs.realpathSync.native(target)===target,'use a real directory');
  check(![os.homedir(),path.parse(target).root,profile,process.cwd()].includes(target),'choose a dedicated folder');
  check(!target.startsWith(profile+path.sep)&&!profile.startsWith(target+path.sep),'pick a separate folder');
  return target;
}
function store(dir,n,data,current,restore){
  const f=path.join(dir,n);
  const history=path.join(dir,'.previous');
  if(!current){
    check(!restore,'revision required');
    fs.writeFileSync(f,data,{flag:'wx',mode:0o600});
    return {sha256:sha(data),previous:null};
  }
  check(isHash(current)&&(!restore||isHash(restore)),'revision required');
  const before=fileBytes(f);
  check(sha(before)===current,'changed');
  if(!fs.existsSync(history))fs.mkdirSync(history,{mode:0o700});
  check(fs.lstatSync(history).isDirectory()&&fs.realpathSync.native(history)===history,'backup directory');
  const old=hash=>path.join(history,sha(n)+'-'+hash);
  if(restore){data=fileBytes(old(restore));check(sha(data)===restore,'backup mismatch')}
  if(!fs.existsSync(old(current))){
    const entries=fs.readdirSync(history);
    check(entries.length<200&&entries.reduce((sum,x)=>sum+fs.lstatSync(path.join(history,x)).size,0)+before.length<=256*1024**2,'backup full');
    fs.writeFileSync(old(current),before,{flag:'wx',mode:0o600});
  }
  check(sha(fileBytes(old(current)))===current,'backup mismatch');
  const tmp=path.join(dir,'.stage-'+crypto.randomUUID());
  fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600});
  try{
    check(sha(fileBytes(f))===current,'changed');
    fs.renameSync(tmp,f);
  }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
  check(sha(fileBytes(f))===sha(data),'verify again');
  return {sha256:sha(data),previous:current};
}
function serve(id,dir,address,port,edit=false){
  const root=folder(dir);
  const server=https.createServer({...id.tls,requestCert:true,maxHeaderSize:4096},async(req,res)=>{
    function reply(status,obj){
      if(res.destroyed)return;
      const b=Buffer.isBuffer(obj)?obj:Buffer.from(JSON.stringify(obj));
      res.writeHead(status,{'content-length':b.length,'x-digest':sha(b),'cache-control':'no-store','connection':'close'});
      res.end(b);
    }
    try{
      check(req.socket.authorized&&req.socket.getPeerCertificate().fingerprint256===id.peer,'unpaired');
      check(folder(root)===root,'directory changed');
      if(req.method==='GET'&&req.url==='/.harmony-status')return reply(200,{version:1,edit:!!edit});
      if(req.method==='GET'&&req.url==='/'){
        const files=fs.readdirSync(root).filter(n=>{
          if(!allowed(n))return false;
          const st=fs.lstatSync(path.join(root,n));
          return st.isFile()&&st.nlink===1&&st.size<=MAX;
        });
        check(files.length<=2000,'too many files');return reply(200,files.sort());
      }
      const n=decodeURIComponent(req.url.slice(1));
      check(allowed(n),'filename blocked');
      if(req.method==='GET')return reply(200,fileBytes(path.join(root,n)));
      check(edit&&req.method==='PUT','read only');
      check(Number(req.headers['content-length'])<=MAX,'too large');
      const data=await collect(req,MAX);
      check(sha(data)===req.headers['x-digest']&&folder(root)===root,'transfer mismatch');
      const current=req.headers['if-match'],restore=req.headers['x-restore'];
      check(isHash(current)||(!current&&!restore&&req.headers['if-none-match']==='*'),'revision required');
      return reply(200,store(root,n,data,current,restore));
    }catch(e){
      const why=['read only','changed','backup full','filename blocked','too large'].includes(e.message)?e.message:
        e.code==='EEXIST'?'exists':'request rejected';
      reply(409,{error:why});
    }
  });
  server.maxConnections=4;server.requestTimeout=30000;server.headersTimeout=10000;server.setTimeout(35000,s=>s.destroy());
  const stop=()=>{server.close();server.closeAllConnections()};
  const lifetime=setTimeout(stop,8*3600000);let idle=setTimeout(stop,1800000);
  server.on('request',req=>{if(req.socket.authorized&&req.socket.getPeerCertificate().fingerprint256===id.peer)idle.refresh()});
  server.once('close',()=>{clearTimeout(lifetime);clearTimeout(idle)});
  server.on('error',e=>{clearTimeout(lifetime);clearTimeout(idle);console.error('Listen failed',e.code);if(require.main===module)process.exitCode=1});
  server.listen(endpoint(address,port),address,()=>console.log('Ready',edit?'read/write':'read only'));
  return server;
}
async function request(id,address,port,op,name,local,current,restore){
  check(['ls','status','get','new','save','restore'].includes(op),'operation');
  if(op!=='ls'&&op!=='status')check(allowed(name),'filename blocked');
  const write=['new','save','restore'].includes(op);
  const data=op==='new'||op==='save'?fileBytes(local):Buffer.alloc(0);
  const headers={'connection':'close'};
  if(write){
    headers['content-length']=data.length;headers['x-digest']=sha(data);
    if(op==='new')headers['if-none-match']='*';
    else{check(isHash(current),'revision required');headers['if-match']=current}
    if(op==='restore'){check(isHash(restore),'previous hash required');headers['x-restore']=restore}
  }
  const res=await new Promise((ok,fail)=>{
    const req=https.request({...id.tls,host:address,port:endpoint(address,port),servername:'exchange.invalid',
      agent:false,method:write?'PUT':'GET',path:op==='status'?'/.harmony-status':op==='ls'?'/':'/'+encodeURIComponent(name),headers,
      checkServerIdentity:(host,cert)=>require('node:tls').checkServerIdentity(host,cert)||
        (cert.fingerprint256===id.peer?undefined:Error('unpaired'))},ok);
    req.setTimeout(30000,()=>req.destroy(Error('timeout')));req.once('error',fail);req.end(data);
  });
  const bytes=await collect(res,MAX);
  check(sha(bytes)===res.headers['x-digest'],'transfer mismatch');
  if(res.statusCode!==200)throw Error(JSON.parse(bytes).error||'rejected');
  if(op==='get'){
    fs.writeFileSync(local,bytes,{flag:'wx',mode:0o600});
    return {sha256:sha(bytes)};
  }
  const value=JSON.parse(bytes);
  if(write)check(value.sha256===(restore||sha(data))&&value.previous===(current||null),'receipt mismatch');
  return value;
}
async function main(args){
  const [op,a,b,c,d,e,f]=args;
  if(op==='init'&&args.length===2)return init(a);
  if(op==='bind'&&args.length===3)return bind(a,b);
  check(({serve:[4,5],status:[3],ls:[3],new:[5],get:[5],save:[6],restore:[6]})[op]?.includes(args.length),
    'Usage: init | bind | serve | status | ls | new | get | save | restore (see README)');
  const id=identity(JSON.parse(fs.readFileSync(bundle)));
  if(op==='serve'){check(!d||d==='--edit','unknown option');serve(id,a,b,c,d==='--edit');return}
  const value=op==='restore'?await request(id,a,b,op,c,null,d,e):await request(id,a,b,op,c,d,e,f);
  console.log(JSON.stringify(value));
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error(e.code||e.message);process.exitCode=2});
module.exports={profile,fileBytes,folder,allowed,endpoint,store,identity,serve,request};
