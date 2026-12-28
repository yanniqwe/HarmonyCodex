using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using CrossMouse;
class Fake:IMouseLink{
 public bool Online{get{return true;}}public string Info{get{return "fake";}}
 public int Mask,Wheel,N;
 public void Move(int dx,int dy,int x,int y,int m,int w){Mask=m;Wheel+=w;N++;}
 public void Release(){Mask=0;}
}
class Tests {
 static int ok;
 static void Verify(bool pass,string name){if(!pass)throw new Exception(name);Console.WriteLine("OK "+name);ok++;}
 static void Main(){
  Verify(TextBridge.Private("10.20.30.40","43501"),"private text endpoint");
  Verify(!TextBridge.Private("0.0.0.0","43501"),"reject wildcard");
  Verify(!TextBridge.Private("10.20.30.40","43501 --option"),"reject malformed port");
  Verify(!TextBridge.Private("172.32.0.1","43501"),"reject public route");
  Verify(!TextBridge.Private("127.0.0.1","43501"),"choose paired tablet");
  Verify(Profile.ValidDimensions(1920,1080),"default dimensions");
  var s=new Transfer();var f=new Fake();
  foreach(int side in new int[]{-1,1}){
   s.Mode=side;bool a=false;
   for(int i=0;i<50;i++)a|=s.Edge(-side,-side*5,0,i*80,true);
   Verify(!a,"wrong side "+side);
   for(int i=0;i<50;i++)a|=s.Edge(side,0,25,5000+i*80,true);
   Verify(!a,"vertical "+side);
   for(int i=0;i<50;i++)a|=s.Edge(side,side*6,0,10000+i*80,false);
   Verify(!a,"unsafe/drag "+side);
   for(int i=0;i<10;i++)a|=s.Edge(side,side*30,0,15000+i*600,true);
   Verify(!a,"intermittent "+side);
   s.Mode=0;
   for(int i=0;i<20;i++)a|=s.Edge(side,side*8,0,22000+i*80,true);
   Verify(!a,"short "+side);Verify(s.Edge(side,side*8,0,23600,true),"enter auto "+side);
   s.Enter(side,.5,23600,true);Verify(Math.Abs(s.Y-s.H/2)<=1&&(side==-1?s.X==s.W-9:s.X==8),"entry "+side);
   for(int i=0;i<35;i++)a|=s.Motion(f,side*20,1,23700+i*80);Verify(!a,"moving away "+side);
   s.Button(f,1,true,0,27000);Verify(f.Mask==1,"button down "+side);
   for(int i=0;i<60;i++)a|=s.Motion(f,-side*20,0,27100+i*80);
   Verify(!a,"held on tablet "+side);s.Button(f,1,false,0,32000);
   for(int i=0;i<20;i++)a|=s.Motion(f,-side*10,0,32100+i*80);
   Verify(!a,"no early exit "+side);
   Verify(!s.Due(34099),"1999 ms blocked "+side);
   Verify(s.Due(34100),"2 seconds stationary "+side);s.Exit();
   s.Enter(side,.15,35000,true);s.X=s.W/2;a=false;
   for(int i=0;i<33;i++)a|=s.Motion(f,-side*4,0,35001+i*80);
   Verify(!a&&!s.Due(40100),"no early return from middle "+side);s.Exit();
   s.Enter(side,.44,41000,false);s.X=s.W/2;a=false;
   for(int i=0;i<40;i++)a|=s.Motion(f,-side*4,0,41001+i*80);
   Verify(!a,"USB interior "+side);s.Exit();
  }
  foreach(bool bt in new bool[]{true,false})
   foreach(int entry in new int[]{-1,1})
    foreach(int edge in new int[]{-1,1}){
     string tag=(bt?"ble ":"usb ")+entry+" -> "+edge;
     s.Enter(entry,.65,50000,bt);
     Verify(!s.Due(60000),"rest on arrival "+tag);
     s.Motion(f,edge*4000,0,50150);Verify(!s.Due(54000),"arrival guard "+tag);
     s.X=s.W/2;
     for(int i=0;i<31;i++)s.Motion(f,edge*30,0,55000+i*110);
     Verify(!s.Due(59000)&&s.BackEdge==0,"screen travel not counted "+tag);
     s.Motion(f,edge*110,0,60000);
     Verify(s.BackEdge==edge&&!s.Due(61999),"two edges start "+tag);
     s.Motion(f,-edge*25,0,61999);Verify(!s.Due(63000),"cancel inward "+tag);
     s.Motion(f,edge*48,0,64000);
     s.Button(f,1,true,0,65100);Verify(!s.Due(70000),"drag cancels "+tag);
     s.Button(f,1,false,0,70500);Verify(!s.Due(75000),"release at edge "+tag);
     s.Motion(f,edge*8,0,76000);
     Verify(!s.Motion(f,0,25,77999)&&s.Due(78000),"stationary timer "+tag);
     s.Exit(); Verify(!s.Due(90000),"reset "+tag);
    }
  s.Button(f,0,false,-2,99000);Verify(f.Wheel==-2,"wheel");
  var g=new ShortGap();
  foreach(int t in new int[]{1,75,267,842,980,1400,2400,2999}){
   Verify(g.Step(true,10)==0&&!g.Active,"normal input");
   Verify(g.Step(false,100)==1&&g.Active,"freeze "+t);
   Verify(g.Step(false,100+t/2)==2&&g.Active,"do not replay "+t);
   Verify(g.Step(true,100+t)==3&&!g.Active,"resume "+t);
  }
  Verify(g.Step(false,100)==1&&g.Step(false,3100)==-1&&!g.Active,"release after three seconds");
  g.Step(false,16000);g.Clear();Verify(!g.Active&&g.Step(true,16005)==0,"F8 overrides gap");
  foreach(int side in new[]{-1,1}){
   int[] samples={102,280,284,535,565,751,809,845,994,1400,2100,2800};
   foreach(int duration in samples){
    var t=new Transfer();
    long resumed=1050+duration;
    long when=0; bool slipped=false;
    for(int ms=0;ms<5100;ms+=10){
     bool up=ms<1050||ms>=resumed;
     if(t.TryEntry(side,side,0,ms,true,up)){
      if(!up)slipped=true;
      when=ms;break;
     }
    }
    Verify(!slipped&&when==Math.Max(1600,((resumed+9)/10)*10),"continuous push "+side+" gap "+duration+" resumed at "+when);
   }
   var q=new Transfer();
   Verify(!q.TrackEntry(true,false,500),"require recent peer "+side);
   for(int j=0;j<24;j++)q.TryEntry(side,side*10,0,j*80,true,j<11);
   Verify(q.go.Progress(1840,1600)==100,"offline bar "+side);
   Verify(!q.TryEntry(side,side*8,0,2400,true,true),"no jump after stopping "+side);
   for(int j=0;j<18;j++)q.TryEntry(side,side*10,0,2500+j*80,true,j<9);
   Verify(!q.TryEntry(side,side*10,0,3950,false,false)&&!q.TryEntry(side,side*8,0,4130,true,true),"cancel click "+side);
   for(int j=0;j<24;j++)q.TryEntry(side,side*10,0,4200+j*80,true,j<9);
   Verify(!q.TryEntry(-side,-side*8,0,6150,true,true),"side changed "+side);
   for(int j=0;j<50;j++)q.TryEntry(side,side*10,0,6200+j*80,true,false);
   Verify(!q.TryEntry(side,side*8,0,10200,true,true),"timeout clears "+side);
   for(int j=0;j<21;j++)q.TryEntry(side,side*10,0,10300+j*80,true,j<8);
   Verify(!q.TrackEntry(false,false,11910)&&!q.TryEntry(side,side*8,0,11990,true,true),"pause clears "+side);
   q.Enter(-side,.5,20000,true);q.Motion(f,side*22,0,21000);
   q.DuringGap(0x200,side*4);
   Verify(!q.Due(22999)&&q.Due(23000),"keep return through gap "+side);
   q.DuringGap(0x200,-side*4);
   Verify(!q.Due(23000),"cancel on reverse in gap "+side);
   foreach(int m in new[]{0x201,0x204,0x207,0x20a}){
    q.Motion(f,side*22,0,24000);q.DuringGap(m,0);
    Verify(!q.Due(26000),"cancel on button/wheel in gap "+side+" "+m);
   }
  }
  var h=new Handoff();
  Verify(h.Choose(false,true,true,false,0)==Route.Bluetooth,"normal Bluetooth");
  Verify(h.Choose(false,false,true,false,1)==Route.Hotspot,"hotspot immediate");
  Verify(h.Choose(true,false,true,false,5300)==Route.Hotspot,"continue beyond 3 sec");
  Verify(h.Choose(true,true,true,false,5500)==Route.Hotspot,"stable before return");
  Verify(h.Choose(true,true,true,true,6200)==Route.Hotspot,"no split click or chord");
  Verify(h.Choose(true,true,true,false,6201)==Route.Bluetooth,"back to BLE");
  Verify(h.Choose(true,true,false,true,6400)==Route.Bluetooth,"emergency fallback");
  Verify(h.Choose(true,false,false,false,6600)==Route.None,"both unavailable");
  Verify(h.Choose(false,false,false,false,6700)==Route.None,"no transport");
  Verify(h.Choose(false,true,false,false,6800)==Route.Bluetooth,"Bluetooth alone");
  Verify(PadInput.Code(4)==2017&&PadInput.Code(29)==2042&&PadInput.Code(39)==2000,"letter/digit map");
  Verify(PadInput.Code(40)==2054&&PadInput.Code(42)==2055&&PadInput.Code(82)==2012,"control map");
  Verify(PadInput.Chord(6,1)==" -d 2072 -d 2019 -u 2019 -u 2072","atomic Ctrl+C");
  Verify(PadInput.Chord(0,1)==""&&PadInput.Chord(241,0)=="","ignore unknown");
  var pad=new PadInput();
  Verify(pad.Observe(225,false)==0&&pad.Held&&pad.Observe(4,false)==4&&pad.Mask==2,"Shift+A");
  Verify(pad.Observe(4,true)==0&&pad.Observe(225,true)==0&&!pad.Held,"no duplicate release");
  Verify(pad.Observe(229,false)==0&&pad.Observe(229,true)==229,"single Shift");
  for(int u=4;u<=101;u++)Verify(PadInput.Code(u)!=0,"HID key "+u);
  string example="sample\r\nexample tablet\r\n/system/bin/uinput\r\n";
  Verify(Cable.AcceptModel(example,Cable.Model(example)),"bound model");
  Verify(!Cable.AcceptModel(example.Replace("sample","other"),Cable.Model(example)),"reject another model");
  Verify(!Cable.AcceptModel("", ""),"no empty binding");
  string address; int port;
  foreach(string endpoint in new[]{"10.20.30.40:6100","172.31.0.5:3822","192.168.4.6:5678"})
   Verify(Hotspot.Split(endpoint,out address,out port),"private host");
  foreach(string bad in new[]{"", "127.0.0.1:5555", "203.0.113.9:5555","10.0.0.1:22","10.0.0.1:65536","10.0.0.1:1234 x","10.9.8.7:1234\n","10.0.0.300:1234","172.32.0.1:5566"})
   Verify(!Hotspot.Split(bad,out address,out port),"reject invalid endpoint");
  foreach(int width in new[]{720,1280,1920,2560,3840}){
   s.W=width;s.H=1080;
   foreach(int side in new[]{-1,1}){
    s.Enter(side,.5,100,true);s.Motion(f,side*(width+1),0,1000);
    Verify(s.BackEdge==side&&!s.Due(2999)&&s.Due(3000),"edge at width "+width);
    s.Exit();
   }
  }
  string host="10.20.30.40",target=host+":45678",line=target+"\tTCP\tConnected\tlocalhost\thdc\n";
  Verify(Cable.SelectEndpoint(host,line)==target,"paired service endpoint");
  Verify(Cable.SelectEndpoint(host,"foo USB Connected\n"+line)==target,"ignore unrelated USB");
  Verify(Cable.SelectEndpoint(host,line.Replace("Connected","Offline"))=="","ignore offline target");
  Verify(Cable.SelectEndpoint(host,line.Replace("TCP","USB"))=="","require TCP");
  Verify(Cable.SelectEndpoint(host,line+line.Replace("45678","45679"))=="","reject ambiguity");
  Verify(Cable.SelectEndpoint(host,line.Replace("40:","41:"))=="","reject different hotspot client");
  Verify(Cable.SelectEndpoint(host,line.Replace("45678","45678;"))=="","reject malformed target");
  s.SawRadio(50000);
  Verify(s.RecentRadio(52999)&&!s.RecentRadio(53000),"keep keyboard during grace");
  string paired=new string('A',64);
  Verify(!Recovery.MayTry(false,false,paired,0),"recovery is opt in");
  Verify(!Recovery.MayTry(true,true,paired,0),"leave active connection alone");
  Verify(!Recovery.MayTry(true,false,"",0),"require bound device");
  Verify(Recovery.MayTry(true,false,paired,3)&&!Recovery.MayTry(true,false,paired,4),"bounded reconnect");
  Verify(Recovery.Delay(0)>ShortGap.Timeout&&Recovery.Delay(3)>Recovery.Delay(1),"backoff");
  var pace=new MotionPace();
  Verify(MotionPace.Position(23,5)=="uinput -M -m 23 5","absolute movement");
  Verify(MotionPace.Position(0,0)=="uinput -M -m 0 0","corner");
  Verify(!MotionPace.Position(507,1).Contains("--trace"),"no replay");
  Verify(pace.Interval==26&&MotionPace.Limit==10,"start limited");
  for(int i=0;i<20;i++)pace.Ack(630,true);
  Verify(pace.Interval>=60&&pace.Interval<=85,"slow down under load");
  for(int i=0;i<80;i++)pace.Ack(245,false);
  Verify(pace.Interval==26,"recover after stalls");
  pace.Reset();
  Verify(pace.Interval==26,"reset motion pacing");
  Verify(Recovery.Window(true)==43000&&Recovery.Window(false)==10000,"BLE recovery while hotspot configured");
  using(var link=new Cable(true))Verify(link.Exercise(),"wireless queue ordering");
  using(var link=new Cable(false))Verify(link.Exercise(),"USB queue ordering");
  Console.WriteLine("PASS "+ok);
 }
}
namespace CrossMouse {
sealed partial class Cable {
 internal sealed class Sink:IInputSink {
  public string Last="";
  public void Write(string s){Last=s;}
 }
 internal bool Exercise(){
  var sink=new Sink();Wanted=Ready=measured=true;pulse=Clock.Ms;
  for(int i=0;i<1000;i++)Move(1,0,i,500,0,0);
  if(!Dispatch(sink)||sink.Last!="M 1 -M -m 999 500"||q.Count!=0)throw new Exception("coalescing");
  for(int r=1;r<10;r++){
   Move(1,0,999+r,500,0,0);
   if(!Dispatch(sink)||sink.Last.Contains("--trace"))throw new Exception("replay");
  }
  Move(1,0,1009,500,0,0);
  if(Dispatch(sink))throw new Exception("overflow");
  for(int i=10;i>0;i--)Line("EWM"+i+":0#");
  if(!Dispatch(sink)||sink.Last!="M 11 -M -m 1009 500")throw new Exception("out of order");
  Move(0,0,1009,500,1,0);
  if(Dispatch(sink))throw new Exception("click barrier");
  Line("EWM11:0#");
  if(!Dispatch(sink)||!sink.Last.EndsWith(" -d 0"))throw new Exception("down");
  Move(0,0,1009,500,0,0);
  if(Dispatch(sink))throw new Exception("release barrier");
  Line("EWM12:0#");
  if(!Dispatch(sink)||!sink.Last.EndsWith(" -u 0"))throw new Exception("up");
  Line("EWM13:0#");
  if(Busy||failed||Success!=13)throw new Exception("stuck");
  // Key reports must follow the pointer and gate later motion until acknowledged.
  if(!Tap(4,1)||!Tap(5,0)||!Dispatch(sink)||!sink.Last.StartsWith("K 14 -K"))throw new Exception("key batch");
  Move(1,0,1010,500,0,0);
  if(Dispatch(sink))throw new Exception("key barrier");
  Line("EWM14:0#");
  if(!Dispatch(sink)||sink.Last!="M 15 -M -m 1010 500")throw new Exception("resume");
  Line("EWM15:0#");
  if(AcceptedKeys!=2||Busy||failed)return false;
  // An older in-flight position must finish first. A waiting tap consumes
  // exactly one more command regardless of motion pacing.
  Move(0,0,108,202,0,0);
  if(Dispatch(sink,false)||!Dispatch(sink))throw new Exception("motion budget");
  Move(0,0,110,204,0,0);Move(0,0,110,204,1,0);Move(0,0,110,204,0,0);
  if(q.Count!=2||Dispatch(sink))throw new Exception("queued tap");
  Line("EWM16:0#");
  if(!Dispatch(sink,false)||sink.Last!="M 17 -M -m 110 204 -c 0"||q.Count!=0||held!=0)throw new Exception("tap");
  Move(0,0,114,207,2,0);
  if(Dispatch(sink))throw new Exception("tap barrier");
  Line("EWM17:0#");
  if(!Dispatch(sink,false)||!sink.Last.EndsWith(" -d 1"))throw new Exception("no waiting for up");
  Move(1,0,115,207,2,0);
  if(Dispatch(sink))throw new Exception("wait for down");
  Line("EWM18:0#");
  for(int i=0;i<4;i++){
   Move(1,0,116+i,207,2,0);
   if(!Dispatch(sink)||!sink.Last.EndsWith("-M -m "+(116+i)+" 207"))throw new Exception("drag");
  }
  Move(1,0,120,207,2,0);Move(0,0,121,207,0,0);
  if(Dispatch(sink)||q.Count!=2)throw new Exception("bounded drag");
  Line("EWM22:0#");
  if(!Dispatch(sink)||!sink.Last.EndsWith("-M -m 120 207")||Dispatch(sink))throw new Exception("final drag point");
  Line("EWM19:0# EWM21:0# EWM23:0#");
  if(Dispatch(sink))throw new Exception("up after last drag ack");
  Line("EWM20:0#");
  if(!Dispatch(sink,false)||!sink.Last.EndsWith(" -u 1"))throw new Exception("drag up");
  Line("EWM24:0#");
  Move(0,0,110,204,4,0);Move(0,0,111,204,0,0);
  if(!Dispatch(sink)||!sink.Last.EndsWith(" -d 2"))throw new Exception("moved click");
  Line("EWM25:0#");
  if(!Dispatch(sink)||!sink.Last.EndsWith(" -u 2"))throw new Exception("moved click up");
  Line("EWM26:0#");
  Move(0,0,110,204,1,0);Move(0,0,110,204,0,0);
  var up=q.Last.Value;up.Since+=200;q.Last.Value=up;
  if(!Dispatch(sink)||!sink.Last.EndsWith(" -d 0"))throw new Exception("hold");
  Line("EWM27:0#");Release();
  if(!Dispatch(sink,false)||!sink.Last.EndsWith(" -u 0"))throw new Exception("cancel");
  Line("EWM28:0#");
  Move(0,0,112,203,0,0);Tap(5,1);Move(0,0,114,206,0,1);
  if(!Dispatch(sink)||!sink.Last.EndsWith("-m 112 203")||Dispatch(sink))throw new Exception("before key");
  Line("EWM29:0#");
  if(!Dispatch(sink,false)||!sink.Last.StartsWith("K 30 ")||Dispatch(sink,false))throw new Exception("before scroll");
  Line("EWM30:0#");
  if(!Dispatch(sink,false)||!sink.Last.EndsWith("-m 114 206 -s -1"))throw new Exception("wheel");
  Line("EWM31:0#");
  if(AcceptedKeys!=3||Busy||failed||held!=0)return false;
  int dx,dy;
  Move(0,0,300,300,0,0);
  if(!Dispatch(sink)||FinishMotion(Clock.Ms,out dx,out dy))throw new Exception("drain inflight");
  Move(6,3,306,303,0,0);Move(2,1,308,304,0,0);
  if(Dispatch(sink))throw new Exception("pipe refilled");
  Line("EWM32:0#");
  if(!FinishMotion(Clock.Ms,out dx,out dy)||dx!=8||dy!=4)throw new Exception("last delta");
  Release();
  Move(0,0,400,400,0,0);
  if(!Dispatch(sink)||FinishMotion(Clock.Ms,out dx,out dy))throw new Exception("next session");
  Move(0,0,403,404,1,0);
  Line("EWM33:0#");
  if(FinishMotion(Clock.Ms,out dx,out dy)||!Dispatch(sink))throw new Exception("split drag");
  Line("EWM34:0#");
  if(FinishMotion(Clock.Ms,out dx,out dy))throw new Exception("held button");
  Move(1,1,404,405,1,0);
  if(!Dispatch(sink))throw new Exception("drag wait");
  Release();
  if(Dispatch(sink))throw new Exception("forced up must wait");
  Line("EWM35:0#");
  if(!Dispatch(sink)||!sink.Last.EndsWith(" -u 0"))throw new Exception("forced release");
  Line("EWM36:0#");
  Tap(4,0);
  if(FinishMotion(Clock.Ms,out dx,out dy)||!Dispatch(sink)||FinishMotion(Clock.Ms,out dx,out dy))throw new Exception("split key");
  Line("EWM37:0#");
  Move(0,0,408,409,0,0);Dispatch(sink);FinishMotion(Clock.Ms,out dx,out dy);
  Move(0,0,410,410,0,0);ContinueMotion();
  if(!Dispatch(sink))throw new Exception("cancel drain when BLE vanishes");
  Line("EWM38:0# EWM39:0#");
  Move(0,0,300,100,1,0);Move(3,2,303,102,1,0);Move(0,0,303,102,0,0);
  if(q.Count!=2||!Dispatch(sink)||!sink.Last.EndsWith("-m 300 100 -d 0"))throw new Exception("drag start");
  Line("EWM40:0#");
  if(!Dispatch(sink,false)||!sink.Last.EndsWith("-m 303 102 -u 0"))throw new Exception("single drag end");
  Line("EWM41:0#");
  Move(0,0,200,200,1,0);Move(2,1,202,201,1,0);Move(-2,-1,200,200,1,0);Move(0,0,200,200,0,0);
  if(!Dispatch(sink)||!sink.Last.EndsWith("-d 0"))throw new Exception("drag must not become a click");
  Line("EWM42:0#");
  if(!Dispatch(sink)||!sink.Last.EndsWith("-u 0"))throw new Exception("drag returned to start");
  Line("EWM43:0#");
  return AcceptedKeys==4&&!Busy&&!failed&&held==0;
 }
}
}
