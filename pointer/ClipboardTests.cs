using System;
using System.Threading;
using System.Web.Script.Serialization;
using CrossMouse;

class ClipboardTests {
 static int n;
 static void Check(bool ok,string name){n++;if(!ok)throw new Exception(name);}
 sealed class Fake:IClipTransport,IClipDesktop {
  public int reads,writes,calls;
  public long pad=10;
  public string local="previous secret",tablet="previous private value";
  public uint seq=3;
  public uint Sequence{get{return seq;}}
  public string Read(uint expected){reads++;return expected==seq?local:null;}
  public uint Write(uint expected,string s){if(seq!=expected)return 0;writes++;local=s;return ++seq;}
  public bool slow,expired,forged;
  public ClipResponse Exchange(ClipRequest r,Func<bool> active){
   calls++;if(slow)Thread.Sleep(60);
   if(!active())return null;
   var json=new JavaScriptSerializer();
   r=json.Deserialize<ClipRequest>(json.Serialize(r));
   var a=new ClipResponse{version=1,id=forged?"wrong":r.id,session=r.session,revision=pad,text=""};
   if(expired)a.session="expired";
   if(r.op=="hello")a.code="ready";
   if(r.op=="push"){
    if(r.revision!=pad)a.code="conflict";
    else{a.code="stored";tablet=r.text;a.revision=++pad;}
   }
   if(r.op=="pull"){
    a.code=r.revision==pad?"same":"text";if(a.code=="text")a.text=tablet;
   }
   return json.Deserialize<ClipResponse>(json.Serialize(a));
  }
 }
 static string Wait(ClipboardLink link,bool away){
  for(int i=0;i<400;i++){
   var msg=link.Tick(away,true,true);
   if(msg!=null)return msg;
   Thread.Sleep(3);
  }
  throw new TimeoutException();
 }
 static ClipboardLink On(Fake f){
  var l=new ClipboardLink();l.Start(f,f);
  Check(Wait(l,false).Contains("就绪")&&l.Running,"handshake");
  return l;
 }
 static ClipResponse Roundtrip(ClipRequest r,string expected){
  var json=new JavaScriptSerializer();
  Console.WriteLine(json.Serialize(r));
  var a=json.Deserialize<ClipResponse>(Console.ReadLine());
  Check(ClipProtocol.Accept(r,a,ClipProtocol.Now)&&a.code==expected,"reply "+expected);
  return a;
 }
 static void Interop(){
  Console.InputEncoding=Console.OutputEncoding=ClipProtocol.Utf8;
  var session=Guid.NewGuid().ToString("N");
  var r=Roundtrip(ClipProtocol.Request(session,"hello",0,""),"ready");
  r=Roundtrip(ClipProtocol.Request(session,"push",r.revision,"电脑 🐈\r\n'&|$\\\t"),"stored");
  r=Roundtrip(ClipProtocol.Request(session,"pull",r.revision,""),"same");
  r=Roundtrip(ClipProtocol.Request(session,"pull",r.revision,""),"text");
  Check(r.text=="平板 🐈\n测试","native data");
  r=Roundtrip(ClipProtocol.Request(session,"push",r.revision,new string('x',32768)),"stored");
  r=Roundtrip(ClipProtocol.Request(session,"push",r.revision,new string('\u0001',32768)),"stored");
 }
 public static void Main(string[] args){
  if(args.Length==1&&args[0]=="--interop"){Interop();return;}
  var f=new Fake();var l=On(f);
  l.Tick(true,false,true);
  Check(f.reads==0&&f.writes==0&&f.calls==1,"no pre-consent clipboard");
  f.tablet="平板 🎈\r\n\"';& $ \\ \t";f.pad++;
  Check(Wait(l,false).Contains("已到电脑")&&f.writes==1&&f.tablet==f.local,"tablet to PC");
  l.Tick(true,false,true);Check(f.reads==0&&f.calls==2,"no echo");
  f.seq++;l.Tick(false,true,true);Check(!l.Running,"newer local copy wins");
  f=new Fake();l=On(f);f.seq++;f.local="中文 😃\n'&|\\<script>\t";
  Check(Wait(l,true).Contains("已到平板")&&f.local==f.tablet&&f.reads==1,"PC to tablet");
  f.tablet="return";f.pad++;Wait(l,false);
  Check(f.local=="return"&&f.writes==1,"roundtrip");
  f.seq++;f.pad++;f.tablet="newer";Wait(l,true);
  Check(f.tablet=="newer"&&!l.Running,"tablet conflict");
  f=new Fake();l=On(f);f.seq++;f.local=null;
  Check(Wait(l,true).Contains("未发送")&&f.calls==1,"private content");
  l.Tick(false,false,true);Check(!l.Running&&f.calls==1,"involuntary return");
  f=new Fake();l=On(f);l.Tick(true,true,true);f.pad++;f.forged=true;
  Wait(l,false);Check(!l.Running&&f.writes==0,"bad nonce");
  f=new Fake();l=On(f);l.Tick(true,true,true);f.pad++;f.expired=true;
  Wait(l,false);Check(!l.Running&&f.writes==0,"previous session");
  f=new Fake();l=On(f);l.Tick(true,true,true);f.pad++;f.slow=true;
  l.Tick(false,true,true);f.seq++;Wait(l,false);Check(!l.Running&&f.writes==0,"copy while receiving");
  f=new Fake();l=On(f);f.slow=true;f.seq++;l.Tick(true,false,true);l.Stop();Thread.Sleep(90);
  Check(f.pad==10,"cancel while in flight");
  f=new Fake();l=On(f);l.Tick(true,false,false);Check(!l.Running&&f.reads==0,"disconnect");
  Check(!ClipProtocol.Text("")&&!ClipProtocol.Text("a\0b")&&!ClipProtocol.Text("\uD800"),"invalid");
  Check(ClipProtocol.Text(new string('a',32768))&&!ClipProtocol.Text(new string('a',32769)),"ASCII boundary");
  Check(ClipProtocol.Text(new string('字',10922))&&!ClipProtocol.Text(new string('字',10923)),"UTF8 boundary");
  var req=ClipProtocol.Request("s","pull",1,"");
  var a=new ClipResponse{session="s",version=1,id=req.id,code="text",text="ok",revision=2};
  Check(ClipProtocol.Accept(req,a,req.deadline-1)&&!ClipProtocol.Accept(req,a,req.deadline),"deadline");
  a.code="same";Check(!ClipProtocol.Accept(req,a,req.deadline-1),"surplus payload");
  Console.WriteLine("Clipboard tests: "+n+" passed");
 }
}
