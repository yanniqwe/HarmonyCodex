"""Two temporary identities, loopback and synthetic inputs. No model or physical device."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import socket
import subprocess as sp
import sys
import tempfile
import time

ROOT=Path(__file__).resolve().parents[1]
EX=ROOT/'exchange'
with tempfile.TemporaryDirectory() as tmp:
    d=Path(tmp).resolve()
    def cmd(side,script,*args):
        return dict(args=['node','--jitless',EX/script,*args],cwd=d,
                    env={**os.environ,'HARMONY_LINK_PROFILE':str(d/side),'HOME':str(d),'USERPROFILE':str(d)},
                    creationflags=getattr(sp,'CREATE_NO_WINDOW',0))
    def run(side,script,*args,ok=True,body=None):
        proc=sp.run(**cmd(side,script,*args),input=body,capture_output=True,encoding='utf8',timeout=20)
        assert (proc.returncode==0)==ok,(script,args,proc.stderr)
        return proc.stdout.strip()
    def call(*args,**kwargs):
        return json.loads(run(*args,**kwargs))
    def sha(f):
        return hashlib.sha256((d/f).read_bytes()).hexdigest()
    def await_file(pattern):
        start=time.monotonic()
        while time.monotonic()-start<15:
            found=list((d/'share').glob(pattern))
            if found and found[0].stat().st_size:return found[0]
            time.sleep(.15)
        raise AssertionError(pattern)
    for side in 'ab':run(side,'link.cjs','init',side+'.pub')
    sp.run([sys.executable,'-I','-B',EX/'pair.py','a.pub','b.pub','pair.json'],cwd=d,check=True,stdout=sp.DEVNULL)
    for side in 'ab':
        run(side,'link.cjs','bind','pair.json',sha('pair.json'))
        call(side,'jobs.cjs','init',side+'.job')
    for side,other in [('a','b'),('b','a')]:
        call(side,'jobs.cjs','trust',other+'.job',sha(other+'.job'))
    (d/'share').mkdir()
    (d/'output').mkdir()
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port=str(sock.getsockname()[1])
    ip='127.0.0.1'
    route=ip+':'+port
    plan='session.cjs'
    run('a',plan,'plan','host','share','0.0.0.0',port,'30',ok=False)
    run('a',plan,'plan','host','share',ip,port,'30','--roll',ok=False)
    a=call('a',plan,'plan','host','share',ip,port,'30','--renew','--frames')
    assert a['renew'] and not a['models'] and a['types']==['frames']
    run('a',plan,'resume',ok=False)
    call('b',plan,'plan','peer',ip,port,'1','--startup','--frames','--video')
    call('b',plan,'boot')
    assert (d/'b/boot/session.cjs').read_bytes()==(EX/'session.cjs').read_bytes().replace(b'\r\n',b'\n')
    proc=[]
    def start(side,mode):
        p=sp.Popen(**cmd(side,plan,mode),stdout=sp.PIPE,stderr=sp.PIPE)
        proc.append(p)
        return p
    def stop(side,p):
        call(side,plan,'stop')
        out,err=p.communicate(timeout=14)
        assert p.returncode==0,(out,err)
        assert call(side,plan,'status')['state']=='disabled'
    try:
        peer=start('b','resume')
        time.sleep(.6)
        host=start('a','run')
        time.sleep(.65)
        run('a',plan,'run',ok=False)
        assert call('b','link.cjs','status',ip,port)['edit']
        progress='progress.cjs'
        for s,r,t,u in [('a','share','b',route),('b',route,'a','share')]:
            call(s,progress,'post',r,'-',body='阶段一完成')
            assert call(t,progress,'read',u)[0]['text']=='阶段一完成'
        for f in (d/'share').glob('HX-progress-*.json'):f.write_text('{}')
        assert call('a',progress,'read','share')==[]
        files=list((d/'share').iterdir())
        assert not any(f.name.startswith('HX-job-') for f in files)
        print('PASS opt-in plan, startup copy, peer-first reconnect, duplicate receiver and signed progress',flush=True)
        x={'width':800,'height':600,'groups':[{'alpha':5,'frames':[[1,[]],[3,[39,20,761,552]],[8,[40,30,760,570]]]}]}
        sample=d/'input.json'
        sample.write_text(json.dumps(x))
        routecmd='schedule.cjs'
        assert call('a',routecmd,'auto','share',sample)['state']=='local'
        call('a',routecmd,'pause')
        assert call('a',routecmd,'paired','share',sample)['state']=='waiting'
        call('a',routecmd,'enable')
        scheduled=call('a',routecmd,'paired','share',sample)
        assert scheduled['state']=='stored',scheduled
        job=scheduled['id']
        await_file('*'+job+'-result.json')
        saved=d/'a'/'dispatch'/('auto-receipt-'+job)
        for _ in range(100):
            if saved.is_file() and saved.stat().st_size:break
            time.sleep(.15)
        assert saved.is_file(),'no automatic collection'
        check=call('a',routecmd,'result','share',job)
        assert check['cached'] and check['values'][0]['maxOverPx']==10
        same=call('a',routecmd,'auto','share',sample)
        assert same['id']==job and same['cached']
        assert call('b',plan,'status')['frames']['used']==1
        original=saved.read_bytes()
        saved.write_text('{"packet":"e30="}')
        run('a',routecmd,'auto','share',sample,ok=False)
        saved.write_bytes(original)
        assert call('b',plan,'status')['frames']['used']==1
        print('PASS signed availability, quota, pause, paired assignment, return and local reuse',flush=True)
        results=[dict(alpha=5,frames=3,empty=1,outside=1,maxOverPx=10,peakFrame=3)]
        cpu='compute.cjs'
        for s,r in [('a','share'),('b',route)]:
            item=call(s,cpu,'send',r,'frames',sample)
            key=item['id']
            receipt=await_file('*'+key+'-result.json')
            proof=call(s,cpu,'collect',r,key,sample)
            assert proof['state']=='verified' and proof['values']==results
            receipt.write_bytes(b'{}')
            run(s,cpu,'collect',r,key,sample,ok=False)
        print('PASS both directions, signed frames, local recomputation and tamper refusal',flush=True)
        if shutil.which('ffmpeg'):
            raw=d/'synthetic.avi'
            ff=['ffmpeg','-v','error','-nostdin']
            sp.run([*ff,'-f','lavfi','-i','testsrc2=size=640x360:rate=24','-frames:v','12',
                    '-an','-vcodec','png','-pix_fmt','rgb24','-vtag','MPNG','-pred','sub',raw],check=True)
            def decode(file):
                b=sp.check_output([*ff,'-i',file,'-f','rawvideo','-pix_fmt','rgb24','-'])
                assert len(b)==640*360*3*12
                return hashlib.sha256(b).hexdigest()
            key=call('a',cpu,'send','share','video',raw)['id']
            await_file('*'+key+'-result.json')
            review=call('a',cpu,'collect','share',key,raw,d/'output')
            assert review['values']['decoded']==decode(raw)
            assert review['values']['rendered']==decode(review['file'])
            run('a',cpu,'collect','share',key,raw,d/'output',ok=False)
            dest=d/'pieces'
            dest.mkdir()
            available=call('b','parts.cjs','offer',route,key)
            assert available['parts']>1
            packet=await_file('*'+key+'-result.json')
            packet_time=packet.stat().st_mtime_ns
            part=await_file('*'+key+'-result-p0000.bin')
            chunk=part.read_bytes()
            part.unlink()
            run('a','parts.cjs','collect','share',key,raw,dest,ok=False)
            call('b','parts.cjs','offer',route,key)
            assert part.read_bytes()==chunk and packet_time==packet.stat().st_mtime_ns
            part.write_bytes(b'X'+chunk[1:])
            run('a','parts.cjs','collect','share',key,raw,dest,ok=False)
            assert not list(dest.iterdir())
            part.write_bytes(chunk)
            copy=call('a','parts.cjs','collect','share',key,raw,dest)
            assert Path(copy['file']).read_bytes()==Path(review['file']).read_bytes()
            print('PASS preview parts, missing part recovery, no receipt replacement, tamper rejection')
            print('PASS 12 silent MPNG frames signed transfer and FFmpeg RGB byte comparison before/after rendering',flush=True)
        stop('a',host)
        call('a',plan,'plan','host','share',ip,port,'7')
        host=start('a','run')
        note=call('a','jobs.cjs','note','share','-',body='hold')
        assert call('a','jobs.cjs','wait','share',note['id'],'14')['result']=='received'
        stop('b',peer)
        stop('a',host)
        run('b',plan,'resume',ok=False)
        print('PASS reconnect after shared service restart, note-only receipt, revocation and no restart')
    finally:
        for p in proc:
            if p.poll() is None:p.terminate();p.wait(timeout=10)
    stage=ROOT/'tools/staging.cjs'
    original=d/'sample.hap'
    original.write_bytes(b'test fixture')
    for changed in (False,True):
        item=call('a',stage,'prepare',original)
        copy=Path(item['copy'])
        assert copy.is_relative_to(d)
        key=item['id']
        if changed:copy.write_bytes(b'changed')
        assert call('a',stage,'check',key)['state']==('changed' if changed else 'verified')
        run('a',stage,'clean',key,'--confirm',ok=not changed)
        assert copy.exists()==changed and original.read_bytes()==b'test fixture'
    print('PASS staged file recovery, changed copy retained, original preserved')
