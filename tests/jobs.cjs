'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const cp=require('node:child_process'),crypto=require('node:crypto'),{once}=require('node:events');
const rpc=require('../exchange/codex.cjs');
// A deliberately small stdio fixture. It never contacts any model or real Codex profile.
if(process.argv[2]==='fixture'){
  const send=m=>process.stdout.write(JSON.stringify(m)+'\n');
  const line=require('node:readline').createInterface({input:process.stdin});
  line.on('line',s=>{
    const {id,method,params:p}=JSON.parse(s);
    if(id===undefined)return;
    fs.appendFileSync('methods',method+'\n');
    const ok=result=>send({id,result});
    if(method==='thread/start'){
      if(p.developerInstructions.includes('one-off local build')){
        assert.equal(p.sandbox,'workspace-write');
        assert.equal(p.config.sandbox_workspace_write.network_access,false);
        assert.equal(p.config.web_search,'disabled');
        assert.equal(p.approvalPolicy,'on-request');
        fs.writeFileSync('build-context','isolated');
      }
      ok({thread:{id:'fixture'},cwd:p.cwd,sandbox:{type:p.sandbox==='read-only'?'readOnly':'workspaceWrite',networkAccess:false,writableRoots:[]}});return;
    }
    if(method==='turn/start'){
      const q=p.input[0].text;
      ok({turn:{id:'turn'}});
      if(q==='stop')return;
      if(q==='test')fs.writeFileSync('file.txt','42');
      const doc=JSON.stringify({summary:'computed',files:[{name:'测试.md',text:'42'}]});
      const common={turnId:'turn',threadId:'fixture'};
      send({method:'item/completed',params:{...common,threadId:'wrong',item:{type:'agentMessage',text:'discard'}}});
      send({method:'item/completed',params:{...common,item:{type:'agentMessage',text:p.outputSchema?doc:q==='test'?'42':'ok'}}});
      send({method:'turn/completed',params:{...common,turn:{id:'turn',status:'completed'}}});return;
    }
    ok({});
  });
}else{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'exchange-tests-'));
  const one=path.join(root,'one'),two=path.join(root,'two'),share=path.join(root,'shared'),work=path.join(root,'jobs');
  fs.mkdirSync(share);fs.mkdirSync(work);
  function device(location){
    process.env.HARMONY_LINK_PROFILE=location;
    for(const file of ['../exchange/jobs.cjs','../exchange/link.cjs'])delete require.cache[require.resolve(file)];
    return {j:require('../exchange/jobs.cjs'),l:require('../exchange/link.cjs')};
  }
  const a=device(one),b=device(two);
  const link=(home,...args)=>cp.execFileSync(process.execPath,[require.resolve('../exchange/link.cjs'),...args],
    {env:{...process.env,HARMONY_LINK_PROFILE:home},windowsHide:true});
  function fixture(opts){
    return rpc.execute({...opts,launch:()=>cp.spawn(process.execPath,[__filename,'fixture'],{cwd:opts.cwd,windowsHide:true,stdio:['pipe','pipe','ignore']})});
  }
  async function test(){
    const p1=path.join(root,'a.pub'),p2=path.join(root,'b.pub'),pair=path.join(root,'pair.json');
    link(one,'init',p1);link(two,'init',p2);
    cp.execFileSync(process.env.PYTHON||'python',['-I','-B',path.join(__dirname,'../exchange/pair.py'),p1,p2,pair],{windowsHide:true});
    const digest=crypto.createHash('sha256').update(fs.readFileSync(pair)).digest('hex');
    link(one,'bind',pair,digest);link(two,'bind',pair,digest);
    a.j.prepare();b.j.prepare();
    const pa=p1+'.work',pb=p2+'.work';
    const ha=a.j.init(pa).publicKey,hb=b.j.init(pb).publicKey;
    assert.throws(()=>a.j.trust(pb,ha));assert.throws(()=>a.j.trust(pa,ha));
    a.j.trust(pb,hb);b.j.trust(pa,ha);
    const ka=a.j.keys(),kb=b.j.keys();
    const offline=path.join(root,'offline');fs.mkdirSync(offline);
    const local=a.j.transport(offline);
    const staged=a.j.stage(ka,'task','dry run',true);
    assert.equal(staged.state,'queued');
    const same=a.j.stage(ka,'task','dry run',true);
    assert(same.existing&&same.id===staged.id);
    const changed=path.join(one,'dispatch','queued-'+staged.id+'.json');
    const original=JSON.parse(fs.readFileSync(changed));
    const forged=JSON.parse(Buffer.from(original.packet,'base64'));
    const body=JSON.parse(Buffer.from(forged.body,'base64'));
    body.text='changed';
    forged.body=Buffer.from(JSON.stringify(body)).toString('base64');
    const buffer=Buffer.from(JSON.stringify(forged));
    fs.writeFileSync(changed,JSON.stringify({...original,packet:buffer.toString('base64'),ref:crypto.createHash('sha256').update(buffer).digest('hex')}));
    await assert.rejects(a.j.submit(local,ka,staged.id));
    fs.writeFileSync(changed,JSON.stringify({...original,time:original.time+3}));
    await assert.rejects(a.j.submit(local,ka,staged.id));
    const savedNow=Date.now;
    fs.writeFileSync(changed,JSON.stringify(original));
    try{
      Date.now=()=>savedNow()+902000;
      await assert.rejects(a.j.submit(local,ka,staged.id),/expired/);
    }finally{Date.now=savedNow}
    console.log('PASS queued duplicates, signed draft changes and expiration');
    assert.equal(a.j.drop(staged.id).state,'discarded');
    await assert.rejects(a.j.submit(local,ka,staged.id));
    assert.deepEqual(fs.readdirSync(offline),[]);
    const queued=a.j.stage(ka,'task','offline task',true);
    assert.equal((await a.j.submit(local,ka,queued.id)).state,'stored');
    assert.throws(()=>a.j.drop(queued.id));
    await assert.rejects(a.j.submit(local,ka,queued.id));
    assert.equal((await b.j.receive(local,kb,queued.id)).text,'offline task');
    assert.equal(fs.readdirSync(offline).length,1);
    const limit='a'.repeat(65536);
    const manifest=a.j.products.describe([{name:'full.txt',text:limit}]);
    const maxdir=path.join(root,'maximum');fs.mkdirSync(maxdir);
    await a.j.products.collect({read:async()=>Buffer.from(limit)},{id:queued.id,ok:true,action:'task',state:'returned',files:manifest},maxdir);
    assert.equal(fs.statSync(path.join(maxdir,'Result-'+queued.id,'full.txt')).size,65536);
    console.log('PASS offline queue, discard, single submission and 64 KiB return');
    const sa=a.l.identity(JSON.parse(fs.readFileSync(pair)));
    const port=30000+crypto.randomInt(20000);
    const srv=a.l.serve(sa,share,'127.0.0.1',port,true);
    try{
      await once(srv,'listening');
      const clip=require('../exchange/clip.cjs');
      const sb=b.l.identity(JSON.parse(fs.readFileSync(pair)));
      const x=await clip.start(sa,'127.0.0.1',port+1);
      try{
        const url=new URL(x.url),token=url.hash.slice(1);
        // Avoid the Node fetch implementation, which may require WebAssembly.
        function localWeb(address,options={}){
          return new Promise((resolve,reject)=>{
            const r=require('node:http').request(address,{method:options.method||'GET',headers:options.headers,agent:false},res=>{
              let value='';res.setEncoding('utf8');res.on('data',s=>value+=s);
              res.once('end',()=>resolve({status:res.statusCode,text:()=>value,headers:{get:k=>res.headers[k]}}));
            });
            r.once('error',reject);r.end(options.body);
          });
        }
        const page=await localWeb(url.origin);
        assert(page.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
        const html=await page.text();
        new (require('node:vm').Script)(html.match(/<script[^>]+>([\s\S]+)<\/script>/)[1]);
        function send(action,body='',key=token,origin=url.origin){
          return localWeb(url.origin+'/'+action,{method:'POST',headers:{origin,'X-Local-Key':key},body});
        }
        const step=(op,str='',who=sb)=>clip.client(who,'127.0.0.1',port+1,op,Buffer.from(str));
        const sample='测试 U+2605 ★\\ $ \n第二行';
        await assert.rejects(step('push',sample,sa));
        await assert.rejects(step('push','x'.repeat(32769)));
        await step('push',sample);
        await assert.rejects(step('push',sample));
        assert.equal((await send('pull','','wrong')).status,409);
        assert.equal((await send('pull','',token,'http://localhost')).status,409);
        assert.equal(await (await send('pull')).text(),sample);
        assert.equal((await send('pull')).status,409);
        assert.equal((await send('push',sample)).status,200);
        assert.equal((await step('pull')).toString(),sample);
        await assert.rejects(step('pull'));
        const q=clip.slots(1);q.put('k',Buffer.from(sample));
        await new Promise(r=>setTimeout(r,15));assert.throws(()=>q.take('k'));
        assert.throws(()=>q.put('k',Buffer.from([255])));
        console.log('PASS one-use text in both directions, paired peer, expiry and local origin');
      }finally{x.close()}
      const local=a.j.transport(share),remote=b.j.transport('127.0.0.1:'+port);
      assert.equal(await remote.status(),'paired-write');
      assert.equal(await local.status(),'local-directory');
      const cancelled=await b.j.send(remote,kb,'task','skip');
      await b.j.withdraw(remote,kb,cancelled.id);await b.j.withdraw(remote,kb,cancelled.id);
      assert.equal((await a.j.list(local,ka)).find(x=>x.id===cancelled.id).state,'withdrawal');
      let called=0;
      await a.j.run(local,ka,cancelled.id,{cancelOnly:true,execute:async()=>{called++;return 'bad'}});
      assert.equal(called,0);
      assert.equal((await b.j.reply(remote,kb,cancelled.id)).ok,false);
      await assert.rejects(b.j.withdraw(remote,kb,cancelled.id));
      console.log('PASS transport inspection and authenticated pre-claim withdrawal');
      const text='[新对话] 请执行这条普通文字';
      const letter=await b.j.send(remote,kb,'note',text);
      let ran=0;
      await a.j.run(local,ka,letter.id,{execute:()=>{ran++}});
      assert.equal(ran,0);
      assert.equal((await b.j.reply(remote,kb,letter.id)).result,'received');
      await assert.rejects(a.j.run(local,ka,letter.id));
      const diag=require('../exchange/diagnostics.cjs');
      const buildRequest='【本地构建】\r\n编写测试程序并离线编译';
      const build=await b.j.send(remote,kb,'task',buildRequest);
      const buildOpts={work,execute:fixture};
      await assert.rejects(a.j.run(local,ka,build.id,buildOpts),/marked build/);
      await assert.rejects(a.j.run(local,ka,build.id,{...buildOpts,write:true}),/marked build/);
      await assert.rejects(a.j.run(local,ka,build.id,{...buildOpts,files:true,build:true}),/conflicting/);
      const emptyBuild=await b.j.send(remote,kb,'task','【本地构建】\n ');
      await assert.rejects(a.j.run(local,ka,emptyBuild.id,{...buildOpts,build:true}),/marked build/);
      const buildNote=await b.j.send(remote,kb,'note',buildRequest);
      await assert.rejects(a.j.run(local,ka,buildNote.id,{...buildOpts,build:true}));
      await a.j.run(local,ka,buildNote.id,{execute:()=>{ran++}});
      assert.equal(ran,0);
      await a.j.run(local,ka,build.id,{work,build:true,execute:o=>{
        assert.equal(o.text,'编写测试程序并离线编译');
        assert(o.build&&o.write&&!o.files);
        return fixture(o);
      }});
      const buildFolder=path.join(work,'Job-'+build.id);
      assert.equal(fs.readFileSync(path.join(buildFolder,'build-context'),'utf8'),'isolated');
      assert((await b.j.reply(remote,kb,build.id)).ok);
      await assert.rejects(a.j.run(local,ka,build.id,{...buildOpts,build:true}),/handled/);
      for(const [op,total] of [['RELU',1070542600],['ABS',2146195604]]){
        assert.equal(diag.reference(op),total);
        const row='PASS NPU '+op+' 4096 2 1000 '+total; // synthetic timing
        for(const test of [row,row+'0',row.replace('NPU','CPU'),row.replace('4096','1'),row+'\nextra']){
          const check=await b.j.send(remote,kb,'task','【原生NPU验收】\r\n'+test+'\r\n');
          await a.j.run(local,ka,check.id,{verifyNpu:true,execute:()=>{ran++}});
          const got=await b.j.reply(remote,kb,check.id);
          assert.equal(got.ok,test===row);
          assert(got.result.startsWith(got.ok?'DUO3_CHECKED':'DUO3_REJECT'));
        }
      }
      assert.equal(ran,0);
      assert.equal(diag.parse('note',buildRequest).kind,undefined);
      assert.equal(diag.parse('task','see '+buildRequest).kind,undefined);
      console.log('PASS marked builds, local opt-in, signed numeric checks and negative controls');
      const {id}=await b.j.send(remote,kb,'task','test');
      await assert.rejects(a.j.run(local,ka,id,{...buildOpts,build:true}));
      await assert.rejects(a.j.run(local,ka,id,{verifyNpu:true}));
      const req=await a.j.receive(local,ka,id);
      assert.equal(req.action,'task');
      const packet=fs.readFileSync(path.join(share,fs.readdirSync(share).find(n=>n.endsWith(id+'.json'))));
      assert.throws(()=>a.j.verify(ka,packet,'job',id,req.time+1000));
      assert.throws(()=>a.j.verify(ka,packet,'job',letter.id));
      const mixed=JSON.parse(packet);
      mixed.signature=Buffer.alloc(64).toString('base64');
      assert.throws(()=>a.j.verify(ka,Buffer.from(JSON.stringify(mixed)),'job',id));
      await assert.rejects(a.j.run(local,ka,id,{}));
      const failed={...local,create:async()=>{throw Error('offline')}};
      await assert.rejects(a.j.run(failed,ka,id,{work,write:true,execute:fixture}));
      assert.equal((await a.j.list(local,ka)).find(s=>s.id===id).state,'returning');
      await assert.rejects(a.j.run(local,ka,id,{work,execute:fixture}));
      await a.j.flush(local,ka,id);
      const answer=await b.j.reply(remote,kb,id);
      assert.equal(answer.result,'42');
      assert.equal(fs.readFileSync(path.join(work,'Job-'+id,'file.txt'),'utf8'),'42');
      assert.match(fs.readFileSync(path.join(work,'Job-'+id,'methods'),'utf8'),/thread\/unsubscribe/);
      const request=await a.j.send(local,ka,'task','file');
      await b.j.run(remote,kb,request.id,{work,files:true,execute:fixture});
      assert.match((await a.j.reply(local,ka,request.id)).result,/测试.md/);
      assert.equal(fs.readFileSync(path.join(work,'Job-'+request.id,'Documents','测试.md'),'utf8'),'42');
      const writer=require('../exchange/text-files.cjs');
      for(const name of ['../a.md','bad.ps1','CON.txt','.env','foo/bar.txt'])assert.throws(()=>writer.parse(JSON.stringify({summary:'ok',files:[{name,text:'hi'}]})));
      assert.throws(()=>writer.parse(JSON.stringify({summary:'ok',files:[{name:'A.md',text:'1'},{name:'a.md',text:'2'}]})));
      const csv=text=>writer.parse(JSON.stringify({summary:'ok',files:[{name:'验收.csv',text}]}));
      csv('数量,总计\n4,20');assert.throws(()=>csv('test, =1+2'));
      const dest=path.join(root,'downloads');fs.mkdirSync(dest);
      const previous=await a.j.reply(local,ka,request.id);
      assert(!previous.files);
      await assert.rejects(a.j.products.collect(local,previous,dest));
      for(const [sender,receiver,si,ri,sk,rk] of [[a,b,local,remote,ka,kb],[b,a,remote,local,kb,ka]]){
        const workitem=await sender.j.send(si,sk,'task','generate');
        const doc={summary:'computed',files:[{name:'表格.csv',text:'总数,份数\\n252,14'.replace('\\n','\n')},{name:'记录.md',text:'核对'}]};
        const opts={work,files:true,share:true,execute:async()=>JSON.stringify(doc)};
        const cut={...ri,create:async(n,b)=>{if(n.startsWith('HX-reply'))throw Error('offline');return ri.create(n,b)}};
        await assert.rejects(receiver.j.run(cut,rk,workitem.id,opts));
        await receiver.j.flush(ri,rk,workitem.id);
        const s=await sender.j.reply(si,sk,workitem.id);
        assert.equal(s.files.length,2);
        const sink=path.join(dest,s.id);fs.mkdirSync(sink);
        const retrieve=(io,name)=>sender.j.products.collect(io,s,sink,name);
        await assert.rejects(retrieve(si,'../表格.csv'));
        await assert.rejects(retrieve({...si,read:async()=>Buffer.from('tamper')}));
        assert.deepEqual(fs.readdirSync(sink),[]);
        const r=await retrieve(si);
        assert.equal(fs.readFileSync(path.join(r.folder,doc.files[0].name),'utf8'),doc.files[0].text);
        await retrieve(si,'记录.md');await assert.rejects(retrieve(si,'记录.md'));
        await assert.rejects(retrieve(si));
        assert.throws(()=>sender.j.products.describe([{name:'data.md',text:'password=sample'}]));
      }
      console.log('PASS opt-in signed file receipts, interruption, recovery, two-way retrieval and tamper rejection');
      const chat=await a.j.send(local,ka,'chat','should not be sent');
      assert.equal((await b.j.receive(remote,kb,chat.id)).text,'new conversation');
      await b.j.run(remote,kb,chat.id,{work,execute:fixture});
      assert.match((await a.j.reply(local,ka,chat.id)).result,/新对话/);
      const controller=new AbortController();
      const p=fixture({cwd:work,text:'stop',action:'task',signal:controller.signal,started:()=>setTimeout(()=>controller.abort(),100)});
      await assert.rejects(p,/stopped/);
      assert.match(fs.readFileSync(path.join(work,'methods'),'utf8'),/turn\/interrupt\nthread\/unsubscribe/);
      assert.throws(()=>rpc.validate({thread:{id:'only'},cwd:work,sandbox:{type:'dangerFullAccess'}},work,true));
      assert.throws(()=>rpc.validate({thread:{id:'only'},cwd:work,sandbox:{type:'workspaceWrite',networkAccess:false,writableRoots:[root]}},work,true));
      await assert.rejects(b.j.send(remote,kb,'task','password=placeholder'));
      const secret=await a.j.send(local,ka,'task','sample');
      await b.j.run(remote,kb,secret.id,{work,execute:async()=> 'password=placeholder'});
      const result=await a.j.reply(local,ka,secret.id);
      assert(!result.ok&&!result.result.includes('placeholder'));
      console.log('PASS bidirectional signed queue, mock threads, no note execution, expiry, retry without replay, stop, release, policy, redaction');
    }finally{srv.close();srv.closeAllConnections()}
  }
  test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(root,{recursive:true,force:true}));
}
