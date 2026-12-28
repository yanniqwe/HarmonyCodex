'use strict';
// Explicit one-shot text transfer. No clipboard polling, storage or remote commands.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const http=require('node:http'),https=require('node:https'),tls=require('node:tls');
const {once}=require('node:events');
const {identity,endpoint,profile}=require('./link.cjs');
const random=()=>crypto.randomBytes(32).toString('hex');
function check(ok){if(!ok)throw Error('text transfer unavailable')}
function text(buf){
  check(Buffer.isBuffer(buf)&&buf.length>0&&buf.length<=32768&&!buf.includes(0));
  new TextDecoder('utf8',{fatal:true}).decode(buf);
  return buf;
}
async function bytes(stream){
  let length=0;const data=[];
  for await(const buf of stream){length+=buf.length;check(length<=32768);data.push(buf)}
  return text(Buffer.concat(data));
}
function slots(ttl=60000){
  const inbox=new Map();
  function clear(key){
    const item=inbox.get(key);
    if(item){clearTimeout(item.timer);item.buf.fill(0);inbox.delete(key)}
  }
  return {
    put(key,buf){
      text(buf);check(!inbox.has(key));
      const timer=setTimeout(()=>clear(key),ttl);timer.unref();
      inbox.set(key,{buf:Buffer.from(buf),timer});
    },
    take(key){check(inbox.has(key));const data=Buffer.from(inbox.get(key).buf);clear(key);return data},
    close(){for(const key of inbox.keys())clear(key)}
  };
}
function page(nonce){
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>跨屏文字</title><style nonce="${nonce}">
body{margin:8vh auto;padding:0 6vw;max-width:40rem;font:17px/1.6 system-ui;color:#18313d;background:#f6f9fa}
textarea{box-sizing:border-box;width:100%;padding:1rem;border:1px solid #8db0b3;border-radius:9px;font:inherit}
button{margin:1rem .5rem 0 0;padding:.65rem 1rem;border:none;border-radius:8px;background:#006f68;color:white;font:inherit}
</style><main><h1>跨屏文字</h1><p>粘贴后点「发往电脑」，再在外接键盘按 Ctrl + Alt + C。反方向先按 Ctrl + Alt + V，再点「取电脑文字」。每条限 32 KiB，60 秒内取一次。</p>
<textarea autocomplete="off" spellcheck="false" rows="6" placeholder="仅输入要传输的纯文本"></textarea>
<div><button id="send">发往电脑</button><button id="get">取电脑文字</button><button id="copy">复制</button><button id="clear">清空</button></div>
<p role="status" id="msg"></p></main>
<script nonce="${nonce}">
const token=location.hash.slice(1),box=document.querySelector('textarea'),msg=document.querySelector('#msg');
history.replaceState(null,'','/');
let timer;
function clearText(){box.value='';clearTimeout(timer)}
function expire(){clearTimeout(timer);timer=setTimeout(clearText,60000)}
box.oninput=expire;
window.addEventListener('pagehide',clearText);
document.querySelector('#clear').onclick=clearText;
document.querySelector('#copy').onclick=async()=>{
 box.select();
 try{await navigator.clipboard.writeText(box.value);msg.textContent='已复制到本机'}
 catch{msg.textContent='请长按选中文字并复制'}
};
async function run(send){
 if(!send&&box.value){msg.textContent='请先处理或清空当前文字';return}
 box.readOnly=true;
 try{
  const r=await fetch(send?'/push':'/pull',{method:'POST',headers:{'X-Local-Key':token},body:send?box.value:''});
  if(!r.ok)throw Error();
  if(send){clearText();msg.textContent='已暂存，等待电脑取走'}
  else{box.value=await r.text();box.select();expire();msg.textContent='已取回，请点复制'}
 }catch{msg.textContent='暂不可用。检查有效期、文字长度及上一条是否已取走。刷新页面后需重新打开原链接。'}
 finally{box.readOnly=false}
}
document.querySelector('#send').onclick=()=>run(true);
document.querySelector('#get').onclick=()=>run(false);
</script></html>`;
}
async function start(id,ip,port){
  const pin=random(),q=slots();
  let origin;
  const handle=local=>async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    try{
      if(local){
        check('http://'+req.headers.host===origin);
        if(req.method==='GET'&&req.url==='/'){
          const nonce=random();
          res.setHeader('Content-Type','text/html; charset=utf-8');
          res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
          return res.end(page(nonce));
        }
        check(req.headers.origin===origin&&req.headers['x-local-key']===pin);
      }else check(req.socket.authorized&&req.socket.getPeerCertificate().fingerprint256===id.peer);
      check(req.method==='POST');
      res.setHeader('Content-Type','text/plain; charset=utf-8');
      if(req.url==='/push'){q.put(local?'toPC':'toPad',await bytes(req));return res.end('ok')}
      check(req.url==='/pull');res.end(q.take(local?'toPad':'toPC'));
    }catch{res.writeHead(409);res.end()}
  };
  const remote=https.createServer({...id.tls,requestCert:true},handle(false));
  const local=http.createServer(handle(true));
  let timer;
  function close(){
    clearTimeout(timer);q.close();
    for(const s of [local,remote]){s.close();s.closeAllConnections()}
  }
  try{
    for(const s of [local,remote]){s.maxConnections=4;s.requestTimeout=8000;s.headersTimeout=5000;s.setTimeout(9000,c=>c.destroy())}
    remote.listen(endpoint(ip,port),ip);await once(remote,'listening');
    local.listen(0,'127.0.0.1');await once(local,'listening');
    origin='http://127.0.0.1:'+local.address().port;
    timer=setTimeout(close,1800000);
    return {url:origin+'/#'+pin,close};
  }catch(e){close();throw e}
}
async function client(id,ip,port,op,data){
  check(op==='push'||op==='pull');
  if(op==='push')text(data);
  const response=await new Promise((resolve,reject)=>{
    const req=https.request({...id.tls,host:ip,port:endpoint(ip,port),servername:'exchange.invalid',
      method:'POST',agent:false,path:'/'+op,checkServerIdentity:(host,cert)=>tls.checkServerIdentity(host,cert)||
        (cert.fingerprint256===id.peer?undefined:Error('unpaired'))},resolve);
    req.once('error',reject);req.setTimeout(8000,()=>req.destroy(Error('timeout')));
    req.end(op==='push'?data:undefined);
  });
  if(response.statusCode!==200){response.resume();throw Error('unavailable')}
  const buf=await bytes(response);
  if(op==='push')check(buf.toString()==='ok');else return buf;
}
async function main([op,ip,port]){
  const id=identity(JSON.parse(fs.readFileSync(path.join(profile,'pair.json'))));
  if(op==='serve'){
    const srv=await start(id,ip,port);
    console.log('仅在本机打开，链接请勿分享，30 分钟后退出。\n'+srv.url);
    process.once('SIGINT',srv.close);return;
  }
  const data=await client(id,ip,port,op,op==='push'?await bytes(process.stdin):null);
  if(data)process.stdout.write(data);
}
module.exports={start,client,slots};
if(require.main===module)main(process.argv.slice(2)).catch(()=>{console.error('未传输，请核对配对、服务状态和文字有效期。');process.exitCode=1});
