import sys, json, queue
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'pointer'))
from motion import valid_target, mapping, serve, parse, rpc

def reject(f, *args):
    try:
        f(*args)
    except RuntimeError:
        return
    raise AssertionError('unexpected acceptance')

target='TestUsb'
line=target+' tcp:43210 localabstract:uitest_socket [Forward]\n'
assert mapping(line,target)==43210
assert mapping(line.replace('tcp:', 'src|1|tcp:'),target)==43210
reject(mapping,line+line,target)
reject(mapping,line,'Other')
reject(mapping,line.replace('Forward','Reverse'),target)
assert valid_target('10.20.30.40:45001')
for other in ('host:9999','0.0.0.0:43000','127.0.0.1:41000','x;command',''):
    assert not valid_target(other)
for text in ('1 800 0','1 -1 0','1 0 480','2 0 0 -c','0 0 0','2 text'):
    reject(parse,text,800,480)

class Local:
    def __init__(self):
        self.methods=[]
    def sendall(self,b):
        p=json.loads(b)
        self.key=p['request_id']
        self.methods.append(p['params'])
    def readline(self,n):
        m=self.methods[-1]
        vals={'Driver.create':'Driver#test','Driver.getDisplaySize':{'x':800,'y':480},'Driver.mouseMoveTo':None}
        return json.dumps({'request_id':self.key,'result':vals[m['api']]}).encode()+b'\n'

fixture=Local()
cmds=queue.Queue()
cmds.put('7 610 320')
cmds.put(None)
seen=[]
serve(fixture,fixture,cmds,lambda *v:seen.append(v))
assert seen==[('READY',800,480),('ACK',7)]
assert fixture.methods[-1]['args']==[{'x':610,'y':320}]
reject(rpc,fixture,fixture,'other')
print('PASS bound forward selection, coordinates, simulated motion acknowledgements')
