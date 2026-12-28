"""Standalone local control panel. Never changes the application's UI or the system network."""
import json
from datetime import datetime
from pathlib import Path
from queue import Queue, Empty
import os
import subprocess as sp
import sys
from threading import Thread
import tkinter as tk
from tkinter import filedialog as fd, messagebox as mb, ttk

HERE = Path(__file__).resolve().parent
HIDDEN = getattr(sp, 'CREATE_NO_WINDOW', 0)


def cli(script, *args, body=''):
    run = sp.run(['node', HERE/(script+'.cjs'), *args], input=body.encode(), capture_output=True,
                 timeout=150, creationflags=HIDDEN)
    if run.returncode:
        raise ValueError(run.stderr.decode('utf8', 'replace').strip()[:240] or '未确认，请刷新状态。')
    return json.loads(run.stdout)


def describe(doc):
    state = {'configured':'计划有效', 'disabled':'没有计划', 'expired':'计划到期'}[doc['state']]
    receiver = doc['receiver']
    mode = {'starting':'启动中','notes':'只签收普通信件','ready':'已就绪','working':'正在处理',
            'offline':'通道上次检查失败','stopped':'未运行','stale':'上次意外退出',
            'limit':'本轮满额','expired':'已到期'}.get(receiver['state'],receiver['state'])
    summary = f'{state}   ·   本机接收  {mode}'
    if doc['state']=='configured':
        until = datetime.fromtimestamp(doc['until']/1000).strftime('%m-%d %H:%M')
        summary += f"   ·   第 {doc['term']} 期至 {until}"
    if 'round' in receiver:
        summary += f"   ·   第 {receiver['round']} 轮 {receiver['calls']}/8"
    if 'types' in doc:
        names = ['数值' if v=='frames' else '视频预览' for v in doc['types']]
        names += [title for key,title in [('models','模型接单'),('share','回传文件'),('roll','自动换轮'),
                  ('renew','自动续期'),('startup','允许启动恢复')] if doc[key]]
        summary += '\n附加授权  '+('、'.join(names) or '无')
    if doc.get('frames'):
        q=doc['frames']
        when=datetime.fromtimestamp(q['until']).strftime('%m-%d %H:%M')
        summary+=f"   ·   数值 {q['used']}/{q['limit']} 至 {when}"
    return summary


class Control:
    def __init__(self, w):
        self.w=w
        w.title('双端协作 · 独立工具')
        w.geometry('800x610')
        w.minsize(690,550)
        self.events=Queue()
        self.busy=False
        self.buttons=[]
        self.route=tk.StringVar()
        self.typ=tk.StringVar(value='frames')
        self.key=tk.StringVar()
        self.source=tk.StringVar()
        self.note=tk.StringVar(value='先按说明在两端配对并建立本机计划。打开窗口不会启动共享或派单。')
        self.status=tk.StringVar(value='尚未检查本机状态')
        outer=ttk.Frame(w,padding=18)
        outer.pack(fill='both',expand=True)
        top=ttk.Frame(outer)
        top.pack(fill='x')
        ttk.Label(top,text='双端协作',font=('TkDefaultFont',16,'bold')).pack(side='left')
        for label,file in [('跨屏信箱','inbox.py'),('文件互传','center.py')]:
            self.button(top,label,lambda f=file:self.open(f),'right')
        ttk.Label(outer,textvariable=self.status,wraplength=646).pack(anchor='w',pady=(12,8))
        line=ttk.Frame(outer)
        line.pack(fill='x')
        self.button(line,'检查本机',self.check)
        self.button(line,'恢复已有计划',self.start)
        self.button(line,'停用本机计划',self.stop)
        area=ttk.Frame(outer)
        area.pack(fill='x',pady=14)
        ttk.Label(area,text='交换目录或对端私网 IPv4:端口').pack(side='left')
        ttk.Entry(area,textvariable=self.route).pack(fill='x',expand=True,side='left',padx=8)
        self.button(area,'核对通道',self.inspect)
        tabs=ttk.Notebook(outer)
        tabs.pack(fill='both',expand=True)
        page=ttk.Frame(tabs,padding=10)
        tabs.add(page,text='  双机进度  ')
        tools=ttk.Frame(page)
        tools.pack(fill='x')
        self.button(tools,'读取对端进度',self.read)
        ttk.Label(tools,text='只显示最近十条有效签名文本').pack(side='left',padx=8)
        self.view=tk.Text(page,wrap='word',height=6,state='disabled')
        self.view.pack(fill='both',expand=True,pady=6)
        self.draft=tk.Text(page,wrap='word',height=3)
        self.draft.pack(fill='x')
        self.button(page,'发送这段进度',self.post)
        calc=ttk.Frame(tabs,padding=12)
        tabs.add(calc,text='  固定计算  ')
        row=ttk.Frame(calc)
        row.pack(fill='x')
        ttk.Radiobutton(row,text='坐标统计',variable=self.typ,value='frames').pack(side='left')
        ttk.Radiobutton(row,text='无声视频预览',variable=self.typ,value='video').pack(side='left',padx=8)
        self.button(row,'查看收到的计算单',self.incoming,'right')
        for label,var in [('本机原件',self.source),('任务编号',self.key)]:
            line=ttk.Frame(calc)
            line.pack(fill='x',pady=6)
            ttk.Label(line,text=label).pack(side='left')
            ttk.Entry(line,textvariable=var).pack(fill='x',side='left',expand=True,padx=8)
            if var is self.source:self.button(line,'选择文件',self.pick)
        line=ttk.Frame(calc)
        line.pack(fill='x')
        self.button(line,'提交计算',self.submit)
        self.button(line,'核验并取回',self.collect)
        self.button(line,'接收并计算指定单',self.execute,'right')
        self.results=tk.Text(calc,wrap='word',height=6,state='disabled')
        self.results.pack(fill='both',expand=True,pady=10)
        auto=ttk.Frame(tabs,padding=12)
        tabs.add(auto,text='  自动分配  ')
        ttk.Label(auto,text='仅处理选中的坐标 JSON。小单和传输成本较高的任务留在本机。',wraplength=600).pack(anchor='w')
        row=ttk.Frame(auto)
        row.pack(fill='x',pady=6)
        self.boxes=tk.StringVar()
        ttk.Entry(row,textvariable=self.boxes).pack(side='left',fill='x',expand=True,padx=(0,8))
        self.button(row,'选坐标文件',self.coordinates)
        row=ttk.Frame(auto)
        row.pack(fill='x')
        for label,mode in [('自动分配','auto'),('指定对端复算','paired'),('查看原单','list'),('暂停外发','pause'),('允许外发','enable')]:
            self.button(row,label,lambda mode=mode:self.scheduling(mode))
        row=ttk.Frame(auto)
        row.pack(fill='x',pady=6)
        ttk.Entry(row,textvariable=self.key).pack(side='left',fill='x',expand=True,padx=(0,8))
        self.button(row,'按编号只查回执',lambda:self.scheduling('result'))
        self.report=tk.Text(auto,wrap='word',height=5,state='disabled')
        self.report.pack(fill='both',expand=True)
        reclaim=ttk.Frame(tabs,padding=14)
        tabs.add(reclaim,text='  恢复原单  ')
        ttk.Label(reclaim,text='只处理投递结果未确认的信箱任务。先按原编号核对签名回执。',wraplength=550).pack(anchor='w')
        self.original=tk.StringVar()
        ttk.Entry(reclaim,textvariable=self.original).pack(fill='x',pady=12)
        self.button(reclaim,'只查回执',lambda:self.recover(False))
        self.button(reclaim,'恢复这一单',lambda:self.recover(True))
        ttk.Label(outer,textvariable=self.note,wraplength=650).pack(anchor='w',pady=(10,0))
        w.protocol('WM_DELETE_WINDOW',self.close)
        w.after(90,self.poll)

    def button(self,parent,text,fn,side='left'):
        b=ttk.Button(parent,text=text,command=fn)
        b.pack(side=side,padx=(0,6),pady=3)
        self.buttons.append(b)

    def open(self,file):
        sp.Popen([sys.executable,'-I','-B','-X','utf8',HERE/file],creationflags=HIDDEN)

    def close(self):
        if self.busy:
            self.note.set('等待当前操作结束再关闭。')
        else:self.w.destroy()

    def act(self,fn,done):
        if self.busy:return
        self.busy=True
        self.note.set('正在处理…')
        for b in self.buttons:b.state(['disabled'])
        def task():
            try:self.events.put((done,fn(),None))
            except Exception as e:self.events.put((done,None,str(e)))
        Thread(target=task,daemon=True).start()

    def poll(self):
        try:done,v,error=self.events.get_nowait()
        except Empty:pass
        else:
            self.busy=False
            for b in self.buttons:b.state(['!disabled'])
            self.note.set(error or '本次检查已完成。关闭窗口会保留正在运行的计划。')
            if not error:done(v)
        self.w.after(90,self.poll)

    def show(self,widget,text):
        widget.configure(state='normal')
        widget.delete('1.0','end')
        widget.insert('end',text)
        widget.configure(state='disabled')

    def check(self):
        self.act(lambda:cli('session','status'),lambda v:self.status.set(describe(v)))

    def inspect(self):
        r=self.route.get().strip()
        self.act(lambda:cli('jobs','inspect',r),lambda v:self.note.set({
            'local-directory':'本地目录可读，未验证对端在线。','paired-read':'已认证，对端只读。',
            'paired-write':'已认证，对端允许读写。'}.get(v['transport'],'未确认文件通道。')))

    def start(self):
        if not mb.askokcancel('恢复授权','按本机已保存的权限运行，可能开放交换目录或接收模型任务。已核对本机计划？'):return
        def launch():
            p=sp.Popen(['node',HERE/'session.cjs','run'],stdin=sp.DEVNULL,stdout=sp.DEVNULL,stderr=sp.DEVNULL,creationflags=HIDDEN)
            try:p.wait(timeout=1)
            except sp.TimeoutExpired:return cli('session','status')
            raise ValueError('启动未确认，请检查是否已有接收进程、授权已到期或地址不可用。')
        self.act(launch,lambda v:self.status.set(describe(v)))

    def stop(self):
        if mb.askokcancel('撤销本机计划','正在进行的操作可能被中断。另一端的计划需在该设备单独停用。继续？'):
            self.act(lambda:cli('session','stop'),lambda _:self.note.set('已撤销本机计划。稍后重新检查接收进程。'))

    def read(self):
        r=self.route.get().strip()
        self.act(lambda:cli('progress','read',r),lambda v:self.show(self.view,'\n\n'.join(
            datetime.fromtimestamp(x['time']).strftime('%m-%d %H:%M')+'\n'+x['text'] for x in v) or '没有有效进度。'))

    def post(self):
        r=self.route.get().strip()
        text=self.draft.get('1.0','end-1c')
        if mb.askokcancel('发送进度',f'将文字写入 {r}，对端可读取。确认没有私人信息？'):
            self.act(lambda:cli('progress','post',r,'-',body=text),lambda _:self.note.set('进度已写入并回读。'))

    def pick(self):
        f=fd.askopenfilename()
        if f:self.source.set(f)

    def result(self,v):
        self.show(self.results,json.dumps(v,ensure_ascii=False,indent=2))

    def incoming(self):
        r=self.route.get().strip()
        self.act(lambda:cli('compute','list',r),self.result)

    def submit(self):
        r,op,file=self.route.get().strip(),self.typ.get(),self.source.get()
        if not mb.askokcancel('发送原件',f'原文件将以明文副本保存在 {r}。确认发送 {Path(file).name}？'):return
        def done(v):
            self.key.set(v['id'])
            self.result(v)
        self.act(lambda:cli('compute','send',r,op,file),done)

    def execute(self):
        r,op,key=self.route.get().strip(),self.typ.get(),self.key.get().strip()
        if mb.askokcancel('接收任务',f'确认由本机执行所选固定计算并向对端回传结果？\n{op}  {key}'):
            self.act(lambda:cli('compute','run',r,op,key),self.result)

    def collect(self):
        r,key,file=self.route.get().strip(),self.key.get().strip(),self.source.get()
        dest=fd.askdirectory(mustexist=True) if self.typ.get()=='video' else ''
        if not dest and self.typ.get()=='video':return
        self.act(lambda:cli('compute','collect',r,key,file,dest),self.result)

    def coordinates(self):
        f=fd.askopenfilename(filetypes=[('坐标数据','*.json')])
        if f:self.boxes.set(f)

    def scheduling(self,mode):
        route=self.route.get().strip()
        args=[mode]
        if mode in ('auto','paired'):
            data=self.boxes.get().strip()
            if not data or not route:
                self.note.set('请先选择坐标文件并填写计划对应的信箱地址。')
                return
            if not mb.askokcancel('确认计算',f'允许本次向已配对设备发送 {Path(data).name} 的坐标并保存副本？'):return
            args.extend([route,data])
        if mode=='result':args.extend([route,self.key.get().strip()])
        if mode=='enable' and not mb.askokcancel('允许外发','恢复本机调度的发送资格？不会自动发送历史任务。'):return
        def done(doc):
            if 'id' in doc:self.key.set(doc['id'])
            self.show(self.report,json.dumps(doc,ensure_ascii=False,indent=2))
        self.act(lambda:cli('schedule',*args),done)

    def recover(self,retry):
        route,key=self.route.get().strip(),self.original.get().strip()
        if retry and not mb.askokcancel('仅恢复这一单','先查原回执。未收到回执且该单仍为投递未确认时，会按原编号重试，可能使用对端额度。'):return
        args=['recover',route,key,'--confirm'] if retry else ['result',route,key]
        self.act(lambda:cli('jobs',*args),lambda v:self.note.set('原单状态  '+v['state']+'  '+str(v.get('ok',''))))


if __name__=='__main__':
    w=tk.Tk()
    Control(w)
    w.mainloop()
