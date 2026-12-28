import importlib.util
from pathlib import Path

s=importlib.util.spec_from_file_location('mail_window',Path(__file__).resolve().parents[1]/'exchange/inbox.py')
m=importlib.util.module_from_spec(s)
s.loader.exec_module(m)
row={'action':'note','state':'pending','side':'in','text':'new task','time':5,'id':'a'}
assert m.action(row,'')==('run',[])
assert m.action(dict(row,action='task'),'test')==('run',['--work','test','--files'])
assert m.action(dict(row,state='returning'),'')==('flush',[])
assert m.action(dict(row,side='sent',state='sending'),'')==('result',[])
assert m.action(dict(row,side='sent',state='queued'),'')==('submit',[])
for r in (dict(row,state='running'),dict(row,action='chat')):
    try:
        m.action(r,'')
    except ValueError:
        continue
    raise AssertionError
w=m.tk.Tk()
w.withdraw()
app=m.Inbox(w)
m.call=lambda args,body='':[row] if args[0]=='list' else []
app.route.set('example')
app.refresh()
def check():
    if app.busy:
        w.after(30,check)
    else:
        w.quit()
w.after(50,check)
w.after(4000,w.quit)
w.mainloop()
assert app.rows['0']['text']==row['text']
app.tree.selection_set('0')
app.preview()
assert app.view.get('1.0','end-1c')==row['text']
for timer in w.tk.call('after','info'):w.after_cancel(timer)
w.destroy()
print('PASS hidden mailbox, dispatch options and message preview')

s=importlib.util.spec_from_file_location('file_center',Path(__file__).resolve().parents[1]/'exchange/center.py')
c=importlib.util.module_from_spec(s)
s.loader.exec_module(c)
w=c.tk.Tk()
w.withdraw()
app=c.Center(w)
app.route.set('127.0.0.1:23456')
c.listing=lambda route:(True,['示例.txt'])
app.refresh()
w.after(50,check)
w.after(4000,w.quit)
w.mainloop()
assert app.files.get(0)=='示例.txt' and not app.send_btn.instate(['disabled'])
app.route.set('127.0.0.1:23457')
assert not app.files.size() and app.send_btn.instate(['disabled'])
assert not c.ordinary('../x') and not c.ordinary('HX-test.json') and c.ordinary('计划 2.txt')
for timer in w.tk.call('after','info'):w.after_cancel(timer)
w.destroy()
print('PASS hidden file center, state reset on peer change')

s=importlib.util.spec_from_file_location('control',Path(__file__).resolve().parents[1]/'exchange/control.py')
c=importlib.util.module_from_spec(s)
s.loader.exec_module(c)
w=c.tk.Tk()
w.withdraw()
app=c.Control(w)
assert not app.busy and not app.route.get() and len(app.buttons)>=14
assert '没有计划' in c.describe({'state':'disabled','receiver':{'state':'stopped'}})
calls=[]
def stub(*args,**kwargs):
    calls.append(args)
    return {'state':'sending'}
c.cli=stub
app.original.set('a'*32)
app.route.set('example')
app.recover(False)
w.after(50,check)
w.after(2500,w.quit)
w.mainloop()
assert calls==[('jobs','result','example','a'*32)]
for timer in w.tk.call('after','info'):w.after_cancel(timer)
w.destroy()
print('PASS separate hidden control panel and read-only receipt check')
