using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using System.Diagnostics;

namespace CrossMouse {
sealed class Hold {
 int side,distance,events;long start,last;
 public void Clear(){side=distance=events=0;last=start=0;}
 public bool Push(int edge,int dx,int dy,long now,int delay) {
  if(edge==0){Clear();return false;}
  if(edge!=side||now-last>460){Clear();side=edge;}
  int force=dx*edge;
  if(force<=0){if(force < -7)Clear();return false;}
  if(force*4<Math.Abs(dy))return false;
  if(events++==0)start=now;
  distance+=Math.Min(force,60);last=now;
  return events>=6&&distance>=65&&now-start>=delay;
 }
 public int Progress(long now,int delay){return events<2||now-last>460?0:(int)Math.Min(100,(last-start)*100/Math.Max(1,delay));}
}
sealed class Transfer {
 internal readonly Hold go=new Hold();
 long lastOnline=-1,radioAt=-1;
 // Avoid a mouse-only entry on a momentary outage when the user needs the keyboard.
 internal void SawRadio(long now){radioAt=now;}
 internal bool RecentRadio(long now){return radioAt>=0&&now-radioAt<ShortGap.Timeout;}
 internal bool TrackEntry(bool enabled,bool online,long now){
  if(!enabled){lastOnline=-1;go.Clear();return false;}
  if(lastOnline>=0&&now-lastOnline>=ShortGap.Timeout){go.Clear();lastOnline=-1;}
  if(online)lastOnline=now;
  return lastOnline>=0;
 }
 // Never trigger from a timer. The user still has to be pushing outwards
 // when a working transport has become available again.
 internal bool TryEntry(int edge,int dx,int dy,long now,bool safe,bool online){
  return TrackEntry(true,online,now)&&Edge(edge,dx,dy,now,safe)&&online;
 }
 internal void DuringGap(int message,int dx){
  if(message==0x200){
   if(BackEdge!=0&&dx*BackEdge<0)ResetReturn();
  }else if(message>=0x201&&message<=0x20e)ResetReturn();
 }
 internal int BackEdge;
 internal int ReturnDelay=2000;
 long edgeAt,arrival;
 internal void ResetReturn(){BackEdge=0;edgeAt=0;}
 internal int ReturnPercent(long now){
  return BackEdge==0?0:(int)Math.Max(0,Math.Min(100,100*(now-edgeAt)/ReturnDelay));
 }
 internal bool Due(long now){
  return Remote&&Mask==0&&BackEdge!=0&&now-edgeAt>=ReturnDelay;
 }
 void ObserveEdge(int travel,long now){
  if(Mask!=0){ResetReturn();return;}
  // Two different boundaries for entering and leaving absorb hand jitter.
  if((BackEdge<0&&X>=9)||(BackEdge>0&&X<W-9))ResetReturn();
  if(BackEdge!=0)return;
  int edge=X<=2?-1:X>=W-3?1:0;
  // A new outward movement is required. Landing at the entry point
  // or resting after a drag does not start a return.
  if(edge==0||travel*edge<=0||now-arrival<450)return;
  BackEdge=edge;edgeAt=now;
 }
 internal int Side, X, Y, W=1920,H=1080,Mask;
 internal int Delay=1600, Mode=0;
 internal double Speed=1;
 internal bool Remote,Relative;
 internal long Last;
 double rx,ry;
 internal bool Edge(int edge,int dx,int dy,long now,bool safe) {
  if(Remote||!safe||(Mode!=0&&edge!=Mode)){go.Clear();return false;}
  return go.Push(edge,dx,dy,now,Delay);
 }
 internal void Enter(int edge,double frac,long now,bool relative){
  Side=edge;Relative=relative;Remote=true;Mask=0;
  Last=now;X=edge==-1?W-9:8;Y=Bound((int)Math.Round((H-1)*frac),H);
  rx=ry=0;arrival=now;ResetReturn();go.Clear();
 }
 static int Bound(int n,int max){return Math.Max(0,Math.Min(n,max-1));}
 internal bool Motion(IMouseLink link,int dx,int dy,long now){
  Last=now;
  rx+=dx*Speed;ry+=dy*Speed;
  int mx=(int)rx,my=(int)ry;rx-=mx;ry-=my;
  X=Bound(X+mx,W);Y=Bound(Y+my,H);
  ObserveEdge(mx,now);
  if(Due(now))return true;
  if(mx!=0||my!=0)link.Move(mx,my,X,Y,Mask,0);
  return false;
 }
 internal void Button(IMouseLink link,int bit,bool down,int wheel,long now){
  ResetReturn();Last=now;
  if(bit!=0){if(down)Mask|=bit;else Mask&=~bit;}
  link.Move(0,0,X,Y,Mask,wheel);
 }
 internal void Exit(){Remote=false;Mask=0;go.Clear();ResetReturn();}
}
sealed class ShortGap {
 public const int Timeout=3000;
 public bool Active{get;private set;}
 public long Began{get;private set;}
 public int Step(bool ok,long now){
  if(!Active){if(ok)return 0;Active=true;Began=now;return 1;}
  if(now-Began>=Timeout){Active=false;return -1;}
  if(!ok)return 2;
  Active=false;return 3;
 }
 public void Clear(){Active=false;}
}
sealed class Engine:NativeWindow,IDisposable {
 [StructLayout(LayoutKind.Sequential)]struct RID {public ushort page,usage;public uint flags;public IntPtr hwnd;}
 [StructLayout(LayoutKind.Sequential)]struct MS {public Point pt;public uint data,flags,time;public IntPtr extra;}
 [StructLayout(LayoutKind.Sequential)]struct R {public int L,T,Ri,B;}
 delegate IntPtr MouseProc(int code,IntPtr msg,IntPtr data);
 [DllImport("user32.dll")]static extern bool RegisterRawInputDevices(RID[] devices,uint n,uint size);
 [DllImport("user32.dll")]static extern uint GetRawInputData(IntPtr h,uint cmd,IntPtr data,ref uint size,uint header);
 [DllImport("user32.dll")]static extern bool GetCursorPos(out Point p);
 [DllImport("user32.dll")]static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")]static extern short GetAsyncKeyState(int code);
 [DllImport("user32.dll")]static extern bool GetClipCursor(out R r);
 [DllImport("user32.dll")]static extern IntPtr MonitorFromPoint(Point p,uint flags);
 [DllImport("user32.dll")]static extern IntPtr SetWindowsHookEx(int type,MouseProc proc,IntPtr module,uint thread);
 [DllImport("user32.dll")]static extern bool UnhookWindowsHookEx(IntPtr h);
 [DllImport("user32.dll")]static extern IntPtr CallNextHookEx(IntPtr h,int code,IntPtr msg,IntPtr data);
 [DllImport("user32.dll")]static extern bool RegisterHotKey(IntPtr h,int id,uint mod,uint vk);
 [DllImport("user32.dll")]static extern bool UnregisterHotKey(IntPtr h,int id);
 [DllImport("user32.dll")]static extern bool PostMessage(IntPtr h,int msg,IntPtr wp,IntPtr lp);
 [DllImport("kernel32.dll")]static extern IntPtr GetModuleHandle(string s);
 [DllImport("user32.dll")]static extern bool GetCursorInfo(ref CI info);
 [StructLayout(LayoutKind.Sequential)]struct CI {public int size,flags;public IntPtr cursor;public Point pos;}
 readonly IntPtr raw=Marshal.AllocHGlobal(512);
 readonly MouseProc proc;
 IntPtr hook;
 Point anchor;
 Rectangle screen;
 long cooldown;
 bool returning,hot;
 CursorCover cover;
 EdgeBar bar;
 Rectangle pending;
 public readonly Transfer State=new Transfer();
 public bool Enabled=true;
 public bool RawOK;
 public IMouseLink Link;
 public Action<string> Note=delegate{};
 public Action Change=delegate{};
 public bool UseKeyboard=true,AllowHotKeys;
 public bool KeyboardLive{get{return keys!=null&&keys.Sending;}}
 KeyboardWindow keys;
 long sentAt,entered;
 int baseline;
 int aligned;

 void BeginKeys(){
  if(!UseKeyboard||KeyboardLive||(Link==Hot&&!AllowHotKeys))return;
  Radio b=Link as Radio;Cable c=(Link==Hot?Hot:null);
  if(c==null&&(b==null||!b.HasKeyboard))return;
  if(keys==null)keys=new KeyboardWindow();
  keys.EnsurePath=()=>UpdatePath(Clock.Ms);
  keys.TransferText=ClipboardAction;
  bool ok=keys.Begin(b,c,()=>RequestReturn());
  Note(ok?"Keyboard routed":"Keyboard focus unavailable");
 }
 public int Candidate;
 readonly ShortGap gap=new ShortGap();
 public Cable Hot,Spare;
 public Radio Primary;
 public Action<bool> ClipboardAction;
 readonly Handoff handoff=new Handoff();
 long bleHold,focusRetry;
 bool routedWifi;
 public bool WifiMoving{get{return State.Remote&&Hot!=null&&Link==Hot&&Hot.Fresh;}}
 public bool Reconnecting{get{return gap.Active;}}
 bool Fits(Cable c){return c!=null&&c.Fresh&&State.W==c.Width&&State.H==c.Height;}
 public bool UsingUsb{get{return WifiMoving&&!Hot.Wifi;}}
 bool UpdatePath(long now){
  if(!State.Remote||!Enabled||returning)return false;
  if(Link!=Primary&&Link!=Hot)return Available;
  bool isWifi=Link==Hot;
  bool radioOk=Primary!=null&&Primary.Online&&(!KeyboardLive||Primary.HasKeyboard)&&now>=bleHold;
  bool swap=!Fits(Hot)&&Fits(Spare);
  bool wifiOk=swap||Fits(Hot);
  bool heldInput=State.Mask!=0||(keys!=null&&keys.Held);
  bool busy=isWifi&&wifiOk&&(heldInput||Hot.Busy);
  var choice=handoff.Choose(isWifi,radioOk,wifiOk,busy,now);
  int carryX=0,carryY=0;
  if(isWifi&&Hot!=null){
   if(!swap&&radioOk&&wifiOk&&busy&&!heldInput&&handoff.Stable(now)){
    if(Hot.FinishMotion(now,out carryX,out carryY))choice=Route.Bluetooth;
   }else Hot.ContinueMotion();
  }
  if(choice==Route.None)return false;
  bool toWifi=choice==Route.Hotspot;
  bool reset=!toWifi&&Primary.Generation!=generation;
  if(toWifi!=isWifi||gap.Active||reset||(swap&&toWifi)){
   if(swap&&toWifi){
    Cable previous=Hot;Hot=Spare;Spare=previous;
    if(previous!=null)previous.Release();
   }
   if(isWifi&&!toWifi)Hot.Release();
   if(!isWifi&&Primary!=null){Primary.busy=false;Primary.Release();}
   if(toWifi){
    Link=Hot;routedWifi=true;Note(Hot.Wifi?"Hotspot took over":"USB took over");
   }else{
    Link=Primary;generation=Primary.Generation;Primary.busy=true;Primary.Release();
    if(carryX!=0||carryY!=0)Primary.Move(carryX,carryY,State.X,State.Y,0,0);
    Note(isWifi?"Bluetooth resumed from backup":"Bluetooth resumed");
   }
   gap.Clear();sentAt=0;State.Last=now;State.Mask=0;
   if(KeyboardLive){
    if(toWifi&&!AllowHotKeys)keys.End();
    else keys.RouteTo(toWifi?null:Primary,toWifi?Hot:null);
   }
  }
  return Available;
 }
 int generation;
 bool Available{get{return Enabled&&Link!=null&&(Link==Hot?Hot.Fresh&&(!State.Remote||(State.W==Hot.Width&&State.H==Hot.Height)):Link.Online);}}
 bool waitingAtEdge;
 bool TrackEntry(long now){return State.TrackEntry(Enabled,Available,now);}
 public Engine(){
  proc=Low;
  CreateHandle(new CreateParams{Caption="CrossMouseControl",Parent=new IntPtr(-3)});
  RID[] ds={new RID{page=1,usage=2,flags=0x100,hwnd=Handle}};
  RawOK=RegisterRawInputDevices(ds,1,(uint)Marshal.SizeOf(typeof(RID)));
  RegisterHotKey(Handle,32,0x4003,0x24);
 }
 static bool Down(int key){return (GetAsyncKeyState(key)&0x8000)!=0;}
 static bool Safe(){
  if(Down(1)||Down(2)||Down(4)||Down(5)||Down(6)||Down(0x11)||Down(0x12)||Down(0x5b)||Down(0x5c))return false;
  var ci=new CI{size=Marshal.SizeOf(typeof(CI))};if(!GetCursorInfo(ref ci)||(ci.flags&1)==0)return false;
  R r;if(GetClipCursor(out r)){var d=SystemInformation.VirtualScreen;if(r.L>d.Left||r.Ri<d.Right||r.T>d.Top||r.B<d.Bottom)return false;}
  return true;
 }
 protected override void WndProc(ref Message m){
  try{
   if(m.Msg==0xFF&&!State.Remote&&Clock.Ms>cooldown&&TrackEntry(Clock.Ms)){
    uint size=512,h=(uint)(8+IntPtr.Size*2);
    uint len=GetRawInputData(m.LParam,0x10000003,raw,ref size,h);
    if(len>=h+24&&len<=512&&Marshal.ReadInt32(raw)==0){
     int off=(int)h;
     if((Marshal.ReadInt16(raw,off)&1)==0){
      int dx=Marshal.ReadInt32(raw,off+12),dy=Marshal.ReadInt32(raw,off+16);
      if(Marshal.ReadInt16(raw,off+4)!=0)State.go.Clear();
      else if(dx!=0||dy!=0)Local(dx,dy);
     }
    }
   }else if(m.Msg==0x8052){Return(true);return;}
   else if(m.Msg==0x312||m.Msg==0x8051||m.Msg==0x8053){Return(true,m.Msg==0x8053);return;}
  }catch{Return(true);}
  base.WndProc(ref m);
 }
 void Local(int dx,int dy){
  Point p;
  if(!GetCursorPos(out p)){State.go.Clear();return;}
  var rc=Screen.FromPoint(p).Bounds;
  int edge=p.X<=rc.Left+1?-1:p.X>=rc.Right-2?1:0;
  if(edge==0||MonitorFromPoint(new Point(edge<0?rc.Left-1:rc.Right,p.Y),0)!=IntPtr.Zero){
   State.go.Clear();return;
  }
  Candidate=edge;pending=rc;
  if(State.TryEntry(edge,dx,dy,Clock.Ms,Safe(),Available))Enter(edge,p,rc);
 }
 void Enter(int edge,Point p,Rectangle rc){
  if(!Available||!Safe())return;
  if(waitingAtEdge)Note("Continued edge push after reconnect");waitingAtEdge=false;
  State.go.Clear();screen=rc;if(bar!=null)bar.Hide();
  double frac=(p.Y-rc.Top)/(double)Math.Max(1,rc.Height-1);
  if(cover==null)cover=new CursorCover();
  anchor=new Point(rc.Left+rc.Width/2,rc.Top+rc.Height/2);
  hot=RegisterHotKey(Handle,33,0x4000,0x77);
  if(!hot&&Down(0x77))return;
  hook=SetWindowsHookEx(14,proc,GetModuleHandle(null),0);
  if(hook==IntPtr.Zero){if(hot)UnregisterHotKey(Handle,33);hot=false;Note("无法接管鼠标");cooldown=Clock.Ms+1500;return;}
  cover.Place(anchor);
  if(!SetCursorPos(anchor.X,anchor.Y)){Return(true);SetCursorPos(p.X,p.Y);return;}
  NormalReturn=false;State.Enter(edge,frac,Clock.Ms,Link is Radio);
  // Move inwards from the adjoining edge. Horizontal alignment only for HID.
  entered=Clock.Ms;sentAt=0;handoff.Clear();bleHold=0;focusRetry=0;
  routedWifi=Link==Hot;baseline=Primary==null?0:Primary.Delivered;
  Note(routedWifi?(Hot.Wifi?"Entered over hotspot":"Entered over USB"):"Entered tablet");
  if(State.Relative){
   var b=(Radio)Link;baseline=b.Delivered;b.busy=true;generation=b.Generation;
   if(aligned!=edge){Link.Move(-edge*1016,0,State.X,State.Y,0,0);}
   Link.Move(edge*12,0,State.X,State.Y,0,0);aligned=0;
  }else Link.Move(0,0,State.X,State.Y,0,0);
  BeginKeys();Change();
 }
 void RequestReturn(bool edge=false){
  if(!returning){returning=true;PostMessage(Handle,edge?0x8053:0x8051,IntPtr.Zero,IntPtr.Zero);}
 }
 IntPtr Low(int code,IntPtr msg,IntPtr data){
  if(code<0||!State.Remote)return CallNextHookEx(hook,code,msg,data);
  try{
   if(returning)return new IntPtr(1);
   if(!UpdatePath(Clock.Ms)){
    int m=msg.ToInt32();if(m==0x20b)RequestReturn();
    if(State.BackEdge!=0)State.DuringGap(m,m==0x200?((MS)Marshal.PtrToStructure(data,typeof(MS))).pt.X-anchor.X:0);
    return new IntPtr(1);
   }
   MS ev=(MS)Marshal.PtrToStructure(data,typeof(MS));
   if((ev.flags&1)!=0)return CallNextHookEx(hook,code,msg,data);
   int what=msg.ToInt32();long now=Clock.Ms;
   if(what==0x200){
    int dx=ev.pt.X-anchor.X,dy=ev.pt.Y-anchor.Y;
    if(dx!=0||dy!=0){
     if(sentAt==0)sentAt=now;
     if(State.Motion(Link,dx,dy,now)){aligned=-State.BackEdge;RequestReturn(true);}
    }
   }else if(what>=0x201&&what<=0x208){
    if(keys!=null)keys.CancelSolo();
    int a=what-0x201;State.Button(Link,1<<(a/3),a%3!=1,0,now);
   }else if(what==0x20a){
    int w=(short)(ev.data>>16);
    if(w!=0)State.Button(Link,0,false,Math.Sign(w)*Math.Max(1,Math.Abs(w)/120),now);
   }else if(what==0x20b)RequestReturn();
  }catch{PostMessage(Handle,0x8052,IntPtr.Zero,IntPtr.Zero);}
  return new IntPtr(1);
 }
 public void Check(){
  if(!State.Remote){
   long tick=Clock.Ms;
   int n=TrackEntry(tick)?State.go.Progress(tick,State.Delay):0;
   if(n>0&&!Safe()){State.go.Clear();n=0;}
   if(n==0)waitingAtEdge=false;
   if(n>=22){
    bool missing=!Available;
    if(missing&&!waitingAtEdge){Note("Edge push retained during link gap");waitingAtEdge=true;}
    if(bar==null)bar=new EdgeBar();bar.UpdateEdge(pending,Candidate,n,missing);
   }else if(bar!=null&&bar.Visible)bar.Hide();
   return;
  }
  Point p;
  long now=Clock.Ms;
  if(Enabled&&Down(0x77)){Return(true);return;}
  if(!Enabled||!GetCursorPos(out p)||Math.Abs(p.X-anchor.X)>3||Math.Abs(p.Y-anchor.Y)>3){Return(true);return;}
  if(State.Due(now)){aligned=-State.BackEdge;Return(true,true);return;}
  if(Link==Primary&&sentAt!=0&&now-sentAt>550&&now-State.Last<150&&now-Primary.LastPacket>500){
   Note("Bluetooth stalled");bleHold=now+800;sentAt=0;
  }
  if(!UpdatePath(now)){
   if(returning||Link!=Primary&&Link!=Hot){Return(true);return;}
   int result=gap.Step(false,now);
   if(result==1){
    Note("Waiting for either input link");State.Mask=0;sentAt=0;
    if(keys!=null)keys.Freeze(true);
   }
   if(result<0){Note("Both input links unavailable, releasing PC");Return(true);return;}
   if(State.BackEdge!=0){
    if(bar==null)bar=new EdgeBar();bar.UpdateEdge(screen,-State.BackEdge,State.ReturnPercent(now),true);
   }else if(bar!=null&&bar.Visible)bar.Hide();
   return;
  }
  if(UseKeyboard&&!KeyboardLive&&(Link==Hot&&AllowHotKeys||Link==Primary&&Primary.HasKeyboard)&&now-focusRetry>1200&&now-State.Last<250){
   if(keys==null||keys.CanResume){focusRetry=now;BeginKeys();}
  }
  if(State.BackEdge!=0){
   if(bar==null)bar=new EdgeBar();
   bar.UpdateEdge(screen,-State.BackEdge,State.ReturnPercent(now));
  }else if(bar!=null&&bar.Visible)bar.Hide();
  if(!Available||Clock.Ms-Math.Max(State.Last,keys==null?0:keys.Last)>60000)Return(true);
 }
 public bool NormalReturn{get;private set;}
 public void Return(bool place,bool intentional=false){
  if(State.Remote)NormalReturn=intentional;
  bool active=State.Remote;
  if(active&&State.BackEdge!=0&&State.Due(Clock.Ms))Note("Tablet edge dwell "+(State.BackEdge<0?"left":"right")+" completed");
  if(bar!=null&&bar.Visible)bar.Hide();
  if(Hot!=null&&routedWifi)Hot.Release();handoff.Clear();
  gap.Clear();State.Exit();returning=waitingAtEdge=false;
  if(hook!=IntPtr.Zero){UnhookWindowsHookEx(hook);hook=IntPtr.Zero;}
  if(hot){UnregisterHotKey(Handle,33);hot=false;}
  if(cover!=null&&cover.Visible)cover.Hide();
  if(active){
   if(keys!=null)keys.End();
   if(Primary!=null)Primary.busy=false;
   Note("Returned "+(Clock.Ms-entered)+" ms"+(routedWifi?(Hot.Wifi?", hotspot used":", USB used"):""));
   if(Link!=null)Link.Release();
   if(place){
    int yy=screen.Top+(int)Math.Round(State.Y*(screen.Height-1.0)/(State.H-1));
    SetCursorPos((aligned==0?State.Side:aligned)<0?screen.Left+24:screen.Right-25,yy);
   }
   cooldown=Clock.Ms+950;Change();
  }
 }
 public void Dispose(){
  Return(true);UnregisterHotKey(Handle,32);
  RID[] ds={new RID{page=1,usage=2,flags=1,hwnd=IntPtr.Zero}};
  RegisterRawInputDevices(ds,1,(uint)Marshal.SizeOf(typeof(RID)));
  if(keys!=null)keys.Dispose();if(cover!=null)cover.Dispose();if(bar!=null)bar.Dispose();DestroyHandle();Marshal.FreeHGlobal(raw);
 }
}
sealed class EdgeBar:Form {
 int progress;bool reconnecting;
 public EdgeBar(){DoubleBuffered=true;ShowInTaskbar=false;TopMost=true;StartPosition=FormStartPosition.Manual;FormBorderStyle=FormBorderStyle.None;Opacity=.86;BackColor=Color.FromArgb(36,61,79);}
 protected override bool ShowWithoutActivation{get{return true;}}
 protected override CreateParams CreateParams{get{var c=base.CreateParams;c.ExStyle|=0x080000A0;return c;}}
 public void UpdateEdge(Rectangle screen,int side,int n,bool waiting=false){
  reconnecting=waiting;
  var h=Math.Max(110,screen.Height/6);var w=Math.Max(4,h/40);
  var b=new Rectangle(side<0?screen.Left:screen.Right-w,screen.Top+(screen.Height-h)/2,w,h);
  if(Bounds!=b)Bounds=b;
  progress=n;if(!Visible)Show();Invalidate();
 }
 protected override void OnPaint(PaintEventArgs e){
  int h=Height*progress/100;using(var a=new SolidBrush(reconnecting?Color.FromArgb(255,186,69):Color.FromArgb(56,235,201)))e.Graphics.FillRectangle(a,0,(Height-h)/2,Width,h);
 }
}
sealed class CursorCover:Form {
 public CursorCover(){ShowInTaskbar=false;TopMost=true;StartPosition=FormStartPosition.Manual;FormBorderStyle=FormBorderStyle.None;Opacity=0.012;BackColor=Color.Black;}
 protected override bool ShowWithoutActivation{get{return true;}}
 protected override CreateParams CreateParams{get{var c=base.CreateParams;c.ExStyle|=0x08000080;return c;}}
 [DllImport("user32.dll")]static extern IntPtr SetCursor(IntPtr cur);
 protected override void WndProc(ref Message m){if(m.Msg==0x20){SetCursor(IntPtr.Zero);m.Result=new IntPtr(1);return;}base.WndProc(ref m);}
 internal void Place(Point p){Bounds=new Rectangle(p.X-50,p.Y-50,100,100);Show();}
}
}


