'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const control=require('../exchange/rounds.cjs').control;
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rounds-'));
const c=control(dir);
const before=Date.now;
try{
  let time=before();Date.now=()=>time;
  assert.equal(c.status().state,'stopped');
  const first=c.start({minutes:10,accept:false});first.idle();
  assert.equal(c.status().state,'notes');assert(!first.available());
  assert.throws(()=>c.start({minutes:1}));assert.throws(c.renew);
  first.close();
  const second=c.start({minutes:30,accept:true});
  const expiry=second.until;
  second.idle();
  for(let i=0;i<8;i++){
    assert(second.available());second.begin(true);
    assert.equal(c.status().state,'working');assert.throws(c.renew);
    second.idle();
  }
  assert(!second.available());assert.throws(()=>second.begin(true));
  assert.equal(c.status().state,'limit');
  second.begin(false);second.idle();
  assert.equal(c.status().calls,8);
  assert.equal(c.renew().state,'requested');assert.throws(c.renew);second.idle();
  assert.equal(c.status().round,2);assert.equal(c.status().calls,0);assert.equal(c.status().until,expiry);
  assert(second.available());second.offline();assert.equal(c.status().state,'offline');
  second.idle();assert.equal(c.status().state,'ready');
  time=expiry;assert(!second.available());assert.throws(c.renew);assert.equal(c.status().state,'expired');
  second.close();assert.equal(c.status().state,'stopped');
  console.log('PASS receiver scope, cap, explicit renewal, duplicate refusal, deadline, offline and shutdown');
}finally{Date.now=before;fs.rmSync(dir,{recursive:true,force:true})}
