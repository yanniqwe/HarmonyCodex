"""Web reachability comparison for Windows and a single paired HarmonyOS tablet.
Uses only public, fixed homepages. No credentials, downloads to disk, or persisting addresses.
"""
import argparse
import concurrent.futures as cf
import datetime
import ipaddress
import json
from pathlib import Path
import re
import socket
import ssl
import subprocess
import time

SITES = {
    'hw-account':'id1.cloud.huawei.com', 'hw-developer':'developer.huawei.com',
    'web-a':'www.baidu.com', 'web-b':'www.qq.com',
    'chatgpt':'chatgpt.com', 'international':'www.microsoft.com'
}
NO_WIN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
def hdc(exe, *args, timeout=18):
    r = subprocess.run([str(exe), *args], stdin=subprocess.DEVNULL, capture_output=True,
                       timeout=timeout, creationflags=NO_WIN)
    return (r.stdout + r.stderr).decode('utf8', 'replace')

def address_kind(ip):
    try:
        a=ipaddress.ip_address(ip)
    except ValueError:
        return 'unknown'
    if a in ipaddress.ip_network('198.18.0.0/15'):
        return 'virtual-range'
    return 'global' if a.is_global else 'other'

def host_test(row):
    name, host=row
    result={'site':name, 'stage':'DNS', 'dns_kind':'unknown'}
    start=time.monotonic()
    try:
        addr=socket.getaddrinfo(host,443,type=socket.SOCK_STREAM)
        result['dns_kind']=address_kind(addr[0][4][0])
        result['stage']='TCP'
        with socket.create_connection((host,443),timeout=8) as sock:
            result['stage']='TLS'
            with ssl.create_default_context().wrap_socket(sock,server_hostname=host) as tls:
                result['stage']='HTTP'
                tls.sendall(('GET / HTTP/1.1\r\nHost: '+host+'\r\nConnection: close\r\nAccept: */*\r\n\r\n').encode('ascii'))
                with tls.makefile('rb') as reader:
                    first=reader.readline(512)
                match=re.match(rb'HTTP/\S+ (\d{3})\b',first)
                if match:
                    result.update(stage='response',http=int(match.group(1)))
                else:
                    result['error']='no-status'
    except ssl.SSLCertVerificationError:
        result['error']='certificate'
    except (OSError,ValueError) as exc:
        result['error']=type(exc).__name__
    result['ms']=int((time.monotonic()-start)*1000)
    return result

def only_device(exe, transport="USB"):
    data=hdc(exe,'list','targets','-v')
    devices=[p[0] for p in (s.split() for s in data.splitlines()) if len(p)>2 and p[1]==transport and p[2].lower()=='connected']
    if len(devices)!=1:
        raise ValueError('需要对应类型的一台已授权调试设备，未操作其他目标。')
    return devices[0]

def tablet_test(exe,transport="USB",expected=None):
    dev=only_device(exe,transport)
    if expected is not None and dev!=expected:
        raise ValueError('连接目标已改变，停止检测平板。')
    command="""for h in """+' '.join(SITES.values())+r"""; do (
      d=$(timeout 2 ping -c 1 -W 1 "$h" 2>&1 | head -1 | grep -Eo '\([0-9.]+\)' | head -1)
      case "$d" in "(198.18."*|"(198.19."*) d=virtual-range;; "") d=unknown;; *) d=resolved;; esac
      o=$(timeout 11 wget -O /dev/null "https://$h/" 2>&1)
      r=$?
      k=$(echo "$o" | grep -Eoi 'response [0-9]{3}|SSL|TLS|eof|certificate|connection refused|bad address|bad host|resolve|timed out|reset|not found|not permitted|unreachable' | head -3)
      echo "$h" "$d" "$r" $k
    ) & done; wait"""
    raw=hdc(exe,'-t',dev,'shell',command,timeout=22)
    out=[]
    for name,h in SITES.items():
        row=next((l for l in raw.splitlines() if l.startswith(h+' ')), '')
        p=row.split()
        item={'site':name,'stage':'unknown','dns_kind':'unknown'}
        if len(p)>=3 and p[2].isdigit():
            code=int(p[2])
            item.update(dns_kind=p[1] if p[1] in ('resolved','virtual-range') else 'unknown',exit=code)
            desc=' '.join(p[3:])
            status=re.search(r'response (\d{3})',desc,re.I)
            if code==0:
                item['stage']='download-ok'
            elif status:
                item.update(stage='response',http=int(status[1]))
            elif re.search('SSL|TLS|eof|certificate',desc,re.I):
                item['stage']='TLS'
            elif re.search('resolve|bad address|bad host',desc,re.I):
                item['stage']='DNS'
            elif code in (124,137,143) or 'timed out' in desc:
                item['stage']='timeout'
            elif re.search('refused|reset|unreachable',desc,re.I):
                item['stage']='TCP'
            elif 'not found' in desc or code==127:
                item['stage']='tool-unavailable'
        out.append(item)
    return out

def classify(item):
    if item['stage']=='download-ok':
        return '已取到网页'
    if item['stage']=='response':
        status=item['http']
        return 'HTTP '+str(status)+('，站点已响应' if status>=400 else '')
    return {'TLS':'TLS 未完成','TCP':'TCP 未连接','unknown':'未判明','DNS':'域名未解析',
            'timeout':'超时','HTTP':'未取得状态码','tool-unavailable':'工具不可用'}.get(item['stage'],'未判明')

def main():
    parser=argparse.ArgumentParser(description='只读连通性检测。加 --probe 才请求指定的六个公开站点。')
    parser.add_argument('--probe',action='store_true')
    parser.add_argument('--hdc',type=Path, help='选填。本人已授权的 HDC 可执行文件，仅限单台连接设备')
    parser.add_argument('--out',type=Path, help='可选本机 JSON，拒绝覆盖')
    parser.add_argument('--wireless',action='store_true',help='仅使用已经连接的一台无线调试设备，不开启或配对调试。')
    parser.add_argument('--repeat',type=int,choices=range(1,6),default=1,help='测量轮数，默认 1，最多 5')
    parser.add_argument('--interval',type=int,default=25,help='各轮之间等待秒数，范围 10 到 300，默认 25')
    a=parser.parse_args()
    if not 10<=a.interval<=300:parser.error('间隔需要在 10 至 300 秒之间。')
    if a.wireless and not a.hdc:parser.error('--wireless 需要 --hdc')
    if not a.probe:
        parser.print_help()
        return
    if a.hdc and not a.hdc.is_file():
        parser.error('找不到 HDC')
    if a.out and a.out.exists():
        parser.error('报告已存在，请换一个新文件名。')
    transport='TCP' if a.wireless else 'USB'
    expected=None
    if a.hdc and a.repeat>1:
        try:
            expected=only_device(a.hdc.resolve(),transport)
        except (OSError,subprocess.SubprocessError,ValueError):
            parser.error('请先确认选定连接类型有且只有一台已授权设备。')
    rounds=[]
    for n in range(a.repeat):
        if n:
            time.sleep(a.interval)
        if a.repeat>1:
            print('第', n+1, '轮，共', a.repeat, '轮',flush=True)
        doc=measure(a.hdc,transport,expected)
        rounds.append(doc)
        if 'tablet_error' in doc:
            break
    if a.repeat>1:
        doc={'rounds':rounds}
        for side in ('pc','tablet'):
            if not any(side in r for r in rounds):
                continue
            for name in SITES:
                results=[x for r in rounds for x in r.get(side,[]) if x['site']==name]
                if not results:
                    continue
                passed=sum(x['stage']=='download-ok' or 200<=x.get('http',0)<400 for x in results)
                print(side,name,'网页成功或重定向',str(passed)+'/'+str(len(results)))
    if a.out:
        with a.out.open('x',encoding='utf8') as f:
            json.dump(doc,f,indent=2)

def measure(exe,transport,expected=None):
    doc={'utc':datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')}
    with cf.ThreadPoolExecutor(8) as pool:
        worker=pool.submit(tablet_test,exe.resolve(),transport,expected) if exe else None
        doc['pc']=list(pool.map(host_test,SITES.items()))
        if worker:
            doc['transport']=transport
            try:doc['tablet']=worker.result()
            except (OSError,subprocess.SubprocessError,ValueError) as exc:doc['tablet_error']=type(exc).__name__
    for side in ('pc','tablet'):
        if side not in doc: continue
        print(side)
        for x in doc[side]:
            print(' ',x['site'],classify(x),x['dns_kind'])
    if 'tablet_error' in doc:print('平板测量未完成，请检查授权、所选方式和调试连接。',doc['tablet_error'])
    return doc

if __name__=='__main__':
    main()
