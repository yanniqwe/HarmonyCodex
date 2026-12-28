using System;
using System.Threading;
using System.Collections.Generic;
namespace CrossMouse{
sealed partial class Cable{
 sealed class MockSink:IInputSink{
  public List<string> log=new List<string>();
  public void Write(string line){log.Add(line);}
  public void Complete(Cable c){
   string s=log[log.Count-1];c.Line("EWM"+s.Split(' ')[1]+":0#");
  }
 }
 sealed class MockPipe:IMotionPipe{
  public bool available=true,refuse;
  public int seq,x,y,n;
  public bool Matches(int w,int h){return available&&w==2880&&h==1800;}
  public bool Submit(int id,int a,int b){if(refuse)return false;n++;seq=id;x=a;y=b;return true;}
  public void Dispose(){}
 }
 static int passes;
 static void Check(bool b,string title){if(!b)throw new Exception(title);passes++;}
 static void Main(string[] args){
  foreach(bool wifi in new bool[]{true,false}){
   var c=new Cable(wifi);var m=new MockPipe();var s=new MockSink();
   c.Width=2880;c.Height=1800;c.PreferFast=true;c.rapid=m;c.Wanted=c.Ready=c.measured=true;c.pulse=Clock.Ms;
   c.Move(1,0,1,77,0,0);Check(c.Dispatch(s,false)&&m.x==1&&s.log.Count==0,"immediate");
   for(int i=2;i<=2500;i++)c.Move(1,0,i,77,0,0);
   Check(c.q.Count==1&&!c.Dispatch(s)&&m.n==1&&c.Busy,"one outstanding");
   c.FastDone(m.seq+1,true);Check(!c.Dispatch(s),"spurious acknowledgement");
   c.FastDone(m.seq,true);
   Check(c.Dispatch(s,false)&&m.x==2500&&m.n==2&&s.log.Count==0,"latest target");
   c.Move(0,0,2500,77,1,0);c.Move(0,0,2500,77,0,0);
   Check(!c.Dispatch(s),"click must wait");c.FastDone(m.seq,true);
   Check(c.Dispatch(s)&&s.log[0].EndsWith("-c 0"),"strict tap");
   c.Move(1,0,2501,77,0,0);
   Check(!c.Dispatch(s),"motion blocked by tap");s.Complete(c);
   Check(c.Dispatch(s,false)&&m.x==2501,"resume after click");
   Check(c.Tap(4,0)&&!c.Dispatch(s),"key behind motion");
   c.FastDone(m.seq,true);Check(c.Dispatch(s)&&s.log[1].StartsWith("K "),"ordered key");
   c.Move(0,0,2501,77,1,0);Check(!c.Dispatch(s),"drag behind key");s.Complete(c);
   Check(c.Dispatch(s)&&s.log[2].EndsWith("-d 0"),"down");s.Complete(c);
   c.Move(1,0,2502,77,1,0);Check(c.Dispatch(s)&&s.log.Count==4&&m.n==3,"held");s.Complete(c);
   c.Move(0,0,2502,77,0,0);Check(c.Dispatch(s)&&s.log[4].EndsWith("-u 0"),"up");s.Complete(c);
   c.Move(0,0,2502,77,0,1);Check(c.Dispatch(s)&&s.log[5].EndsWith("-s -1"),"wheel");s.Complete(c);
   c.Move(1,0,2503,77,0,0);Check(c.Dispatch(s)&&m.n==4,"free motion again");
   m.available=false;c.FastDone(m.seq,false);Check(!c.Busy&&c.Fresh&&!c.failed&&c.rapidDrops==1,"graceful fallback");
   c.Move(1,0,2504,77,0,0);Check(c.Dispatch(s)&&s.log.Count==7,"legacy fallback");
   m.available=true;c.Move(1,0,2505,77,0,0);Check(!c.Dispatch(s),"legacy drains");s.Complete(c);
   Check(c.Dispatch(s)&&m.x==2505,"back to fast");
   c.Move(1,0,2506,77,0,0);c.Release();c.FastDone(m.seq,true);
   Check(!c.Busy&&!c.Dispatch(s),"no replay on return");
   m.refuse=true;c.Move(1,0,2507,77,0,0);Check(c.Dispatch(s)&&s.log.Count==8&&c.rapidSeq==0,"write refusal");s.Complete(c);
   Check(!c.failed&&!c.Busy&&c.AcceptedKeys==1,"clean");
  }
  Console.WriteLine("PASS "+passes+" motion assertions");
 }
}
}
