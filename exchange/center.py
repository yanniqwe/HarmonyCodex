"""Standalone file transfer for a paired peer. No listeners are started here."""
import hashlib
import json
from pathlib import Path
from queue import Empty, Queue
import re
import subprocess
import sys
from threading import Thread
import tkinter as tk
from tkinter import filedialog, messagebox, ttk

HERE = Path(__file__).resolve().parent
HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)


def ordinary(name):
    return (isinstance(name, str) and 0 < len(name.encode()) <= 160
            and re.fullmatch(r'[\w-][\w. -]*', name) is not None
            and not name.endswith((' ', '.'))
            and not re.match(r'^(?:HX-|(?:Note|Ack)-[a-f0-9]{64}\.)', name, re.I))


def call(route, op, *args):
    address = re.fullmatch(r'([0-9.]+):([0-9]{4,5})', route)
    if not address or op not in ('status', 'ls', 'get', 'new'):
        raise ValueError('请填配对设备的私网 IPv4 和端口。')
    p = subprocess.run(['node', HERE/'link.cjs', op, *address.groups(), *args],
                       stdin=subprocess.DEVNULL, capture_output=True, timeout=60, creationflags=HIDDEN)
    if p.returncode:
        error = p.stderr.decode('utf8', 'replace').strip()
        raise ValueError({'EEXIST': '已有同名文件，请选一个空目录或更换文件名。',
                          'read only': '对端只允许读取。',
                          'filename blocked': '文件名或类型受限。',
                          'not an ordinary file': '请选择一个普通文件，最大 16 MiB。'
                          }.get(error, '操作未确认，请核对地址、配对和共享目录后刷新。'+error[:80]))
    return json.loads(p.stdout)


def listing(route):
    status = call(route, 'status')
    if status.get('version') != 1 or type(status.get('edit')) is not bool:
        raise ValueError('请先核对两端版本。')
    names = call(route, 'ls')
    if not isinstance(names, list) or len(names) > 2000:
        raise ValueError('共享目录无法列出，请先在对端整理。')
    return status['edit'], sorted(filter(ordinary, names), key=str.casefold)


def transfer(route, op, path):
    path = Path(path)
    if (op not in ('new', 'get') or not path.is_absolute() or not ordinary(path.name)
            or path.is_symlink() or path.resolve() != path):
        raise ValueError('请选择普通文件和真实目录，任务附件请在信箱中取回。')
    if op == 'get' and path.exists():
        raise ValueError('目标已存在，请换一个空闲目录。')
    if op == 'new' and (not path.is_file() or path.stat().st_size > 16 * 1024**2):
        raise ValueError('只能发送不超过 16 MiB 的普通文件。')
    receipt = call(route, op, path.name, path)
    with path.open('rb') as f:
        check = hashlib.file_digest(f, 'sha256').hexdigest()
    if check != receipt.get('sha256'):
        raise ValueError('本地文件与传输摘要不一致，请核对两端文件。')
    return check


class Center:
    def __init__(self, win):
        self.win = win
        win.title('跨屏协作')
        win.geometry('720x500')
        win.minsize(620, 380)
        self.route, self.status, self.note = [tk.StringVar() for _ in range(3)]
        self.status.set('尚未连接')
        self.note.set('填入已配对设备的私网 IPv4:端口。只访问对方明确开放的交换目录。')
        self.loaded = None
        self.busy = self.edit = False
        self.events = Queue()
        body = ttk.Frame(win, padding=18)
        body.pack(fill='both', expand=True)
        body.columnconfigure(1, weight=1)
        body.rowconfigure(2, weight=1)
        ttk.Label(body, text='对端文件服务').grid(row=0, column=0)
        self.entry = ttk.Entry(body, textvariable=self.route)
        self.entry.grid(row=0, column=1, sticky='ew', padx=10)
        self.refresh_btn = ttk.Button(body, text='连接并刷新', command=self.refresh)
        self.refresh_btn.grid(row=0, column=2)
        ttk.Label(body, textvariable=self.status).grid(row=1, column=0, columnspan=3, sticky='w', pady=10)
        frame = ttk.Frame(body)
        frame.grid(row=2, column=0, columnspan=3, sticky='nsew')
        self.files = tk.Listbox(frame, selectmode='browse', exportselection=False,
                                borderwidth=1, relief='solid', activestyle='none', font='TkTextFont')
        scroll = ttk.Scrollbar(frame, command=self.files.yview)
        self.files.configure(yscrollcommand=scroll.set)
        scroll.pack(side='right', fill='y')
        self.files.pack(fill='both', expand=True)
        bar = ttk.Frame(body)
        bar.grid(row=3, column=0, columnspan=3, sticky='ew', pady=12)
        self.take_btn = ttk.Button(bar, text='取回选中文件', command=self.take)
        self.take_btn.pack(side='left')
        self.send_btn = ttk.Button(bar, text='发送新文件', command=self.send)
        self.send_btn.pack(side='left', padx=8)
        ttk.Button(bar, text='打开跨屏信箱', command=self.inbox).pack(side='right')
        ttk.Label(body, textvariable=self.note, wraplength=570).grid(row=4, column=0, columnspan=3, sticky='w')
        self.route.trace_add('write', self.changed)
        self.files.bind('<<ListboxSelect>>', lambda _: self.controls())
        self.controls()
        win.protocol('WM_DELETE_WINDOW', self.close)
        win.after(80, self.poll)

    def inbox(self):
        subprocess.Popen([sys.executable, '-I', '-B', '-X', 'utf8', HERE/'inbox.py'],
                         creationflags=HIDDEN)

    def controls(self):
        active = self.loaded is not None and not self.busy
        for button, enabled in ((self.refresh_btn, not self.busy), (self.entry, not self.busy),
                                (self.send_btn, active and self.edit),
                                (self.take_btn, active and bool(self.files.curselection()))):
            button.configure(state='normal' if enabled else 'disabled')

    def changed(self, *_):
        self.loaded = None
        self.edit = False
        self.files.delete(0, 'end')
        self.status.set('尚未连接')
        self.controls()

    def run(self, fn, done):
        if self.busy:
            return
        self.busy = True
        self.controls()
        self.note.set('正在核对配对与文件…')
        def worker():
            try:
                self.events.put((done, fn(), None))
            except Exception as e:
                self.events.put((done, None, str(e)))
        Thread(target=worker, daemon=True).start()

    def poll(self):
        try:
            done, result, error = self.events.get_nowait()
        except Empty:
            pass
        else:
            self.busy = False
            if error:
                self.note.set(error)
            else:
                done(result)
            self.controls()
        self.win.after(80, self.poll)

    def refresh(self):
        route = self.route.get().strip()
        self.changed()
        def show(result):
            self.loaded = route
            self.edit, names = result
            if names:
                self.files.insert('end', *names)
            self.status.set(('可读写' if self.edit else '只读')+f'   ·   {len(names)} 个普通文件')
            self.note.set('收发均拒绝覆盖。信件、任务与回执请在信箱中处理。')
        self.run(lambda: listing(route), show)

    def take(self):
        sel = self.files.curselection()
        if not sel or self.loaded is None:
            return
        name, route = self.files.get(sel[0]), self.loaded
        dest = filedialog.askdirectory(mustexist=True, title='选择保存目录')
        if dest:
            target = Path(dest)/name
            self.run(lambda: transfer(route, 'get', target),
                     lambda digest: self.note.set(f'已取回并回读核对  {target}\nSHA-256  {digest}'))

    def send(self):
        route = self.loaded
        if route is None or not self.edit:
            return
        name = filedialog.askopenfilename(title='选择要传给对端的新文件')
        if not name or not messagebox.askokcancel('确认发送', f'把 {Path(name).name} 发送到 {route} 的共享目录？'):
            return
        self.run(lambda: transfer(route, 'new', name),
                 lambda digest: self.note.set(f'对端已写入，请刷新目录。\nSHA-256  {digest}'))

    def close(self):
        if self.busy:
            self.note.set('正在处理，请等本次操作结束后关闭。')
        else:
            self.win.destroy()


if __name__ == '__main__':
    window = tk.Tk()
    Center(window)
    window.mainloop()
