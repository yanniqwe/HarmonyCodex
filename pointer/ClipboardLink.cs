using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace CrossMouse {
// No arbitrary shell commands, file names or addresses arrive from the peer.
public sealed class ClipRequest {
 public int version=1;
 public string session,id,op,text;
 public long deadline,revision;
}
public sealed class ClipResponse {
 public int version;
 public string session,id,code,text;
 public long revision;
}
interface IClipTransport {
 ClipResponse Exchange(ClipRequest request,Func<bool> active);
}
interface IClipDesktop {
 uint Sequence {get;}
 string Read(uint expected);
 uint Write(uint expected,string text);
}
static class ClipProtocol {
 internal const int MaxPacket=205000;
 internal static readonly UTF8Encoding Utf8=new UTF8Encoding(false,true);
 internal static long Now {get{return (DateTime.UtcNow.Ticks-621355968000000000L)/10000;}}
 internal static bool Text(string s){
  try{return !String.IsNullOrEmpty(s)&&s.Length<=32768&&s.IndexOf('\0')<0&&Utf8.GetByteCount(s)<=32768;}
  catch(EncoderFallbackException){return false;}
 }
 internal static ClipRequest Request(string session,string op,long revision,string text){
  return new ClipRequest{session=session,id=Guid.NewGuid().ToString("N"),op=op,revision=revision,
    text=text,deadline=Now+5000};
 }
 internal static bool Accept(ClipRequest r,ClipResponse a,long now){
  if(a==null||a.version!=1||a.id!=r.id||a.session!=r.session||now>=r.deadline||
     a.revision<0||a.revision>9007199254740991L||a.text==null)return false;
  if(a.code=="text")return r.op=="pull"&&a.revision!=r.revision&&Text(a.text);
  if(a.text!="")return false;
  return (r.op=="hello"&&a.code=="ready")||(r.op=="push"&&a.code=="stored")||
    (r.op=="pull"&&a.code=="same"&&r.revision==a.revision)||
    (r.op=="pull"&&a.code=="skip")||(r.op=="push"&&a.code=="conflict");
 }
}
sealed class HdcMailbox:IClipTransport {
 const string Bundle="org.harmonycodex.pointer";
 const string Folder="/data/storage/el2/base/cache/";
 const string Input="pointer-in.json",Output="pointer-out.json";
 readonly string hdc,pin;
 string endpoint;
 readonly bool usb;
 readonly Func<bool> fresh;
 internal HdcMailbox(string path,string target,string fingerprint,Func<bool> alive,bool wired){
  usb=wired;
  hdc=path;endpoint=target;pin=fingerprint;fresh=alive;
 }
 bool Verified(){
  if(usb){
   if(!fresh()||pin!=Profile.UsbId||!Profile.HasUsb||Profile.Hdc!=hdc)return false;
   string current=Cable.FindBoundUsb();
   if(String.IsNullOrEmpty(current))return false;
   if(endpoint=="")endpoint=current;
   return current==endpoint&&fresh();
  }
  string addr;int port;
  return fresh()&&pin!=null&&pin.Length==64&&Hotspot.Split(endpoint,out addr,out port)&&Hotspot.Active(addr)==pin;
 }
 bool Run(string command){
  var info=new ProcessStartInfo(hdc,"-t "+endpoint+" "+command){UseShellExecute=false,
    CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,
    WorkingDirectory=Path.GetDirectoryName(hdc)};
  using(var p=Process.Start(info)){
   p.BeginOutputReadLine();p.BeginErrorReadLine();
   if(!p.WaitForExit(1600)){try{p.Kill();}catch{}return false;}
   return p.ExitCode==0;
  }
 }
 public ClipResponse Exchange(ClipRequest request,Func<bool> active){
  if(!active()||!Verified()||!active())return null;
  var j=new JavaScriptSerializer{MaxJsonLength=ClipProtocol.MaxPacket,RecursionLimit=4};
  string file=Path.Combine(Path.GetTempPath(),"pointer-"+request.id+".tmp");
  bool created=false;
  try{
   byte[] raw=ClipProtocol.Utf8.GetBytes(j.Serialize(request));
   if(raw.Length>ClipProtocol.MaxPacket)return null;
   using(var f=new FileStream(file,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
    created=true;f.Write(raw,0,raw.Length);
   }
   if(!active()||!fresh()||ClipProtocol.Now>=request.deadline)return null;
   if(!Run("file send -b "+Bundle+" \""+file+"\" "+Folder+Input))return null;
   File.Delete(file);
   while(active()&&fresh()&&ClipProtocol.Now<request.deadline){
    Thread.Sleep(155);
    if(!active()||!fresh())break;
    if(!Run("file recv -b "+Bundle+" "+Folder+Output+" \""+file+"\""))continue;
    if(!File.Exists(file))continue;
    try{
     var size=new FileInfo(file).Length;
     if(size<2||size>ClipProtocol.MaxPacket)return null;
     var a=j.Deserialize<ClipResponse>(File.ReadAllText(file,ClipProtocol.Utf8));
     if(a!=null&&a.id==request.id&&a.session==request.session&&active()&&Verified())return a;
    }catch(ArgumentException){}catch(InvalidOperationException){}
    finally{File.Delete(file);}
   }
   return null;
  }finally{if(created)try{File.Delete(file);}catch(IOException){}}
 }
}
// A single transfer at a time. A newer PC copy always wins a race with a reply.
sealed class ClipboardLink {
 sealed class Job {
  public volatile bool Cancel,Done;
  public ClipRequest Request;
  public ClipResponse Answer;
  public uint Sequence;
  public bool Skipped;
 }
 IClipDesktop desktop; IClipTransport transport;
 string session;uint pc;long pad;bool remote;
 Job job;
 public bool Running{get;private set;}
 public void Start(IClipTransport wire,IntPtr owner){Start(wire,new DesktopText(owner));}
 internal void Start(IClipTransport wire,IClipDesktop host){
  Stop();desktop=host;transport=wire;pc=host.Sequence;pad=0;
  session=Guid.NewGuid().ToString("N");remote=false;Running=true;Begin("hello",pc);
 }
 public void Stop(){
  Running=false;if(job!=null)job.Cancel=true;job=null;session=null;desktop=null;transport=null;
 }
 void Begin(string op,uint seq){
  var w=new Job{Request=ClipProtocol.Request(session,op,pad,""),Sequence=seq};
  var wire=transport;var host=desktop;job=w;
  ThreadPool.QueueUserWorkItem(delegate{
   try{
    if(w.Cancel)return;
    if(op=="push"){
     var s=host.Read(seq);
     if(!ClipProtocol.Text(s)||host.Sequence!=seq){w.Skipped=true;return;}
     w.Request.text=s;
    }
    if(!w.Cancel)w.Answer=wire.Exchange(w.Request,()=>!w.Cancel&&(op!="push"||host.Sequence==seq));
   }catch(Exception){w.Answer=null;}
   finally{w.Done=true;}
  });
 }
 string Fail(string why){Stop();return why+"，同步已关闭";}
 public string Tick(bool away,bool intentional,bool online){
  if(!Running)return null;
  if(!online)return Fail("配对通道中断");
  if(remote&&!away&&!intentional)return Fail("自动返回电脑");
  string note=null;
  if(job!=null&&job.Done){
   Job w=job;job=null;
   if(w.Skipped){
    pc=w.Sequence;note="未发送，剪贴板为空、受保护、忙碌或超过 32 KiB";
   }else{
    ClipResponse a=w.Answer;
    if(!ClipProtocol.Accept(w.Request,a,ClipProtocol.Now))return Fail("请检查平板授权、应用是否运行及两端时间");
    pad=a.revision;
    switch(a.code){
     case "ready":note="已就绪，下一次复制后跨屏同步";break;
     case "stored":pc=w.Sequence;note="文字已到平板，可以粘贴";break;
     case "text":
      if(away||pc!=w.Sequence||desktop.Sequence!=w.Sequence)return Fail("目标已变化，保留原剪贴板");
      uint value=desktop.Write(w.Sequence,a.text);
      if(value==0)return Fail("电脑剪贴板已变化或忙碌");
      pc=value;note="文字已到电脑，可以粘贴";break;
     case "conflict":return Fail("平板也有新内容，已保留两边副本");
     case "skip":note="平板没有可共享的纯文本";break;
    }
   }
  }
  if(away==remote)return note;
  if(job!=null)return Fail("上一笔传输还在进行");
  remote=away;
  uint current=desktop.Sequence;
  if(away){
   if(current==0||current==pc)return note;
   Begin("push",current);
  }else{
   if(current!=pc)return Fail("电脑已有新复制的内容");
   Begin("pull",current);
  }
  return note;
 }
}
// Hold the Win32 clipboard lock for the sequence check and update together.
// Do not touch the clipboard from a mouse hook or while waiting for the tablet.
sealed class DesktopText:IClipDesktop {
 readonly IntPtr owner;
 internal DesktopText(IntPtr window){owner=window;}
 [DllImport("user32.dll")]static extern uint GetClipboardSequenceNumber();
 [DllImport("user32.dll")]static extern bool OpenClipboard(IntPtr window);
 [DllImport("user32.dll")]static extern bool CloseClipboard();
 [DllImport("user32.dll")]static extern bool EmptyClipboard();
 [DllImport("user32.dll")]static extern IntPtr GetClipboardData(uint format);
 [DllImport("user32.dll")]static extern IntPtr SetClipboardData(uint format,IntPtr handle);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern uint RegisterClipboardFormat(string name);
 [DllImport("user32.dll")]static extern bool IsClipboardFormatAvailable(uint format);
 [DllImport("kernel32.dll")]static extern IntPtr GlobalLock(IntPtr h);
 [DllImport("kernel32.dll")]static extern bool GlobalUnlock(IntPtr h);
 [DllImport("kernel32.dll")]static extern IntPtr GlobalAlloc(uint flags,UIntPtr bytes);
 [DllImport("kernel32.dll")]static extern IntPtr GlobalFree(IntPtr h);
 [DllImport("kernel32.dll")]static extern UIntPtr GlobalSize(IntPtr h);
 public uint Sequence{get{return GetClipboardSequenceNumber();}}
 const uint UnicodeText=13;
 static bool Restricted(string format){
  uint code=RegisterClipboardFormat(format);
  if(code==0)return true;
  if(!IsClipboardFormatAvailable(code))return false;
  if(format=="ExcludeClipboardContentFromMonitorProcessing")return true;
  IntPtr h=GetClipboardData(code);
  if(h==IntPtr.Zero||GlobalSize(h).ToUInt64()<4)return true;
  var p=GlobalLock(h);if(p==IntPtr.Zero)return true;
  try{return Marshal.ReadInt32(p)!=1;}finally{GlobalUnlock(h);}
 }
 public string Read(uint expected){
  if(!OpenClipboard(IntPtr.Zero))return null;
  try{
   if(Sequence!=expected||!IsClipboardFormatAvailable(UnicodeText)||
     Restricted("ExcludeClipboardContentFromMonitorProcessing")||
     Restricted("CanIncludeInClipboardHistory")||Restricted("CanUploadToCloudClipboard"))return null;
   var h=GetClipboardData(UnicodeText);
   if(h==IntPtr.Zero)return null;
   ulong size=GlobalSize(h).ToUInt64();
   if(size<2)return null;
   var p=GlobalLock(h);if(p==IntPtr.Zero)return null;
   try{
    int n=(int)Math.Min(size/2,32769UL);
    string s=Marshal.PtrToStringUni(p,n);int end=s.IndexOf('\0');
    return end<0?null:s.Substring(0,end);
   }finally{GlobalUnlock(h);}
  }finally{CloseClipboard();}
 }
 public uint Write(uint expected,string s){
  if(owner==IntPtr.Zero||!ClipProtocol.Text(s))return 0;
  IntPtr data=GlobalAlloc(0x42,(UIntPtr)((s.Length+1)*2)),flag=GlobalAlloc(0x42,(UIntPtr)4);
  try{
   uint format=RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing");
   if(data==IntPtr.Zero||flag==IntPtr.Zero||format==0)return 0;
   var p=GlobalLock(data);if(p==IntPtr.Zero)return 0;
   try{Marshal.Copy(s.ToCharArray(),0,p,s.Length);}finally{GlobalUnlock(data);}
   if(!OpenClipboard(owner))return 0;
   try{
    if(expected==0||Sequence!=expected||!EmptyClipboard())return 0;
    if(SetClipboardData(format,flag)==IntPtr.Zero)return 0;flag=IntPtr.Zero;
    if(SetClipboardData(UnicodeText,data)==IntPtr.Zero)return 0;data=IntPtr.Zero;
   }finally{CloseClipboard();}
   return Sequence;
  }finally{if(data!=IntPtr.Zero)GlobalFree(data);if(flag!=IntPtr.Zero)GlobalFree(flag);}
 }
}
}
