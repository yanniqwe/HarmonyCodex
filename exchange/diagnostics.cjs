'use strict';
// Only inspect authenticated task text. Notes never reach either handler.
const BUILD='【本地构建】', VERIFY='【原生NPU验收】';
function parse(action,text){
  if(action!=='task')return {};
  const normalized=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  const [head,...lines]=normalized.split('\n');
  if(head!==BUILD&&head!==VERIFY)return {};
  return {kind:head===BUILD?'build':'verify',body:lines.join('\n').trim()};
}

// All intermediates for this fixed-size synthetic test fit exactly in a JS integer.
function reference(op){
  if(!['RELU','ABS'].includes(op))throw Error('unknown operation');
  let total=0;
  for(let round=0;round<2;round++){
    for(let i=0;i<4096;i++){
      const sample=(17*i+113*round)%511-255;
      total+=(i+1)*(op==='RELU'?Math.max(sample,0):Math.abs(sample));
    }
  }
  return total;
}
function verify(line){
  const m=/^PASS (NPU|HIAI|ASCEND|DAVINCI) (RELU|ABS) 4096 2 ([1-9]\d{0,11}) ([1-9]\d{0,11})$/.exec(line.trim());
  if(!m)return {ok:false,result:'DUO3_REJECT 回执格式或测试范围不匹配。'};
  const [,device,op,us,sum]=m;
  if(reference(op)!==Number(sum))return {ok:false,result:'DUO3_REJECT 合成数据加权和不一致。'};
  return {ok:true,result:'DUO3_CHECKED '+device+' '+op+' 8192 '+us+'us 加权和一致。仅复核数值，不能据此证明实际硬件归属。'};
}
module.exports={parse,verify,reference};
