'use strict';
// Silent MPNG review format. Only the caller handles files, consent and signatures.
const z=require('node:zlib'),crypto=require('node:crypto');
const W=640,H=360,S=W*3,N=(S+1)*H,MAX=16777216;
const ensure=(q,m)=>{if(!q)throw Error(m)};
const tag=(b,p,s)=>b.subarray(p,p+s.length).equals(Buffer.from(s,'ascii'));
const png=Buffer.from('89504e470d0a1a0a','hex');
const ih=Buffer.from('00000280000001680802000000','hex');
const lut=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i>>>0});
function crc(b){let c=-1;for(let i=0;i<b.length;i++)c=(c>>>8)^lut[(c^b[i])&255];return (~c)>>>0}
function decode(p){
 ensure(p.length<1000000&&p.subarray(0,8).equals(png),'png');
 let i=8,data=[],end=false;
 while(i+12<=p.length&&!end){
  const n=p.readUInt32BE(i),key=p.toString('latin1',i+4,i+8);
  ensure(i+n+12<=p.length&&crc(p.subarray(i+4,i+n+8))===p.readUInt32BE(i+n+8),'crc');
  const b=p.subarray(i+8,i+8+n);
  if(i===8)ensure(key==='IHDR'&&b.equals(ih),'format');
  else if(key==='IDAT'){ensure(data.length<512&&n>0,'chunks');data.push(b)}
  else if(key==='IEND'){ensure(n===0,'iend');end=true}
  else ensure(key==='pHYs'&&n===9&&!data.length,'metadata');
  i+=n+12
 }
 ensure(i===p.length&&end&&data.length,'incomplete');
 const src=Buffer.concat(data),d=z.inflateSync(src,{maxOutputLength:N,info:true});
 ensure(d.buffer.length===N&&d.engine.bytesWritten===src.length,'inflate');
 const raw=d.buffer,b=Buffer.alloc(S*H);
 for(let r=0;r<H;r++){
  const offset=r*(S+1),filter=raw[offset];ensure(filter<=4,'filter');
  for(let j=0;j<S;j++){
   const i=r*S+j,a=j>=3?b[i-3]:0,u=r?b[i-S]:0,c=r&&j>=3?b[i-S-3]:0;
   let f=0;
   if(filter===1)f=a;
   if(filter===2)f=u;
   if(filter===3)f=(a+u)>>1;
   if(filter===4){const l=Math.abs(u-c),t=Math.abs(a-c),v=Math.abs(a+u-c-c);f=l<=t&&l<=v?a:t<=v?u:c}
   b[i]=raw[offset+1+j]+f
  }
 }
 return b
}
function chunk(k,b){
 const out=Buffer.alloc(12+b.length);
 out.writeUInt32BE(b.length);out.write(k,4);b.copy(out,8);
 out.writeUInt32BE(crc(out.subarray(4,-4)),out.length-4);return out
}
function encode(b){
 const x=Buffer.alloc(N);
 for(let r=0;r<H;r++){
  const o=r*(S+1);x[o]=1;
  for(let i=0;i<S;i++)x[o+i+1]=b[r*S+i]-(i>=3?b[r*S+i-3]:0)
 }
 return Buffer.concat([png,chunk('IHDR',ih),chunk('IDAT',z.deflateSync(x,{level:2})),chunk('IEND',Buffer.alloc(0))])
}
function paint(b,index,frames){
 let s=0;
 for(let j=0;j<b.length;j+=3)s+=2126*b[j]+7152*b[j+1]+722*b[j+2];
 const y=Math.round(s/(W*H*10));
 function dot(x,r,c){const i=r*S+x*3;b[i]=c>>16;b[i+1]=c>>8;b[i+2]=c}
 for(let i=32;i<608;i++){dot(i,18,0x32efe2);dot(i,341,0x32efe2)}
 for(let r=18;r<342;r++){dot(32,r,0x32efe2);dot(607,r,0x32efe2)}
 for(let r=0;r<H;r++)if(r%10<6){dot(50,r,0xffb635);dot(589,r,0xffb635)}
 for(let x=0;x<W;x++){
  const v=x<Math.round(W*y/255000)?0x32efe2:0x142330;
  for(let r=350;r<354;r++)dot(x,r,v);
  for(let r=356;r<360;r++)dot(x,r,x<Math.round(W*(index+1)/frames)?0xffb635:0x142330)
 }
 return y
}
function header(n,size,max,movie){
 const h=Buffer.alloc(224),set=(i,v)=>h.writeUInt32LE(v,i);
 for(const [i,k] of [[0,'RIFF'],[8,'AVI LIST'],[20,'hdrlavih'],[88,'LIST'],[96,'strlstrh'],[108,'vidsMPNG'],[164,'strf'],[188,'MPNG'],[212,'LIST'],[220,'movi']])h.write(k,i);
 for(const [i,v] of [[4,size-8],[16,192],[28,56],[32,41666],[36,max*24],[44,16],[48,n],[56,1],[60,max],[64,W],[68,H],[92,116],[104,56],[128,1],[132,24],[140,n],[144,max],[148,0xffffffff],[160,W+H*65536],[168,40],[172,40],[176,W],[180,H],[184,1+24*65536],[192,S*H],[216,movie]])set(i,v);
 return h
}
function processVideo(input,frames){
 ensure(Buffer.isBuffer(input)&&input.length<=MAX&&input.length>248&&Number.isSafeInteger(frames)&&frames>=1&&frames<=96,'limit');
 const u=i=>input.readUInt32LE(i),is=(i,k)=>tag(input,i,k);
 ensure(is(0,'RIFF')&&u(4)+8===input.length&&is(8,'AVI LIST')&&is(20,'hdrlavih')&&u(56)===1&&u(48)===frames&&u(64)===W&&u(68)===H,'avi');
 ensure(is(96,'strlstrh')&&is(108,'vidsMPNG')&&u(128)===1&&u(132)===24&&u(140)===frames&&is(164,'strf')&&u(176)===W&&u(180)===H&&u(184)===1572865&&is(188,'MPNG'),'stream');
 const m=input.indexOf(Buffer.from('movi'),212);
 ensure(m>=220&&m<=8192&&is(m-8,'LIST'),'movi');
 const idx=m+u(m-4);
 ensure(is(idx,'idx1')&&u(idx+4)===frames*16&&idx+8+frames*16===input.length,'idx');
 const decoded=crypto.createHash('sha256'),rendered=crypto.createHash('sha256'),luma=[],chunks=[],index=Buffer.alloc(8+16*frames);
 index.write('idx1');index.writeUInt32LE(16*frames,4);
 let p=m+4,size=4,max=0;
 for(let i=0;i<frames;i++){
  const n=u(p+4),k=8+16*i;
  ensure(p+8+n<=idx&&is(p,'00dc')&&is(idx+k,'00dc')&&u(idx+k+8)===p-m&&u(idx+k+12)===n,'packet');
  const b=decode(input.subarray(p+8,p+8+n));p+=8+n+(n&1);
  decoded.update(b);luma.push(paint(b,i,frames));rendered.update(b);
  const q=encode(b),c=Buffer.alloc(8+q.length+(q.length&1));
  c.write('00dc');c.writeUInt32LE(q.length,4);q.copy(c,8);
  index.write('00dc',k);index.writeUInt32LE(16,k+4);index.writeUInt32LE(size,k+8);index.writeUInt32LE(q.length,k+12);
  max=Math.max(q.length,max);size+=c.length;ensure(size+220+index.length<=MAX,'output-limit');chunks.push(c)
 }
 ensure(p===idx,'trailing');
 return {output:Buffer.concat([header(frames,220+size+index.length,max,size),...chunks,index]),decoded:decoded.digest('hex'),rendered:rendered.digest('hex'),luma}
}
module.exports={processVideo};
