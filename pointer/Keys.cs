using System;
using System.Text;
using System.Drawing;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows.Forms;
namespace CrossMouse {
sealed class KeyReport{
 readonly List<int> keys=new List<int>();
 int mods;
 public static int Usage(int scan,bool e0){
  if(e0){
   switch(scan){
    case 0x1c:return 88;case 0x1d:return 228;case 0x35:return 84;case 0x37:return 70;case 0x38:return 230;
    case 0x47:return 74;case 0x48:return 82;case 0x49:return 75;case 0x4b:return 80;case 0x4d:return 79;
    case 0x4f:return 77;case 0x50:return 81;case 0x51:return 78;case 0x52:return 73;case 0x53:return 76;
    case 0x5b:return 227;case 0x5c:return 231;case 0x5d:return 101;default:return 0;
   }
  }
  if(scan>=2&&scan<=11)return scan+28;
  if(scan>=16&&scan<=25)return "QWERTYUIOP"[scan-16]-'A'+4;
  if(scan>=30&&scan<=38)return "ASDFGHJKL"[scan-30]-'A'+4;
  if(scan>=44&&scan<=50)return "ZXCVBNM"[scan-44]-'A'+4;
  if(scan>=59&&scan<=68)return 58+scan-59;
  if(scan>=71&&scan<=83)return new int[]{95,96,97,86,92,93,94,87,89,90,91,98,99}[scan-71];
  switch(scan){
   case 1:return 41;case 12:return 45;case 13:return 46;case 14:return 42;case 15:return 43;
   case 26:return 47;case 27:return 48;case 28:return 40;case 29:return 224;
   case 39:return 51;case 40:return 52;case 41:return 53;case 42:return 225;case 43:return 49;
   case 51:return 54;case 52:return 55;case 53:return 56;case 54:return 229;case 55:return 85;
   case 56:return 226;case 57:return 44;case 58:return 57;case 69:return 83;case 70:return 71;
   case 86:return 100;case 87:return 68;case 88:return 69;default:return 0;
  }
 }
 public byte[] Input(int scan,bool e0,bool up){
  int usage=Usage(scan,e0);if(usage==0)return null;
  if(usage>=224){int b=1<<(usage-224);int prev=mods;if(up)mods&=~b;else mods|=b;if(mods==prev)return null;}
  else if(up){if(!keys.Remove(usage))return null;}
  else{if(keys.Contains(usage)||keys.Count==6)return null;keys.Add(usage);}
  var data=new byte[8];data[0]=(byte)mods;
  for(int i=0;i<keys.Count;i++)data[i+2]=(byte)keys[i];
  return data;
 }
 public void Reset(){mods=0;keys.Clear();}
}
sealed class KeyboardWindow:Form{
 [StructLayout(LayoutKind.Sequential)]struct RID {public ushort page,usage;public uint flags;public IntPtr hwnd;}
 [DllImport("user32.dll")]static extern bool RegisterRawInputDevices(RID[] d,uint count,uint size);
 [DllImport("user32.dll")]static extern uint GetRawInputData(IntPtr h,uint cmd,IntPtr data,ref uint size,uint header);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern uint GetRawInputDeviceInfo(IntPtr dev,uint cmd,StringBuilder data,ref uint size);
 [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")]static extern bool SetForegroundWindow(IntPtr w);
 [DllImport("user32.dll")]static extern bool IsWindow(IntPtr w);
 [DllImport("user32.dll")]static extern void keybd_event(byte key,byte scan,uint flags,UIntPtr extra);
 IntPtr previous;
 readonly KeyReport state=new KeyReport();
 readonly Dictionary<IntPtr,bool> devices=new Dictionary<IntPtr,bool>();
 Radio radio;
 Cable hot;
 int ignored;
 readonly PadInput pad=new PadInput();
 public Func<bool> EnsurePath;
 public Action<bool> TransferText;
 internal bool Held{get{return Sending&&pad.Held;}}
 bool KeyboardReady{get{return hot!=null?hot.Fresh:radio!=null&&radio.HasKeyboard;}}
 internal void RouteTo(Radio r,Cable c){
  if(radio!=null&&radio!=r)radio.Keys(new byte[8]);
  radio=r;hot=c;state.Reset();pad.CancelSolo();Freeze(false);
 }
 internal void CancelSolo(){pad.CancelSolo();}
 Action back;
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,IntPtr pid);
 [DllImport("kernel32.dll")]static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")]static extern bool AttachThreadInput(uint a,uint b,bool on);
 [DllImport("user32.dll")]static extern IntPtr SetFocus(IntPtr h);
 [DllImport("user32.dll")]static extern bool BringWindowToTop(IntPtr h);
 bool local,frozen;
 int generation;
 public bool CanResume{get{return previous!=IntPtr.Zero&&GetForegroundWindow()==previous;}}
 public void Freeze(bool value){
  if(!Sending)return;
  frozen=value;state.Reset();
  if(!value&&radio!=null)generation=radio.Generation;
  Controls[0].Text=value?"正在重连    ·    F8 返回电脑":hot!=null?(hot.Wifi?"外接键盘 → 平板（热点） · F8 返回":"外接键盘 → 平板（USB） · F8 返回"):"外接键盘 → 平板    ·    F8 返回电脑";
  BackColor=value?Color.FromArgb(131,80,23):Color.FromArgb(14,78,82);
 }

 void FocusRouter(){
  if(GetForegroundWindow()==Handle)return;
  if(GetForegroundWindow()!=previous||!IsWindow(previous))return;
  uint me=GetCurrentThreadId(),parent=GetWindowThreadProcessId(previous,IntPtr.Zero);
  if(parent==0)return;
  bool linked=me!=parent&&AttachThreadInput(me,parent,true);
  try{
   if(GetForegroundWindow()==previous){
    BringWindowToTop(Handle);
    SetForegroundWindow(Handle);
    if(GetForegroundWindow()==Handle)SetFocus(Handle);
   }
  }finally{if(linked)AttachThreadInput(me,parent,false);}
 }

 readonly Timer resume=new Timer{Interval=38};
 [DllImport("user32.dll")]static extern short GetAsyncKeyState(int key);
 void ResumeCapture(){
  resume.Stop();if(!Sending)return;
  if(GetForegroundWindow()!=previous&&GetForegroundWindow()!=Handle){End();return;}
  if(!KeyboardReady&&!frozen){End();return;}
  if(GetForegroundWindow()!=Handle){FocusRouter();}
  local=false;
  if(GetForegroundWindow()!=Handle)End();
 }
 void Laptop(int vk,int sc,bool up,bool e0){
  if(vk==0||vk>254||sc>127||previous==IntPtr.Zero||!IsWindow(previous))return;
  local=true;
  if(GetForegroundWindow()==Handle)SetForegroundWindow(previous);
  if(GetForegroundWindow()==previous){
   // Forward this physical event only to the exact original PC window.
   // Input typed by the laptop never joins the Bluetooth queue.
   keybd_event((byte)vk,(byte)sc,8u|(up?2u:0u)|(e0?1u:0u),UIntPtr.Zero);
   resume.Stop();resume.Start();
  }else{local=false;End();}
 }

 public bool Sending{get;private set;}
 public long Last;
 internal static bool IsExternal(string path){
  return Profile.Matches(path,Profile.Keyboard);
 }
 public KeyboardWindow(){
  resume.Tick+=(o,e)=>ResumeCapture();
  FormBorderStyle=FormBorderStyle.None;ShowInTaskbar=false;StartPosition=FormStartPosition.Manual;
  TopMost=true;BackColor=Color.FromArgb(14,78,82);ForeColor=Color.White;Opacity=.94;
  Font=new Font("Microsoft YaHei UI",9);AutoScaleMode=AutoScaleMode.None;
  Controls.Add(new Label{Text="外接键盘 → 平板    ·    F8 返回电脑",TextAlign=ContentAlignment.MiddleCenter,Dock=DockStyle.Fill,ForeColor=Color.White});
 }
 protected override CreateParams CreateParams{get{var p=base.CreateParams;p.ExStyle|=0x80;return p;}}
 bool Register(bool on){
  var d=new RID{page=1,usage=6,flags=on?0x230u:1u,hwnd=on?Handle:IntPtr.Zero};
  return RegisterRawInputDevices(new[]{d},1,(uint)Marshal.SizeOf(typeof(RID)));
 }
 public bool Begin(Radio r,Cable c,Action exit){
  if(Sending||!(c!=null?c.Fresh:r!=null&&r.HasKeyboard))return false;
  previous=GetForegroundWindow();if(previous==IntPtr.Zero)return false;
  var bounds=Screen.FromHandle(previous).WorkingArea;
  int w=(int)Math.Round(Font.Height*14.2),h=Font.Height+16;
  Bounds=new Rectangle(bounds.Left+(bounds.Width-w)/2,bounds.Top+6,w,h);
  if(!Register(true))return false;
  radio=r;hot=c;ignored=0;pad.Reset();back=exit;state.Reset();devices.Clear();Last=Clock.Ms;
  Show();FocusRouter();
  if(GetForegroundWindow()!=Handle){Register(false);Hide();return false;}
  Sending=true;Freeze(false);return true;
 }
 public void End(){
  if(!Sending)return;
  Sending=false;resume.Stop();local=false;Register(false);state.Reset();devices.Clear();pad.Reset();hot=null;ignored=0;
  bool owns=GetForegroundWindow()==Handle;
  if(radio!=null)radio.Keys(new byte[8]);radio=null;
  if(owns&&IsWindow(previous))SetForegroundWindow(previous);
  Hide();
 }
 protected override void OnDeactivate(EventArgs e){base.OnDeactivate(e);if(Sending&&!local){End();}}
 protected override void OnFormClosing(FormClosingEventArgs e){if(Sending){e.Cancel=true;End();back();}base.OnFormClosing(e);}
 protected override void Dispose(bool disposing){if(disposing){End();resume.Dispose();}base.Dispose(disposing);}
 protected override void WndProc(ref Message m){
  if(m.Msg==0xff&&Sending&&m.WParam==IntPtr.Zero&&(GetForegroundWindow()==Handle||local)){
   IntPtr buf=Marshal.AllocHGlobal(96);
   try{
    uint sz=96,h=(uint)(8+IntPtr.Size*2);
    var length=GetRawInputData(m.LParam,0x10000003,buf,ref sz,h);
    if(length>=h+16&&length<=96&&Marshal.ReadInt32(buf)==1){
     int sc=Marshal.ReadInt16(buf,(int)h)&255,flags=Marshal.ReadInt16(buf,(int)h+2),vk=Marshal.ReadInt16(buf,(int)h+6);
     bool up=(flags&1)!=0,e0=(flags&2)!=0;
     if(vk==0x77){if(!up)back();}
     else if(vk!=255&&sc>0&&Marshal.ReadIntPtr(buf,8)!=IntPtr.Zero){
      IntPtr device=Marshal.ReadIntPtr(buf,8);bool ext;
      if(!devices.TryGetValue(device,out ext)){
       uint len=512;var name=new StringBuilder(512);
       ext=device!=IntPtr.Zero&&GetRawInputDeviceInfo(device,0x20000007,name,ref len)!=uint.MaxValue&&IsExternal(name.ToString());
       devices[device]=ext;
      }
      if(ext){
       Last=Clock.Ms;
       bool ok=EnsurePath==null||EnsurePath();
       if(!Sending)return;
       int u=KeyReport.Usage(sc,e0);
       int key=pad.Observe(u,up);
       if(ignored!=0&&u==ignored){if(up)ignored=0;}
       else if(!up&&(u==25||u==6)&&(pad.Mask&17)!=0&&(pad.Mask&68)!=0&&TransferText!=null){
        ignored=u;pad.CancelSolo();state.Reset();
        if(radio!=null)radio.Keys(new byte[8]);
        if(ok&&!frozen)TransferText(u==25);
       }else if(ok&&!frozen&&hot!=null){
        if(key!=0&&hot.Fresh)hot.Tap(key,pad.Mask);
       }else if(ok&&!frozen&&radio!=null&&radio.HasKeyboard&&radio.Generation==generation){
        var data=state.Input(sc,e0,up);if(data!=null)radio.Keys(data);
       }else state.Reset();
      }else if(device!=IntPtr.Zero)Laptop(vk,sc,up,e0);
     }
    }
   }catch{End();}finally{Marshal.FreeHGlobal(buf);}
  }
  base.WndProc(ref m);
 }
}
}
