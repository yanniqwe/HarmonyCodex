"""Opt-in motion-only client for an existing HDC loopback mapping on a trusted device."""
import ipaddress
import json
import os
from pathlib import Path
import queue
import re
import socket
import subprocess
import sys
import threading
import time

def require(value, reason):
    if not value:
        raise RuntimeError(reason)

def valid_target(peer):
    if ':' not in peer:
        return bool(re.fullmatch(r'[A-Za-z0-9_-]{1,128}', peer))
    try:
        host, port = peer.split(':')
        ip = ipaddress.IPv4Address(host)
        return any(ip in ipaddress.ip_network(block) for block in
                   ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')) and (
                       re.fullmatch('[1-9][0-9]{0,4}', port) is not None and int(port) <= 65535)
    except ValueError:
        return False

def mapping(lines, peer):
    require(valid_target(peer), 'device')
    matches = []
    for row in lines.splitlines():
        parts = row.split()
        if len(parts) < 4 or parts[0] != peer or 'localabstract:uitest_socket' not in parts or '[Forward]' not in parts:
            continue
        for token in parts[1:]:
            m = re.fullmatch(r'(?:\S*\|1\|)?tcp:([1-9][0-9]{3,4})', token)
            if m and 1024 <= int(m[1]) <= 65535:
                matches.append(int(m[1]))
    require(len(matches) == 1, 'mapping')
    return matches[0]

def mapped_port(hdc, peer):
    p = subprocess.run([str(hdc), '-t', peer, 'fport', 'ls'], cwd=hdc.parent,
                       stdin=subprocess.DEVNULL, capture_output=True, timeout=3,
                       creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    require(p.returncode == 0, 'hdc')
    return mapping(p.stdout.decode('utf8', 'replace'), peer)

def listener(hdc, port):
    import psutil
    rows = [c for c in psutil.net_connections('tcp') if c.status == 'LISTEN' and c.laddr.port == port]
    require(len(rows) == 1 and rows[0].laddr.ip == '127.0.0.1' and bool(rows[0].pid), 'loopback')
    require(Path(psutil.Process(rows[0].pid).exe()).samefile(hdc), 'owner')
    return rows[0].pid

def rpc(sock, stream, method, target=None, args=None):
    require(method in ('Driver.create', 'Driver.getDisplaySize', 'Driver.mouseMoveTo'), 'operation')
    identifier = str(time.time_ns())
    packet = {
        'module': 'com.ohos.devicetest.hypiumApiHelper', 'method': 'callHypiumApi',
        'params': {'api': method, 'this': target, 'args': args or [], 'message_type': 'hypium'},
        'request_id': identifier, 'call': 'xdevice', 'client': '127.0.0.1'
    }
    sock.sendall(json.dumps(packet, separators=(',', ':')).encode() + b'\n')
    line = stream.readline(65536)
    require(line.endswith(b'\n'), 'closed')
    res = json.loads(line)
    require(str(res.get('request_id', identifier)) == identifier and
            'exception' not in res and 'result' in res, 'reply')
    return res['result']

def parse(line, width, height):
    require(re.fullmatch(r'[1-9][0-9]{0,9} [0-9]{1,5} [0-9]{1,5}', line), 'protocol')
    n, x, y = map(int, line.split())
    require(0 <= x < width and 0 <= y < height and n <= 2147483647, 'range')
    return n, x, y

def serve(sock, stream, commands, emit):
    driver = rpc(sock, stream, 'Driver.create')
    require(isinstance(driver, str) and driver.startswith('Driver#'), 'object')
    def size():
        d = rpc(sock, stream, 'Driver.getDisplaySize', driver)
        w, h = d['x'], d['y']
        require(type(w) is int and type(h) is int and 480 <= w <= 10000 and 480 <= h <= 10000, 'dimensions')
        return w, h
    w, h = size()
    emit('READY', w, h)
    checked = time.monotonic()
    while True:
        try:
            msg = commands.get(timeout=1.4)
        except queue.Empty:
            msg = ''
        if msg is None or msg == 'END':
            return
        if not msg or time.monotonic() - checked >= 1.4:
            require(size() == (w, h), 'rotation')
            checked = time.monotonic()
            emit('SIZE', w, h)
            if not msg:
                continue
        seq, x, y = parse(msg, w, h)
        rpc(sock, stream, 'Driver.mouseMoveTo', driver, [{'x': x, 'y': y}])
        emit('ACK', seq)

def main():
    hdc = Path(sys.stdin.readline(4096).strip())
    peer = sys.stdin.readline(140).strip()
    require(os.name == 'nt' and hdc.is_absolute() and hdc.name.lower() == 'hdc.exe'
            and hdc.is_file() and valid_target(peer), 'input')
    port = mapped_port(hdc, peer)
    owner = listener(hdc, port)
    with socket.create_connection(('127.0.0.1', port), timeout=2) as s:
        require(listener(hdc, port) == owner and mapped_port(hdc, peer) == port, 'changed')
        s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        s.settimeout(0.65)
        commands = queue.Queue(2)
        def read():
            try:
                while True:
                    line = sys.stdin.readline(50)
                    if not line or len(line) > 48:
                        return
                    commands.put(line.strip())
            finally:
                commands.put(None)
        threading.Thread(target=read, daemon=True).start()
        with s.makefile('rb') as stream:
            serve(s, stream, commands, lambda *args: print(*args, flush=True))

if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print('STOP', str(exc) if type(exc) is RuntimeError else type(exc).__name__, flush=True)
        sys.exit(2)
