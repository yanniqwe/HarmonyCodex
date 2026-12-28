"""Optional local mailbox. Requires Python with Tk and Node.js on PATH."""
from pathlib import Path
from datetime import datetime
import json
import subprocess
import tkinter as tk
from tkinter import ttk, messagebox, filedialog
from queue import Queue, Empty
from threading import Thread

JOBS=Path(__file__).resolve().with_name('jobs.cjs')
ACTIONS={'note':'普通信件','chat':'新对话','task':'任务'}
STATES={'expired':'暂存已过期','invalid':'暂存异常','queued':'本机待发','discarded':'已取消','withdrawal':'待确认撤回','withdraw-requested':'已申请撤回','pending':'待处理','stored':'已送达目录','returned':'已回执','running':'已领取',
        'returning':'待回传','sending':'待确认'}

def call(args,body=''):
    p=subprocess.run(['node',str(JOBS),*args],input=body.encode('utf8'),capture_output=True,
                     creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if p.returncode:
        raise ValueError(p.stderr.decode('utf8','replace').strip()[:300] or '无法连接，请检查配对与共享目录。')
    return json.loads(p.stdout)

def query(route):
    items=call(['list',route]) if route else []
    for m in items:
        m['side']='in'
    items.extend(m for m in call(['history']) if m['side']=='sent')
    return sorted(items,key=lambda m:m['time'],reverse=True)

def action(row,root):
    side,state,kind=row['side'],row['state'],row['action']
    if side=='sent':
        if state in ('expired','invalid'):raise ValueError('暂存已过期或未通过校验，不能投递。')
        if state=='queued':return 'submit',[]
        return 'result',[]
    if state=='returning':
        return 'flush',[]
    if state=='withdrawal':return 'run',[]
    if state!='pending':
        raise ValueError('该项目已领取。请核对历史记录，避免重复处理。')
    if kind=='note':
        return 'run',[]
    if not root.strip():
        raise ValueError('请先选一个独立任务目录。')
    return 'run',['--work',root,'--files']

class Inbox:
    def __init__(self,win):
        self.win=win
        win.title('跨屏信箱')
        win.geometry('820x670')
        win.minsize(700,560)
        body=ttk.Frame(win,padding=16)
        body.pack(fill='both',expand=True)
        body.columnconfigure(1,weight=1)
        body.rowconfigure(2,weight=2)
        body.rowconfigure(3,weight=1)
        body.rowconfigure(6,weight=1)
        self.route=tk.StringVar()
        self.work=tk.StringVar()
        self.note=tk.StringVar(value='填入本地共享目录或另一端的私网 IPv4:端口，然后点刷新。')
        for i,(name,v) in enumerate([('信箱地址',self.route),('任务目录',self.work)]):
            ttk.Label(body,text=name).grid(row=i,column=0,sticky='w',pady=5)
            ttk.Entry(body,textvariable=v).grid(row=i,column=1,sticky='ew',padx=10)
            ttk.Button(body,text='选择目录',command=lambda v=v:self.pick(v)).grid(row=i,column=2)
        self.tree=ttk.Treeview(body,columns=('time','side','kind','state','id'),show='headings',height=7,selectmode='browse')
        for key,label,w in zip(self.tree['columns'],('时间','方向','类别','状态','编号'),(110,54,92,100,280)):
            self.tree.heading(key,text=label)
            self.tree.column(key,width=w,minwidth=48)
        self.tree.grid(row=2,column=0,columnspan=3,sticky='nsew',pady=8)
        self.tree.bind('<<TreeviewSelect>>',self.preview)
        self.view=tk.Text(body,height=5,wrap='word',state='disabled',padx=8,pady=6)
        self.view.grid(row=3,column=0,columnspan=3,sticky='nsew')
        bar=ttk.Frame(body)
        bar.grid(row=4,column=0,columnspan=3,sticky='w',pady=8)
        self.buttons=[]
        def button(name,cmd):
            b=ttk.Button(bar,text=name,command=cmd)
            b.pack(side='left',padx=(0,8))
            self.buttons.append(b)
        button('刷新',self.refresh)
        button('处理选中项 / 查结果',self.process)
        button('取回全部文件',self.fetch)
        button('连接状态',self.receiver)
        button('续一轮',self.renew)
        self.share=tk.BooleanVar(value=False)
        ttk.Checkbutton(bar,text='本单允许回传生成文件',variable=self.share).pack(side='left')
        ttk.Label(body,text='写信或派单　普通信件只签收。任务会交给对端模型，可能产生费用。').grid(row=5,column=0,columnspan=3,sticky='w')
        self.draft=tk.Text(body,height=4,wrap='word',padx=8,pady=6)
        self.draft.grid(row=6,column=0,columnspan=3,sticky='nsew',pady=6)
        bar=ttk.Frame(body)
        bar.grid(row=7,column=0,columnspan=3,sticky='w')
        button('发普通信',lambda:self.send('note'))
        button('请对端新开对话',lambda:self.send('chat'))
        button('派发任务',lambda:self.send('task'))
        button('暂存任务',lambda:self.send('queue'))
        button('取消或申请撤回',self.withdraw)
        ttk.Label(body,textvariable=self.note,wraplength=645).grid(row=8,column=0,columnspan=3,sticky='w',pady=(10,0))
        self.rows={}
        self.loaded=None
        self.events=Queue()
        self.busy=False
        win.protocol('WM_DELETE_WINDOW',self.close)
        win.after(100,self.poll)

    def pick(self,var):
        value=filedialog.askdirectory(mustexist=True)
        if value:
            var.set(value)

    def close(self):
        if self.busy:
            self.note.set('正在处理，请等本次操作结束后关闭。')
        else:
            self.win.destroy()

    def preview(self,*_):
        sel=self.tree.selection()
        if sel:
            row=self.rows[sel[0]]
            self.show(row.get('text','选中发件后点「处理选中项 / 查结果」查看回执。'))

    def show(self,s):
        self.view.configure(state='normal')
        self.view.delete('1.0','end')
        self.view.insert('end',s)
        self.view.configure(state='disabled')

    def run(self,fn,done):
        if self.busy:
            return
        self.busy=True
        self.note.set('正在处理…')
        for b in self.buttons:
            b.configure(state='disabled')
        def worker():
            try:
                self.events.put((done,fn(),None))
            except Exception as exc:
                self.events.put((done,None,str(exc)))
        Thread(target=worker,daemon=True).start()

    def poll(self):
        try:
            done,value,error=self.events.get_nowait()
            self.busy=False
            for b in self.buttons:
                b.configure(state='normal')
            if error is None:
                done(value)
            else:
                self.note.set(error)
        except Empty:
            pass
        finally:
            self.win.after(100,self.poll)

    def refresh(self):
        route=self.route.get().strip()
        def done(items):
            self.loaded=route
            self.rows.clear()
            self.tree.delete(*self.tree.get_children())
            for i,m in enumerate(items):
                t=datetime.fromtimestamp(m['time']).strftime('%m-%d %H:%M') if m['time'] else '—'
                values=(t,'收' if m['side']=='in' else '发',ACTIONS[m['action']],STATES.get(m['state'],m['state']),m['id'])
                self.tree.insert('','end',iid=str(i),values=values)
                self.rows[str(i)]=m
            self.show('')
            self.note.set(f'共 {len(items)} 项。选中来信可预览正文。' if route else '当前只列本机发件。填写地址并刷新后可投递。')
        self.run(lambda:query(route),done)

    def withdraw(self):
        sel=self.tree.selection()
        route=self.route.get().strip()
        if not sel or route!=self.loaded:
            self.note.set('请先刷新并选中一条发出的任务。')
            return
        item=self.rows[sel[0]]
        if item['side']=='sent' and item['state'] in ('queued','expired','invalid'):
            if messagebox.askokcancel('取消暂存','删除这条尚未投递的本机任务？'):
                self.run(lambda:call(['drop',item['id']]),lambda _:self.refresh())
            return
        if item['side']!='sent' or item['action']=='note' or item['state'] not in ('stored','withdraw-requested'):
            self.note.set('只能对已投递、尚未确认结果的新对话或任务申请撤回。')
            return
        if messagebox.askokcancel('申请撤回','仅对尚未领取的任务有效，已投递的文字仍在目录中。继续申请？'):
            self.run(lambda:call(['withdraw',route,item['id']]),
                     lambda _:self.note.set('已申请撤回。请按原编号查询回执，确认是否已执行。'))

    def receiver(self):
        route=self.route.get().strip()
        def show(doc):
            v=doc['receiver']
            mode={'local-directory':'本地目录可读','paired-read':'对端只读','paired-write':'对端允许读写',
                  'unavailable':'对端未应答或版本不兼容','untested':'未测文件通道'}.get(doc['transport'],'未知')
            labels={'working':'正在处理','offline':'上次接收失败','limit':'本轮已满','notes':'只签收普通信件',
                    'ready':'允许接单','expired':'到期','stale':'上次意外退出','starting':'启动中','stopped':'未运行'}
            label=labels.get(v['state'],v['state'])
            if 'round' in v:
                until=datetime.fromtimestamp(v['until']/1000).strftime('%H:%M')
                label+=f" · 第 {v['round']} 轮 · 已接 {v['calls']}/8 · 截止 {until}"
            self.note.set(mode+' · 本机接收 '+label+' · 没有调用模型')
        self.run(lambda:call(['inspect',route]) if route else {'receiver':call(['status']),'transport':'untested'},show)

    def renew(self):
        if messagebox.askokcancel('续一轮','仅在当前轮已满时有效。继续允许接收最多 8 个模型任务，截止时间和文件授权保持原样。'):
            self.run(lambda:call(['renew']),lambda v:self.note.set('已请求续一轮，稍后查看接收状态。'))

    def fetch(self):
        sel=self.tree.selection()
        route=self.route.get().strip()
        if not sel or route!=self.loaded or self.rows[sel[0]]['side']!='sent':
            self.note.set('请先刷新并选中发出的任务。')
            return
        row=self.rows[sel[0]]
        dest=filedialog.askdirectory(mustexist=True,title='在此目录中新建结果文件夹')
        if dest:
            self.run(lambda:call(['fetch',route,row['id'],dest]),
                     lambda v:self.show('文件已校验并保存在 '+v['folder']+'\n'+'\n'.join(f['name'] for f in v['files'])))

    def process(self):
        sel=self.tree.selection()
        route=self.route.get().strip()
        if not sel or route!=self.loaded:
            self.note.set('请先刷新并选中一项。')
            return
        row=self.rows[sel[0]]
        try:
            cmd,flags=action(row,self.work.get().strip())
        except ValueError as e:
            self.note.set(str(e))
            return
        if not route:
            self.note.set('请先填入地址并刷新。')
            return
        if cmd in ('run','flush','submit'):
            msg={'submit':'按原编号投递选中的暂存任务？接收端可能自动调用模型。','flush':'仅重发结果？','run':'确认签收普通信件？'}[cmd]
            if row['state']=='withdrawal':msg='确认签收撤回请求？任务不会执行。'
            if flags:
                msg='已核对来信，允许本机新建对话并调用模型？任务可在独立目录生成文本文件。'
            if flags and row['action']=='task' and self.share.get():
                self.share.set(False)
                flags.append('--share-files')
                msg+=' 本次生成的文字文件将进入共享目录，对端可以取回。'
            if not messagebox.askokcancel('处理选中项',msg):
                return
        def done(v):
            if 'result' in v:
                names='\n'.join(f['name'] for f in v.get('files',[]))
                self.show(v['result']+('\n\n可取回文件\n'+names if names else ''))
            verdict={True:' · 成功',False:' · 未完成'}.get(v.get('ok'),'')
            self.note.set('投递结果未确认，请在独立协作工具的恢复原单页按编号处理。' if v['state']=='sending' else STATES.get(v['state'],v['state'])+verdict+' · 刷新可更新列表')
        self.run(lambda:call([cmd,route,row['id'],*flags]),done)

    def send(self,kind):
        route=self.route.get().strip()
        draft=self.draft.get('1.0','end-1c')
        if (not route and kind!='queue') or (kind!='chat' and not draft.strip()):
            self.note.set('请填写地址和正文。')
            return
        if kind not in ('note','queue') and not messagebox.askokcancel('确认发送',('新对话只发固定请求，保留草稿。' if kind=='chat' else '将正文作为任务发送。')+'接收端可能自动调用模型。'):
            return
        def sent(v):
            if kind!='chat' and self.draft.get('1.0','end-1c')==draft:
                self.draft.delete('1.0','end')
            if kind=='queue':
                self.note.set(('已存在相同的待发任务，保留原编号和期限。' if v.get('existing') else '已暂存到本机，15 分钟内可刷新并投递。编号 ')+v['id'])
                return
            self.note.set('已送达目录，刷新后可查询回执。编号 '+v['id'])
        self.run(lambda:call([kind,'-'] if kind=='queue' else [kind,route] if kind=='chat' else [kind,route,'-'],'' if kind=='chat' else draft),sent)

if __name__=='__main__':
    window=tk.Tk()
    Inbox(window)
    window.mainloop()
