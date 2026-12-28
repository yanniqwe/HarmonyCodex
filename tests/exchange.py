"""Loopback only. All identities and files are disposable test fixtures."""
from pathlib import Path
import os
import subprocess as sp
import sys
import hashlib
import tempfile
import json
import socket
import importlib.util

ROOT = Path(__file__).resolve().parents[1]/'exchange'


def test_center(peer, route, original, root, writable):
    spec = importlib.util.spec_from_file_location('center', ROOT/'center.py')
    c = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(c)
    old = os.environ.get('HARMONY_LINK_PROFILE')
    os.environ['HARMONY_LINK_PROFILE'] = str(peer)
    try:
        assert c.listing(route) == (writable, [])
        if not writable:
            try:
                c.transfer(route,'new',original)
            except ValueError:
                return
            raise AssertionError('write on read-only link')
        folder = root/'copies'
        folder.mkdir()
        upload = root/'电脑与平板.md'
        upload.write_bytes(original.read_bytes())
        check = c.transfer(route,'new',upload)
        assert c.listing(route) == (True, [upload.name])
        download = folder/upload.name
        assert check == c.transfer(route,'get',download)
        assert upload.read_bytes() == download.read_bytes()
        for op,target in [('new',upload),('get',download),('get',folder/'HX-file-1.bin')]:
            try:
                c.transfer(route,op,target)
            except ValueError:
                continue
            raise AssertionError('unexpected overwrite or reserved name')
        print('PASS center, authenticated listing, Chinese name, transfer, re-read and refusal to overwrite')
    finally:
        if old is None:
            os.environ.pop('HARMONY_LINK_PROFILE')
        else:
            os.environ['HARMONY_LINK_PROFILE'] = old


def test():
    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        shared = root/'share'
        shared.mkdir()
        p1,p2,other = [root/name for name in ('one','two','other')]
        def command(peer, *args):
            return dict(args=['node','--jitless',str(ROOT/'link.cjs'),*map(str,args)],
                        env={**os.environ,'HARMONY_LINK_PROFILE':str(peer)},cwd=root,
                        stdout=sp.PIPE,stderr=sp.PIPE,text=True,encoding='utf8')

        def run(peer,*args,ok=True):
            proc=sp.run(**command(peer,*args),timeout=12)
            if ok != (proc.returncode==0):
                raise RuntimeError((args[0],proc.stderr,proc.stdout))
            return proc.stdout

        for i,peer in enumerate((p1,p2,other)):
            run(peer,'init',root/f'pub{i}')
        keys=root/'pair.json'
        def issue(a,b,dst):
            sp.run([sys.executable,'-I','-B',ROOT/'pair.py',root/f'pub{a}',root/f'pub{b}',dst],check=True,
                   stdout=sp.DEVNULL,timeout=10)
            return hashlib.sha256(dst.read_bytes()).hexdigest()
        value=issue(0,1,keys)
        run(p1,'bind',keys,'0'*64,ok=False)
        run(p1,'bind',keys,value)
        run(p2,'bind',keys,value)
        run(other,'bind',keys,value,ok=False)
        second=root/'unrelated.json'
        run(other,'bind',second,issue(0,2,second))
        src=root/'example.txt'; src.write_bytes('第一行\n'.encode())
        addr='127.0.0.1'
        for mode in [False,True]:
            with socket.socket() as s:
                s.bind((addr,0))
                port=str(s.getsockname()[1])
            server=sp.Popen(**command(p1,'serve',shared,addr,port,*(['--edit'] if mode else [])))
            try:
                if not server.stdout.readline().startswith('Ready'):
                    raise RuntimeError(server.stderr.read())
                def req(op,*args,ok=True):
                    raw=run(p2,op,addr,port,*args,ok=ok)
                    return json.loads(raw) if ok else None
                run(other,'ls',addr,port,ok=False)
                assert req('ls')==[]
                name='示例 file.txt'
                if not mode:
                    test_center(p2,addr+':'+port,src,root,False)
                    req('new',name,src,ok=False)
                    assert not (shared/name).exists()
                    continue
                for bad in ['../escape','secret.pem','.env','Auth.json','folder/file','CON','item.exe']:
                    req('new',bad,src,ok=False)
                first=req('new',name,src)['sha256']
                assert req('ls')==[name]
                req('new',name,src,ok=False)
                dest=root/'read.txt'
                assert req('get',name,dest)['sha256']==first and dest.read_bytes()==src.read_bytes()
                req('get',name,dest,ok=False)
                src.write_bytes(b'new')
                cur=req('save',name,src,first)['sha256']
                req('save',name,src,first,ok=False)
                req('restore',name,first,cur,ok=False)
                assert req('restore',name,cur,first)['sha256']==first
                assert (shared/name).read_bytes()==dest.read_bytes()
                def mail(peer,*args,ok=True):
                    options=command(peer,*args)
                    options["args"][2]=str(ROOT/'mail.cjs')
                    proc=sp.run(**options, timeout=12)
                    if ok!=(proc.returncode==0):
                        raise RuntimeError((args[0],proc.stderr))
                    return json.loads(proc.stdout) if ok else None
                post=mail(p2,'post',addr,port,src)
                assert post['stored']
                letter=mail(p1,'inbox',shared)
                assert letter['text']=='new' and not letter['receipt']
                code=letter['id']
                assert not mail(p2,'check',addr,port,code)['receipt']
                assert mail(p1,'ack',shared,code)['kind']=='received'
                mail(p1,'ack',shared,code,ok=False)
                assert mail(p2,'check',addr,port,code)['receipt']
                assert mail(p1,'inbox',shared)['receipt']
                print('PASS mailbox, missing receipt, receipt, duplicate refusal')
                (shared/name).unlink()
                test_center(p2,addr+':'+port,src,root,True)
                os.link(src,shared/'duplicate.txt')
                assert 'duplicate.txt' not in req('ls')
                req('get','duplicate.txt',root/'duplicate.txt',ok=False)
                req('save','duplicate.txt',dest,cur,ok=False)
            finally:
                server.terminate()
                server.wait(timeout=6)
                server.stdout.close()
                server.stderr.close()
        print('PASS mutual TLS, isolation, read-only, Unicode, create/get/save/restore, stale version, hard link')


if __name__=='__main__':
    test()
