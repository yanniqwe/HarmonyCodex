using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Security.Cryptography;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace CrossMouse {
interface IInputSink {void Write(string value);}
sealed class Pty:IDisposable,IInputSink{
 [StructLayout(LayoutKind.Sequential)]struct SI{
  public int cb;public IntPtr reserved,desktop,title;public uint x,y,xs,ys,xc,yc,fill,flags;public ushort show,cb2;
  public IntPtr r2,input,output,error,attrs;
 }
 [StructLayout(LayoutKind.Sequential)]struct PI{public IntPtr process,thread;public int pid,tid;}
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool CreatePipe(out IntPtr read,out IntPtr write,IntPtr sa,int len);
 [DllImport("kernel32.dll")]static extern int CreatePseudoConsole(int size,IntPtr read,IntPtr write,uint flags,out IntPtr h);
 [DllImport("kernel32.dll")]static extern void ClosePseudoConsole(IntPtr h);
 [DllImport("kernel32.dll")]static extern bool CloseHandle(IntPtr h);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool InitializeProcThreadAttributeList(IntPtr ptr,int count,int flags,ref IntPtr size);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr key,IntPtr value,IntPtr len,IntPtr prev,IntPtr size);
 [DllImport("kernel32.dll")]static extern void DeleteProcThreadAttributeList(IntPtr list);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool CreateProcess(string app,StringBuilder cmd,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string dir,ref SI si,out PI pi);
 [DllImport("kernel32.dll")]static extern uint WaitForSingleObject(IntPtr h,uint ms);
 [DllImport("kernel32.dll")]static extern bool TerminateProcess(IntPtr h,uint exit);
 IntPtr pc,child;FileStream output,input;
 public volatile bool Closed;
 public Pty(string app,string args,Action<string> line){
  IntPtr r=IntPtr.Zero,w=IntPtr.Zero,i=IntPtr.Zero,o=IntPtr.Zero,mem=IntPtr.Zero,sz=IntPtr.Zero;
  try{
   if(!CreatePipe(out r,out i,IntPtr.Zero,65536)||!CreatePipe(out o,out w,IntPtr.Zero,65536))throw new IOException("pipe");
   if(CreatePseudoConsole(200+(40<<16),r,w,0,out pc)!=0)throw new IOException("console");
   InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref sz);
   mem=Marshal.AllocHGlobal(sz);
   if(!InitializeProcThreadAttributeList(mem,1,0,ref sz)||!UpdateProcThreadAttribute(mem,0,(IntPtr)0x20016,pc,(IntPtr)IntPtr.Size,IntPtr.Zero,IntPtr.Zero))throw new IOException("attribute");
   SI si=new SI();si.cb=Marshal.SizeOf(typeof(SI));si.attrs=mem;PI pi;
   if(!CreateProcess(app,new StringBuilder("\""+app+"\" "+args),IntPtr.Zero,IntPtr.Zero,false,0x80000,IntPtr.Zero,Path.GetDirectoryName(app),ref si,out pi))throw new IOException("launch");
   child=pi.process;CloseHandle(pi.thread);
   output=new FileStream(new SafeFileHandle(o,true),FileAccess.Read,2048,false);o=IntPtr.Zero;
   input=new FileStream(new SafeFileHandle(i,true),FileAccess.Write,2048,false);i=IntPtr.Zero;
   Thread t=new Thread(delegate(){
    try{
     using(var reader=new StreamReader(output,Encoding.UTF8)){
      string s;while((s=reader.ReadLine())!=null){if(s.Length>0)line(s);}
     }
    }catch{}finally{Closed=true;}
   });t.IsBackground=true;t.Start();
  }finally{
   if(mem!=IntPtr.Zero){DeleteProcThreadAttributeList(mem);Marshal.FreeHGlobal(mem);}
   foreach(var a in new[]{r,w,i,o})if(a!=IntPtr.Zero)CloseHandle(a);
   if(child==IntPtr.Zero&&pc!=IntPtr.Zero)ClosePseudoConsole(pc);
  }
 }
 public void Write(string s){byte[] b=Encoding.ASCII.GetBytes(s+"\r");input.Write(b,0,b.Length);input.Flush();}
 public void Dispose(){
  if(!Closed)try{Write("exit");}catch{}
  try{input.Dispose();}catch{}
  if(child!=IntPtr.Zero){if(WaitForSingleObject(child,480)==258)TerminateProcess(child,0);CloseHandle(child);child=IntPtr.Zero;}
  if(pc!=IntPtr.Zero){ClosePseudoConsole(pc);pc=IntPtr.Zero;}
  Closed=true;
 }
}
// Only the newest ABSOLUTE target survives a burst. Never replay a trajectory
// over a later position. Acks include process teardown, not input latency.
// Exactly one absolute target in flight. The Cable queue retains only the latest
// unsent position. This process never receives text, key IDs or button events.
interface IMotionPipe:IDisposable{
 bool Matches(int width,int height);
 bool Submit(int seq,int x,int y);
}
sealed class Resident:IMotionPipe{
 readonly object gate=new object();
 readonly string peer,python,hdc;
 readonly Action<int,bool> done;
 readonly Action<string> trace;
 readonly ManualResetEvent stop=new ManualResetEvent(false);
 readonly Thread worker;
 Process child;
 int width,height,active;
 long seen;
 bool ended,ready;
 internal Resident(string id,string interpreter,string tool,Action<int,bool> result,Action<string> log){
  peer=id;python=interpreter;hdc=tool;done=result;trace=log;
  worker=new Thread(Work);worker.IsBackground=true;worker.Name="Paired pointer RPC";worker.Start();
 }
 public bool Matches(int w,int h){lock(gate)return !ended&&ready&&width==w&&height==h&&Clock.Ms-seen<3300;}
 public bool Submit(int seq,int x,int y){
  lock(gate){
   if(ended||!ready||active!=0||x<0||y<0||x>=width||y>=height||Clock.Ms-seen>=3300)return false;
   try{
    child.StandardInput.WriteLine(seq+" "+x+" "+y);
    active=seq;return true;
   }catch{ready=false;return false;}
  }
 }
 void Work(){
  string dir=AppDomain.CurrentDomain.BaseDirectory;
  if(!File.Exists(python)||!File.Exists(hdc)||!File.Exists(Path.Combine(dir,"motion.py")))return;
  int delay=1200;string lastError="";
  while(!stop.WaitOne(0)){
   int dropped=0;bool online=false;string reason="closed";
   try{
    ProcessStartInfo start=new ProcessStartInfo(python,"-I -u -B -X utf8 motion.py"){
     UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,
     RedirectStandardError=true,WorkingDirectory=dir};
    using(var p=Process.Start(start)){
     p.ErrorDataReceived+=delegate(object o,DataReceivedEventArgs a){};p.BeginErrorReadLine();
     try{
      lock(gate){if(ended)return;child=p;p.StandardInput.AutoFlush=true;p.StandardInput.WriteLine(hdc);p.StandardInput.WriteLine(peer);}
      string line;
      while((line=p.StandardOutput.ReadLine())!=null){
       string[] a=line.Split(' ');int n,h;
       if(a.Length==3&&(a[0]=="READY"||a[0]=="SIZE")&&int.TryParse(a[1],out n)&&int.TryParse(a[2],out h)&&n>=480&&n<=10000&&h>=480&&h<=10000){
        lock(gate){if(ended)return;width=n;height=h;seen=Clock.Ms;ready=true;}
        if(!online){online=true;lastError="";delay=1200;trace("ready");}
       }else if(a.Length==2&&a[0]=="ACK"&&int.TryParse(a[1],out n)&&n>0){
        lock(gate){if(active!=n||ended)break;active=0;seen=Clock.Ms;}
        done(n,true);
       }else{
        if(a.Length==2&&a[0]=="STOP"&&Regex.IsMatch(a[1],"^[A-Za-z]{1,24}$"))reason=a[1];
        break;
       }
      }
     }finally{
      lock(gate){ready=false;child=null;dropped=active;active=0;}
      if(dropped!=0)done(dropped,false);
      try{p.StandardInput.Close();if(!p.WaitForExit(1800))p.Kill();}catch{}
     }
    }
   }catch(Exception ex){reason=ex.GetType().Name;}
   if(stop.WaitOne(0))break;
   if(lastError!=reason){trace("fallback "+reason);lastError=reason;}
   if(stop.WaitOne(delay))break;
   delay=Math.Min(30000,delay*2);
  }
 }
 public void Dispose(){
  lock(gate){ended=true;ready=false;stop.Set();if(child!=null)try{child.StandardInput.Close();}catch{}}
 }
}

sealed class MotionPace {
 internal const int Limit=10;
 int avg=260,slow;
 internal int Interval{get{return Math.Max(26,Math.Min(85,(avg+9)/10+slow));}}
 internal void Reset(){avg=260;slow=0;}
 internal void Ack(long ms,bool reordered){
  avg=(7*avg+(int)Math.Min(1000,Math.Max(1,ms)))/8;
  slow=reordered?Math.Min(24,slow+6):Math.Max(0,slow-1);
 }
 internal static string Position(int x,int y){
  return "uinput -M -m "+x+" "+y;
 }
}
sealed partial class Cable:IMouseLink,IDisposable{
 public readonly bool Wifi;
 internal volatile bool PreferFast;
 internal volatile string Python="";
 volatile IMotionPipe rapid;
 int rapidSeq,rapidCount,rapidMax,rapidDrops;
 long rapidTime;
 internal bool FastReady{get{var a=rapid;return a!=null&&a.Matches(Width,Height);}}
 void FastDone(int seq,bool ok){
  lock(sent){
   long start;
   if(rapidSeq!=seq||!sent.TryGetValue(seq,out start))return;
   sent.Remove(seq);rapidSeq=0;
   if(ok){
    long now=Clock.Ms;int elapsed=(int)Math.Max(0,now-start);
    rapidTime+=elapsed;rapidCount++;rapidMax=Math.Max(rapidMax,elapsed);Success++;
    Interlocked.Exchange(ref pulse,now);
   }else rapidDrops++;
  }
  wake.Set();
 }
 void StopFast(){
  var p=rapid;rapid=null;if(p!=null)p.Dispose();
  lock(sent){if(rapidSeq!=0){sent.Remove(rapidSeq);rapidSeq=0;}}
 }
 void SetupFast(string id){
  if(!PreferFast||String.IsNullOrEmpty(Python)){if(rapid!=null&&!Busy)StopFast();return;}
  if(rapid==null)rapid=new Resident(id,Python,Hdc,FastDone,delegate(string s){Log((Wifi?"Hotspot":"USB")+" resident "+s);});
 }
 public Cable(bool wireless=false){Wifi=wireless;}
 string endpoint="",identity="";
 volatile int version;
 volatile bool measured,existingOnly,hello;
 internal static string ListTargets(){return File.Exists(Hdc)?Run("list targets -v"):"";}
 public void Configure(string endpoint,string pin,bool existing=false){
  lock(q){this.endpoint=endpoint;identity=pin;existingOnly=existing;Ready=false;version++;q.Clear();}
  wake.Set();
 }
 public bool Fresh{get{return Online&&!failed&&measured&&Clock.Ms-Interlocked.Read(ref pulse)<850;}}
 public bool Busy{get{lock(q)if(q.Count>0)return true;lock(sent)return sent.Count!=0||dispatching;}}
 volatile bool dispatching;
 long drainUntil,retryDrain;
 internal void ContinueMotion(){
  lock(q)if(drainUntil!=0){drainUntil=0;wake.Set();}
 }
 // Stop filling the pipe with absolute positions once HID is stable.
 // Never split a button / key sequence. Keep the latest target until
 // the last outstanding transport command has finished.
 internal bool FinishMotion(long now,out int dx,out int dy){
  dx=dy=0;
  lock(q){
   if(held!=0||requested!=0||q.Count>1||(q.Count==1&&q.First.Value.Btn)){
    drainUntil=0;return false;
   }
   lock(sent){
    if(dispatching||barrier!=0){drainUntil=0;return false;}
    if(sent.Count!=0){
     if(now>=retryDrain&&now>=drainUntil){drainUntil=now+290;retryDrain=now+1850;}
     return false;
    }
    if(q.Count!=0){dx=q.First.Value.X-prevX;dy=q.First.Value.Y-prevY;}
    drainUntil=0;return true;
   }
  }
 }
 long lastAttempt;
 internal static string Model(string answer){
  string[] parts=answer.Replace("\r","").Split(new[]{'\n'},StringSplitOptions.RemoveEmptyEntries);
  if(parts.Length!=3||!Regex.IsMatch(parts[2].Trim(),@"^/(?:system/)?bin/uinput$"))return "";
  if(parts[0].Trim().Length<1||parts[1].Trim().Length<1)return "";
  return Hotspot.Digest(parts[0].Trim()+"\n"+parts[1].Trim());
 }
 internal static bool AcceptModel(string answer,string required){
  return !String.IsNullOrEmpty(required)&&Model(answer)==required;
 }
 public static string[] Bind(string program){
  if(!File.Exists(program)||!String.Equals(Path.GetFileName(program),"hdc.exe",StringComparison.OrdinalIgnoreCase))
   throw new InvalidOperationException("请选择官方 hdc.exe。");
  var matches=Regex.Matches(Run("list targets -v",program),@"(?m)^([a-zA-Z0-9_-]+)\s+USB\s+Connected\b");
  if(matches.Count!=1)throw new InvalidOperationException("仅连接一台已授权的 USB 设备后重试。");
  string id=matches[0].Groups[1].Value;
  string tag=Model(Run("-t "+id+" shell param get const.product.model; param get const.product.name; which uinput",program));
  if(tag.Length!=64)throw new InvalidOperationException("设备未返回兼容的工具或设备信息。");
  return new[]{program,Hotspot.Digest(id),tag};
 }
 // Only one already-connected TCP target may match a user-selected address.
 internal static string SelectEndpoint(string address,string devices){
  string found="",ip;int port;
  foreach(Match match in Regex.Matches(devices,@"(?im)^[ \t]*(\S+)[ \t]+TCP\S*[ \t]+Connected\b")){
   string ep=match.Groups[1].Value;
   if(!Hotspot.Split(ep,out ip,out port)||ip!=address)continue;
   if(found!=""&&found!=ep)return "";
   found=ep;
  }
  return found;
 }
 public static string Lookup(string address){
  try{return SelectEndpoint(address,Run("list targets -v"));}catch{return "";}
 }
 static bool Connected(string endpoint){
  return Regex.IsMatch(Run("list targets -v"),"(?m)^"+Regex.Escape(endpoint)+@"\s+TCP\S*\s+Connected\b",RegexOptions.IgnoreCase);
 }
 string FindWifi(string ep,string pin,int v){
  string addr;int port;
  if(!Hotspot.Split(ep,out addr,out port)||String.IsNullOrEmpty(pin)){Status="待设置热点";return null;}
  Status="等待平板加入热点";
  string live=Hotspot.Active(addr);
  if(live.Length==0)return null;
  if(live!=pin){Status="设备已变更，未连接";return null;}
  if(v!=version||!Wanted)return null;
  if(!File.Exists(Hdc)){Status="找不到 HDC";return null;}
  Status="等待无线调试";
  if(!Connected(ep)){
   if(existingOnly||!Wanted||v!=version)return null;
   if(lastAttempt!=0&&Clock.Ms-lastAttempt<12000)return null;
   lastAttempt=Clock.Ms;
   Run("tconn "+ep);
   if(!Connected(ep)){Status="检查调试端口或授权";return null;}
  }
  if(!Wanted||v!=version)return null;
  string who=Run("-t "+ep+" shell param get const.product.model; param get const.product.name; which uinput");
  if(!AcceptModel(who,Profile.Model)){Status="设备信息不符";return null;}
  if(!Wanted||v!=version||Hotspot.Active(addr)!=pin)return null;

  return ep;
 }

 static string Hdc{get{return Profile.Hdc;}}
 static string deviceHash{get{return Profile.UsbId;}}
 public volatile bool Wanted,Ready;
 public volatile string Status="USB 待机";
 public volatile int Width=1920,Height=1080,Success;
 public Action<string> Log=delegate{};
 public bool Online{get{return Wanted&&Ready;}}
 public string Info{get{return Status;}}
 static string Run(string args,string executable=null){
  string program=executable??Hdc;
  var start=new ProcessStartInfo(program,args){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,WorkingDirectory=Path.GetDirectoryName(program)};
  using(var p=Process.Start(start)){
   if(!p.WaitForExit(4900)){try{p.Kill();}catch{}throw new TimeoutException();}
   return p.StandardOutput.ReadToEnd();
  }
 }
 internal static string FindBoundUsb(){
  if(!File.Exists(Hdc))return null;
  foreach(Match m in Regex.Matches(Run("list targets -v"),@"(?m)^([a-zA-Z0-9_-]+)\s+USB\s+Connected\b")){
   string id=m.Groups[1].Value;
   using(var h=SHA256.Create())if(BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(id))).Replace("-","")==deviceHash)return id;
  }
  return null;
 }
 struct Op{public int X,Y,M,W,Usage,Mods;public bool Btn,DragEnd;public long Since;}
 public bool Tap(int usage,int mods){
  if(!Fresh||PadInput.Code(usage)==0||mods<0||mods>255)return false;
  lock(q){
   if(q.Count>=32||failed||!Fresh)return false;
   drainUntil=0;
   q.AddLast(new Op{Usage=usage,Mods=mods,Btn=true,Since=Clock.Ms});
  }
  wake.Set();return true;
 }
 // The tablet shell only reads fixed protocol records, never typed text.
 // Numeric key IDs and direction flags are passed as arguments to uinput.
 const string SizeCmd="snapshot_display -w 0 -h 0 -f /data/local/tmp/cm_size_$$.jpeg 2>&1 | grep 'process: display'";
 const string Pump="while read -r op n args; do case $op in " +
   "B) echo E'W'BEAT# ;; D) "+SizeCmd+"; echo E'W'BEAT# ;; " +
   "M|K) (uinput $args >/dev/null 2>&1; echo E'W'M$n:$?#) & ;; X) break ;; esac; done";
 int barrier,highestAck,late,maxAck,ackCount;
 long lastMotion,lastStats;
 readonly MotionPace motion=new MotionPace();
 sealed class PeerProof{public volatile bool Invalid;public int InProgress;public long Time;}
 static void CheckPeer(PeerProof proof,string ep,string pin){
  if(Interlocked.Exchange(ref proof.InProgress,1)!=0)return;
  ThreadPool.QueueUserWorkItem(delegate{
   try{
    string server;int port;
    if(!Hotspot.Split(ep,out server,out port)||Hotspot.Active(server)!=pin)proof.Invalid=true;
    else Interlocked.Exchange(ref proof.Time,Clock.Ms);
   }catch{proof.Invalid=true;}
   finally{Interlocked.Exchange(ref proof.InProgress,0);}
  });
 }
 public int AcceptedKeys;
 readonly Dictionary<int,int> keycounts=new Dictionary<int,int>();
 readonly LinkedList<Op> q=new LinkedList<Op>();
 readonly AutoResetEvent wake=new AutoResetEvent(false);
 readonly Dictionary<int,long> sent=new Dictionary<int,long>();
 volatile bool stopping,failed;
 long pulse;
 Thread worker;
 int serial,held,requested,prevX,prevY;
 public void Start(){worker=new Thread(Loop);worker.IsBackground=true;worker.Name=Wifi?"Tablet WiFi":"Tablet USB";worker.Start();}
 public void Move(int dx,int dy,int x,int y,int mask,int wheel){
  if(!Fresh)return;
  lock(q){
   // Every mouse action already starts with an absolute move. Preserve
   // distinct drag points and never coalesce across a key or button.
   bool dragEnd=false;
   if(q.Count>0&&!q.Last.Value.Btn){
    Op tail=q.Last.Value;
    bool sameEnd=mask==0&&wheel==0&&tail.X==x&&tail.Y==y;
    dragEnd=sameEnd&&requested!=0;
    if(requested==0||(mask==requested&&wheel==0)||sameEnd)q.RemoveLast();
   }
   if(q.Count>=64){failed=true;wake.Set();return;}
   if(mask!=0||wheel!=0)drainUntil=0;
   q.AddLast(new Op{X=x,Y=y,M=mask,W=wheel,Since=Clock.Ms,DragEnd=dragEnd,Btn=mask!=requested||wheel!=0});
   requested=mask;
  }wake.Set();
 }
 public void Release(){lock(q){q.Clear();drainUntil=retryDrain=0;requested=0;}wake.Set();}
 static readonly Regex ack=new Regex(@"EWM(\d+):(\d+)#",RegexOptions.Compiled);
 static readonly Regex dims=new Regex(@"width:\s*(\d+),\s*height:\s*(\d+)",RegexOptions.Compiled);
 void Line(string line){
  if(line.Contains("EWHELLO#"))hello=true;

  var m=dims.Match(line);
  if(m.Success){
   int w=int.Parse(m.Groups[1].Value),h=int.Parse(m.Groups[2].Value);
   if(w>=480&&w<=10000&&h>=480&&h<=10000){Width=w;Height=h;measured=true;}
  }
  if(line.Contains("EW"+"BEAT#"))Interlocked.Exchange(ref pulse,Clock.Ms);
  foreach(Match a in ack.Matches(line)){
   int id=int.Parse(a.Groups[1].Value);
   lock(sent){
    long began;
    if(sent.TryGetValue(id,out began)&&sent.Remove(id)){
     long now=Clock.Ms;
     {
      Interlocked.Exchange(ref pulse,now);
      if(id!=barrier){
       int ms=(int)(now-began);
       motion.Ack(ms,id<highestAck);
       if(id<highestAck)late++;else highestAck=id;
       maxAck=Math.Max(ms,maxAck);ackCount++;
      }
     }
     int count;keycounts.TryGetValue(id,out count);keycounts.Remove(id);
     if(a.Groups[2].Value!="0")failed=true;
     else{Success++;AcceptedKeys+=count;}
     if(barrier==id)barrier=0;
    }
   }
   wake.Set();
  }
 }
 string OneCmd(Op p){
  string s=MotionPace.Position(p.X,p.Y);
  for(int i=0;i<3;i++)if(((held^p.M)&(1<<i))!=0)s+=((p.M&(1<<i))==0?" -u ":" -d ")+i;
  if(p.W!=0)s+=" -s "+(-p.W);
  prevX=p.X;prevY=p.Y;held=p.M;
  return s;
 }
 // Fold only an already queued stationary tap. Never delay a press to wait for up.
 static int TapButton(Op down,Op up){
  if(!down.Btn||!up.Btn||up.DragEnd||down.Usage!=0||up.Usage!=0||down.W!=0||up.W!=0||
     up.M!=0||up.X!=down.X||up.Y!=down.Y||up.Since<down.Since||up.Since-down.Since>180)return -1;
  return down.M==1?0:down.M==2?1:down.M==4?2:-1;
 }
 bool Dispatch(IInputSink tty,bool motionDue=true){
  long now=Clock.Ms;
  int count;
  lock(sent){
   count=sent.Count;
   foreach(var start in sent.Values)if(now-start>1350)throw new TimeoutException("input");
   if(rapidSeq!=0||barrier!=0||count>=MotionPace.Limit)return false;
  }
  Op p;bool useRapid=false;int batch=0;string cmd=null;
  lock(q){
   if(q.Count==0){
    if(held==0||requested!=0||count>0)return false;
    p=new Op{X=prevX,Y=prevY,Btn=true};
   }else{
    p=q.First.Value;
    // Press, up, wheel and keyboard keep strict ordering. Once down is
    // acknowledged, allow a bounded number of absolute drag positions.
    // Never mix legacy moves and a resident target. A click, wheel, drag or key
    // stays behind the preceding absolute motion until its completion.
    useRapid=!p.Btn&&held==0&&p.M==0&&PreferFast&&FastReady;
    if(p.Btn ? count>0 : (now<drainUntil||(useRapid?count>0:(!motionDue||(held!=0&&count>=4)))))return false;
    q.RemoveFirst();
    if(p.Usage!=0){
     if(now-p.Since>800){failed=true;return false;}
     cmd="-K"+PadInput.Chord(p.Usage,p.Mods);batch=1;
     while(batch<8&&q.Count!=0&&q.First.Value.Usage!=0){
      Op n=q.First.Value;string stroke=PadInput.Chord(n.Usage,n.Mods);
      if(cmd.Length+stroke.Length>480)break;
      cmd+=stroke;q.RemoveFirst();batch++;
     }
    }else{
     if(!p.Btn)while(q.Count>0&&!q.First.Value.Btn){p=q.First.Value;q.RemoveFirst();}
     if(held==0&&p.Btn&&q.Count!=0){
      int b=TapButton(p,q.First.Value);
      if(b>=0){
       q.RemoveFirst();prevX=p.X;prevY=p.Y;
       cmd="-M -m "+p.X+" "+p.Y+" -c "+b;
      }
     }
    }
   }
   dispatching=true;
   if(cmd==null)cmd=OneCmd(p).Substring(7);
  }
  int seq=++serial;
  lock(sent){sent[seq]=now;if(p.Btn)barrier=seq;if(batch>0)keycounts[seq]=batch;dispatching=false;}
  if(useRapid){
   lock(sent)rapidSeq=seq;
   if(rapid.Submit(seq,p.X,p.Y))return true;
   lock(sent)rapidSeq=0;
  }
  tty.Write((batch==0?"M ":"K ")+seq+" "+cmd);
  return true;
 }
 [DllImport("winmm.dll")]static extern uint timeBeginPeriod(uint ms);
 [DllImport("winmm.dll")]static extern uint timeEndPeriod(uint ms);
 void Loop(){
  while(!stopping){
   if(!Wanted){Status=Wifi?"热点待机":"USB 待机";wake.WaitOne(500);continue;}
   bool precise=false;
   try{
    int v;string ep,pin;
    lock(q){v=version;ep=endpoint;pin=identity;}
    string id=Wifi?FindWifi(ep,pin,v):FindBoundUsb();
    if(!Wifi&&id!=null){
     string proofModel=Run("-t "+id+" shell param get const.product.model; param get const.product.name; which uinput");
     if(!AcceptModel(proofModel,Profile.Model)){Status="USB 设备信息不符";wake.WaitOne(2600);continue;}
    }
    if(id==null){if(!Wifi)Status="未连接 USB";wake.WaitOne(Wifi?4500:2500);continue;}
    Status=Wifi?"正在验证热点":"正在连接 USB";
    using(var tty=new Pty(Hdc,"-t "+id+" shell",Line)){
     lock(sent){sent.Clear();keycounts.Clear();barrier=0;}failed=false;held=requested=0;
     dispatching=false;measured=false;Interlocked.Exchange(ref pulse,0);
     var proof=new PeerProof{Time=Clock.Ms};
     lock(sent){motion.Reset();highestAck=late=maxAck=ackCount=0;}
     lastMotion=0;lastStats=Clock.Ms;
     long then=Clock.Ms,last=then,dim=then,frame=0,peerCheck=then;dispatching=false;
     {
      hello=false;
      for(int t=0;!stopping&&Wanted&&!tty.Closed&&!hello&&t<4;t++){
       Thread.Sleep(230);
       tty.Write("echo E'W'HELLO#");
       for(int k=0;!hello&&k<35;k++)Thread.Sleep(10);
      }
      if(!hello)throw new TimeoutException("shell");
      tty.Write(Pump);Thread.Sleep(55);tty.Write("D 0 .");then=last=Clock.Ms;
     }
     while(!stopping&&Wanted&&!failed&&!tty.Closed&&v==version){
      long now=Clock.Ms,seen=Interlocked.Read(ref pulse);
      if(!measured&&now-then>2900){Status="无法读取平板尺寸";break;}
      if(seen>0&&!Ready&&measured){Ready=true;Status=Wifi?"热点已就绪":"USB 已连接";Log((Wifi?"Hotspot":"USB")+" connected");}
      if(Wifi&&now-peerCheck>4800){
       CheckPeer(proof,ep,pin);
       peerCheck=now;
      }
      if(Wifi&&(proof.Invalid||now-Interlocked.Read(ref proof.Time)>7200)){Log("Hotspot verification expired");break;}
      if(now-(seen==0?then:seen)>1700)break;
      if(now-last>=350){tty.Write("B 0 .");last=now;}
      if(Ready)SetupFast(id);
      if(!FastReady&&now-dim>(Wifi?18000:7500)&&now-lastMotion>1200&&held==0&&!Busy){tty.Write("D 0 .");dim=now;}
      int interval=48;string stats=null;
      lock(sent){
       interval=motion.Interval;
       if(now-lastStats>=6000&&now-lastMotion>650&&(rapidCount>0||rapidDrops>0)){
        stats=(Wifi?"Hotspot":"USB")+" resident moves="+rapidCount+" mean="+(rapidTime/Math.Max(1,rapidCount))+"ms max="+rapidMax+"ms dropped="+rapidDrops;
        rapidTime=rapidCount=rapidMax=rapidDrops=0;lastStats=now;
       }else if(now-lastStats>=12000&&now-lastMotion>900&&ackCount>0){
        stats=(Wifi?"Hotspot":"USB")+" pointer acks="+ackCount+" max="+maxAck+"ms outOfOrder="+late+" pacing="+interval+"ms";
        lastStats=now;ackCount=late=maxAck=0;
       }
      }
      if(stats!=null)Log(stats);
      if(Ready&&Fresh&&Dispatch(tty,now-frame>=interval))lastMotion=frame=now;
      bool active=lastMotion!=0&&now-lastMotion<240;
      if(active&&!precise)precise=timeBeginPeriod(1)==0;
      else if(!active&&precise){timeEndPeriod(1);precise=false;}
      int remaining=(int)Math.Max(0,interval-(now-frame));
      wake.WaitOne(remaining>0?Math.Min(remaining,10):(active?10:25));
     }
     Ready=false;
     if(!tty.Closed)try{
      if(held!=0){
       string up=OneCmd(new Op{X=prevX,Y=prevY});
       tty.Write("M 0 "+up.Substring(7));
      }
      tty.Write("X 0 .");
     }catch{}
    }
   }catch(Exception e){Log((Wifi?"Hotspot ":"USB ")+e.GetType().Name);}
   finally{StopFast();if(precise)timeEndPeriod(1);}
   Ready=false;Status=Wifi?"热点未就绪":"USB 已断开";Release();if(!stopping)Thread.Sleep(460);
  }
 }
 public void Dispose(){stopping=true;wake.Set();if(worker!=null)worker.Join(1200);}
}
}

