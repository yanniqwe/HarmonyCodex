'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const vm=require('node:vm'),crypto=require('node:crypto'),{EventEmitter}=require('node:events');
const {period}=require('../exchange/session.cjs'),{stats}=require('../exchange/compute.cjs');
const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'plan-check-')));
const read=n=>fs.readFileSync(path.join(__dirname,'../runtime',n),'utf8');
const src=x=>Buffer.from(JSON.stringify(x));
try{
  for(const days of [1,7,30]){
    const start=Date.now(),plan={start,days},day=86400000;
    assert.equal(period(plan,start-1),null);
    assert.equal(period(plan,start+days*day),null);
    for(let n=0;n<=120;n++){
      const {term,until}=period({...plan,renew:true},start+n*day);
      assert.equal(term,1+Math.floor(n/days));
      assert.equal(until,start+days*term*day);
    }
  }
  const c=require('../exchange/rounds.cjs').control(dir);
  let state;
  const r=c.start({minutes:3,accept:true,roll:true,persist:s=>{state={round:s.round,calls:s.calls}}});
  for(let i=1;i<=19;i++){r.begin(true);r.idle()}
  r.close();
  assert.deepEqual(state,{round:3,calls:3});
  const restored=c.start({minutes:1,accept:true,count:state});
  restored.idle();assert.equal(c.status().calls,3);assert.equal(c.status().round,3);restored.close();
  const group={alpha:100,frames:[[2,[]],[4,[5,5,95,95]]]};
  const base={width:100,height:100,groups:[group]};
  assert.equal(stats(src(base))[0].outside,0);
  for(const values of [{width:-3},{groups:[group,group]},{cmd:'anything'},{groups:[{alpha:2,frames:[[1,[1,1,150,5]]]}]},
    {groups:[{alpha:2,frames:[[5,[]],[3,[]]]}]},{groups:[group,{alpha:200,frames:[[3,[]]]}]}]){
    assert.throws(()=>stats(src({...base,...values})));
  }
  // Check startup gate with a fake application, synthetic filesystem and stubbed process launch.
  const entry=read('resume.js').replace(/^import .*$/gm,'').replace('__HC_MODULES__',
    JSON.stringify({'session.cjs':crypto.createHash('sha256').update('ok').digest('hex')}));
  function boot(opts,body='ok'){
    let launches=0;
    const s={process:{platform:'openharmony',type:'browser',env:{}},path:path.posix,
      fs:{existsSync:()=>true,realpathSync:{native:x=>x},lstatSync:()=>({isFile:()=>true,nlink:1,size:20}),
        readdirSync:()=>['session.cjs'],readFileSync:file=>file.endsWith('plan.json')?JSON.stringify(opts):body},
      hcHash:crypto.createHash,hcStart:(exe,args)=>{launches++;return {on(){},unref(){}}},
      app:{once(){}}};
    vm.runInNewContext(entry,s);
    return launches;
  }
  const good={role:'peer',startup:true,days:1,start:Date.now()};
  assert.equal(boot(good),1);
  assert.equal(boot(good,'changed'),0);
  for(const bad of [{role:'host'},{startup:false},{start:0},{days:100}])assert.equal(boot({...good,...bad}),0);
  // No actual subprocess or system signal is sent by this terminal test.
  const signals=[],child=new EventEmitter(),writes=[];
  Object.assign(child,{pid:789,exitCode:null,signalCode:null,stdio:Array.from({length:5},()=>new EventEmitter())});
  child.stdin=child.stdio[0];child.stdout=child.stdio[1];child.stderr=child.stdio[2];
  child.stdin.write=text=>{writes.push(text);return true};
  child.stdio[3].write=(text,cb)=>{writes.push(text);cb();return true};
  const sandbox={module:{exports:{}},Buffer,process:{platform:'openharmony',env:{},kill:(id,kind)=>signals.push([id,kind])},
    require:name=>name==='node:child_process'?{spawn:()=>child}:require(name),setTimeout,clearTimeout};
  vm.runInNewContext(read('terminal.cjs'),sandbox);
  const start=sandbox.module.exports.start;
  assert.throws(()=>start({shell:'/bin/bash',args:['-c','foo']}));
  const term=start({cwd:dir,shell:'/bin/bash'});
  let data='',exit=-1;
  term.onData(s=>{data+=s});term.onExit(v=>{exit=v.exitCode});
  const text=Buffer.from('跨屏');
  child.stdout.emit('data',text.subarray(0,2));child.stdout.emit('data',text.subarray(2));
  assert.equal(data,'跨屏');
  term.write('\x03');term.resize(112,35);
  assert.deepEqual(signals,[[-789,'SIGINT'],[-789,'SIGWINCH']]);assert.equal(writes[0],'112 35\n');
  assert.throws(()=>term.resize(0,1));
  child.stdio[4].emit('data',Buffer.from('127\n'));child.emit('close',null,'SIGKILL');
  assert.equal(exit,127);assert(!term.write('x'));
  console.log('PASS renewal over 120 simulated days, persisted caps, input bounds, pinned startup and terminal events');
}finally{fs.rmSync(dir,{recursive:true,force:true})}
