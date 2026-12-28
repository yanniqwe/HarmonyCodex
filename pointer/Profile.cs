using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;
using System.Runtime.InteropServices;

namespace CrossMouse {
// These per-user settings never live beside the application or its source.
static class Profile {
 public static int Width=1920, Height=1080;
 public static string Keyboard="",Hdc="",UsbId="",Model="";
 public static bool Configured,UsbChanged;
 public static bool HasKeyboard{get{return Keyboard.Length==64;}}
 public static bool HasUsb{get{return UsbId.Length==64&&Model.Length==64&&File.Exists(Hdc);}}
 public static bool ValidDimensions(int w,int h){return w>=480&&h>=480&&w<=10000&&h<=10000;}
 public static string Fingerprint(string path){
  if(String.IsNullOrWhiteSpace(path)||!path.StartsWith(@"\\?\HID#",StringComparison.OrdinalIgnoreCase))return "";
  return Hotspot.Digest("keyboard|"+path.ToUpperInvariant());
 }
 public static bool Matches(string path,string hash){
  return !String.IsNullOrEmpty(hash)&&hash.Length==64&&Fingerprint(path)==hash;
 }
 public static void Load(){
  string[] a=Config.Read("devices").Split('|');
  int w,h;
  if(a.Length!=7||a[0]!="1"||!int.TryParse(a[1],out w)||!int.TryParse(a[2],out h)||!ValidDimensions(w,h))return;
  Width=w;Height=h;Keyboard=a[3];Hdc=a[4];UsbId=a[5];Model=a[6];Configured=true;
 }
 public static void Save(int width,int height,string keyboard,string[] usb){
  if(!ValidDimensions(width,height))throw new ArgumentException();
  string data=String.Join("|","1",width,height,keyboard,usb[0],usb[1],usb[2]);
  Config.Write("devices",data);
  UsbChanged=UsbId!=usb[1]||Model!=usb[2]||Hdc!=usb[0];
  Load();
 }
}

// Windows foreground-only device selection. Only F6 is used, never store a key or a raw identifier.
sealed class ProfileWindow:Form{
 [StructLayout(LayoutKind.Sequential)]struct RID{public ushort page,usage;public uint flags;public IntPtr hwnd;}
 [DllImport("user32.dll")]static extern bool RegisterRawInputDevices(RID[] d,uint count,uint size);
 [DllImport("user32.dll")]static extern uint GetRawInputData(IntPtr h,uint cmd,IntPtr data,ref uint size,uint header);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern uint GetRawInputDeviceInfo(IntPtr dev,uint cmd,StringBuilder data,ref uint size);
 [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
 readonly NumericUpDown widthField=new NumericUpDown(),heightField=new NumericUpDown();
 readonly Label keyboardNote=new Label(),usbNote=new Label();
 string keyboard=Profile.Keyboard;
 string[] usb={Profile.Hdc,Profile.UsbId,Profile.Model};
 bool selecting;
 void Add(Control c,string label,int x,int y,int w,int h){
  c.Bounds=new Rectangle(x,y,w,h);c.Text=label;Controls.Add(c);
 }
 void LabelAt(string text,int y){Add(new Label(),text,24,y,504,30);}
 Button ActionButton(string text,int x,int y,int w,EventHandler handler){
  var b=new Button{FlatStyle=FlatStyle.Flat,BackColor=Color.FromArgb(235,245,243),Cursor=Cursors.Hand};
  b.FlatAppearance.BorderSize=0;Add(b,text,x,y,w,36);b.Click+=handler;return b;
 }
 void RefreshNotes(){
  keyboardNote.Text=selecting?"请在要跟随的键盘上按 F6":keyboard.Length==64?"已选中一把键盘":"仅鼠标，键盘留在电脑";
  usbNote.Text=usb[1].Length==64?"已选择调试设备":"未启用，蓝牙不受影响";
 }
 public ProfileWindow(){
  Font=new Font("Microsoft YaHei UI",10);
  AutoScaleDimensions=new SizeF(96,96);AutoScaleMode=AutoScaleMode.Dpi;
  Text="跨屏鼠标 · 设备与分辨率";FormBorderStyle=FormBorderStyle.FixedDialog;
  StartPosition=FormStartPosition.CenterScreen;ClientSize=new Size(550,414);
  BackColor=Color.White;ForeColor=Color.FromArgb(29,48,70);MaximizeBox=MinimizeBox=false;
  LabelAt("平板当前方向的分辨率（宽 × 高，像素）",22);
  Add(widthField,"",24,53,130,30);Add(new Label(),"×",166,55,26,30);
  Add(heightField,"",192,53,130,30);
  foreach(var box in new[]{widthField,heightField}){box.Minimum=480;box.Maximum=10000;}
  widthField.Value=Profile.Width;heightField.Value=Profile.Height;
  LabelAt("外接键盘（可选）",105);
  Add(keyboardNote,"",24,141,255,34);
  ActionButton("选择键盘",285,135,116,(o,e)=>Listen(!selecting));
  ActionButton("清除",413,135,110,(o,e)=>{Listen(false);keyboard="";RefreshNotes();});
  LabelAt("USB 与热点备用（可选，仅鼠标）",193);
  Add(usbNote,"",24,229,255,34);
  ActionButton("绑定 USB",285,222,116,(o,e)=>Bind());
  ActionButton("清除",413,222,110,(o,e)=>{usb=new[]{"","",""};RefreshNotes();});
  Add(new Label(),"仅保存在本机。绑定 USB 时请只连接目标平板，选择可信的官方 hdc.exe。使用蓝牙无需开启调试。",24,278,500,60);
  var save=ActionButton("保存",413,353,110,(o,e)=>{
   try{Profile.Save((int)widthField.Value,(int)heightField.Value,keyboard,usb);DialogResult=DialogResult.OK;}
   catch{MessageBox.Show(this,"无法保存本地配置。");}
  });
  save.BackColor=Color.FromArgb(0,121,104);save.ForeColor=Color.White;
  CancelButton=ActionButton("取消",285,353,116,(o,e)=>DialogResult=DialogResult.Cancel);
  RefreshNotes();
 }
 void Bind(){
  Listen(false);
  using(var dlg=new OpenFileDialog{Title="选择可信的开发工具",Filter="HarmonyOS Device Connector|hdc.exe",CheckFileExists=true}){
   if(dlg.ShowDialog(this)!=DialogResult.OK)return;
   try{usb=Cable.Bind(dlg.FileName);RefreshNotes();}
   catch(InvalidOperationException ex){MessageBox.Show(this,ex.Message);}
   catch{MessageBox.Show(this,"未能确认 USB 设备，请检查调试授权。");}
  }
 }
 void Listen(bool on){
  if(on==selecting)return;
  var d=new RID{page=1,usage=6,flags=on?0u:1u,hwnd=on?Handle:IntPtr.Zero};
  selecting=RegisterRawInputDevices(new[]{d},1,(uint)Marshal.SizeOf(typeof(RID)))&&on;
  RefreshNotes();
 }
 protected override void OnDeactivate(EventArgs e){Listen(false);base.OnDeactivate(e);}
 protected override void OnFormClosed(FormClosedEventArgs e){Listen(false);base.OnFormClosed(e);}
 protected override void WndProc(ref Message msg){
  if(msg.Msg==0xff&&selecting&&msg.WParam==IntPtr.Zero&&GetForegroundWindow()==Handle){
   IntPtr buffer=Marshal.AllocHGlobal(96);
   try{
    uint bytes=96,header=(uint)(8+2*IntPtr.Size);
    uint read=GetRawInputData(msg.LParam,0x10000003,buffer,ref bytes,header);
    if(read>=header+16&&read<=96&&Marshal.ReadInt32(buffer)==1&&
       Marshal.ReadInt16(buffer,(int)header+6)==0x75&&(Marshal.ReadInt16(buffer,(int)header+2)&1)==0){
     IntPtr device=Marshal.ReadIntPtr(buffer,8);
     var name=new StringBuilder(1024);uint length=1024;
     if(device!=IntPtr.Zero&&GetRawInputDeviceInfo(device,0x20000007,name,ref length)!=uint.MaxValue){
      string digest=Profile.Fingerprint(name.ToString());
      if(digest.Length==64){keyboard=digest;Listen(false);}
      else keyboardNote.Text="请使用独立的 HID 键盘";
     }
    }
   }finally{Marshal.FreeHGlobal(buffer);}
  }
  base.WndProc(ref msg);
 }
}
}
