using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;
using System.Threading;
using System.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Diagnostics;
using System.Collections.Generic;
using Microsoft.Win32;
using System.Globalization;
using Timer=System.Windows.Forms.Timer;
namespace CrossMouse {
static class Config {
 public static readonly string Dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"HarmonyPointer");
 public static string Read(string file){try{return File.ReadAllText(Path.Combine(Dir,file)).Trim();}catch{return "";}}
 public static void Write(string file,string value){Directory.CreateDirectory(Dir);File.WriteAllText(Path.Combine(Dir,file),value);}
 public static void Log(string line){
  if(Environment.GetEnvironmentVariable("POINTER_DIAGNOSTICS")!="1")return;
  try{lock(Dir){
    string p=Path.Combine(Dir,"connection.log");
    if(File.Exists(p)&&new FileInfo(p).Length>48000)File.WriteAllText(p,"");
    File.AppendAllText(p,DateTime.Now.ToString("MM-dd HH:mm:ss.fff ")+line+Environment.NewLine);
  }}catch{}
 }
 public static void StartWithUser(bool enable){
  try{using(var k=Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run")){
   if(enable)k.SetValue("HarmonyPointer","\""+Application.ExecutablePath+"\" --tray");
   else k.DeleteValue("HarmonyPointer",false);
  }}catch{Log("Login launch unavailable");}
 }
}
sealed class Board:Control{
 public int Side,Percentage;
 public bool Remote,Linked;
 public string Route="";
 public Board(){DoubleBuffered=true;SetStyle(ControlStyles.ResizeRedraw,true);}
 protected override void OnPaint(PaintEventArgs e){
  var g=e.Graphics;g.SmoothingMode=SmoothingMode.AntiAlias;
  g.Clear(BackColor);
  float z=Width/496f;
  g.ScaleTransform(z,z);int mid=248;
  int px=mid-66+(Side>0?-78:Side<0?78:0);
  using(var dark=new SolidBrush(Color.FromArgb(29,48,70)))
  using(var muted=new SolidBrush(Color.FromArgb(103,125,146)))
  using(var green=new SolidBrush(Color.FromArgb(0,126,109)))
  using(var light=new SolidBrush(Color.FromArgb(235,244,246)))
  using(var outline=new Pen(Color.FromArgb(129,151,168),2))
  using(var b=new Pen(green,2))
  using(var f=new Font("Microsoft YaHei UI",13.5f,FontStyle.Bold,GraphicsUnit.Pixel))
  using(var routeFont=new Font("Microsoft YaHei UI",13f,FontStyle.Regular,GraphicsUnit.Pixel))
  using(var center=new StringFormat{Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center}){
   bool active=Linked&&!Remote;
   g.FillRectangle(active?green:light,px,17,132,76);g.DrawRectangle(active?b:outline,px,17,132,76);
   g.DrawLine(active?b:outline,px-6,99,px+138,99);
   g.DrawString("电脑",f,active?Brushes.White:dark,new RectangleF(px,17,132,76),center);
   for(int d=-1;d<=1;d+=2){
    if(Side!=0&&Side!=d)continue;
    int tx=d<0?px-163:px+191;
    bool ac=Linked&&Remote&&Side==d;
    g.FillRectangle(ac?green:light,tx,23,104,68);g.DrawRectangle(ac?b:outline,tx,23,104,68);
    g.DrawString("平板",f,ac?Brushes.White:muted,new RectangleF(tx,23,104,68),center);
    int start=d<0?px-17:px+149;
    int x=start+25*d;
    using(var pen=new Pen(Linked?green:muted,2)){pen.EndCap=LineCap.ArrowAnchor;pen.StartCap=LineCap.ArrowAnchor;g.DrawLine(pen,start,56,x,56);}
   }
   g.DrawString(Route,routeFont,Linked?green:muted,new RectangleF(0,104,496,32),center);
   if(Percentage>0)g.FillRectangle(green,0,137,(int)(496*Percentage/100.0),4);
  }
 }
}
class Desk:ApplicationContext{
 readonly Recovery recovery=new Recovery();
 readonly Engine engine=new Engine();
 readonly Radio radio=new Radio();
 readonly Cable cable=new Cable();
 readonly Cable wifi=new Cable(true);
 TextBridge bridge;
 readonly ToolStripMenuItem manual=new ToolStripMenuItem("本次手动传文字…");
 bool clipUsb;
 readonly ClipboardLink clip=new ClipboardLink();
 readonly ToolStripMenuItem clipMenu=new ToolStripMenuItem("本次跨屏同步纯文本");
 readonly ToolStripMenuItem clipInfo=new ToolStripMenuItem("剪贴板已关闭");
 readonly Button wbutton=new Button();
 readonly Label wstatus=new Label();
 string endpoint="",client="";
 bool Wireless{get{return Profile.HasUsb&&endpoint.Length>0&&client.Length==64;}}
 readonly Timer timer=new Timer();
 readonly NotifyIcon tray=new NotifyIcon();
 readonly ContextMenuStrip menu=new ContextMenuStrip();
 readonly ToolStripMenuItem reconnect=new ToolStripMenuItem("长断后尝试蓝牙回连");
 readonly ToolStripMenuItem toggle=new ToolStripMenuItem("暂停跨屏");
 readonly ToolStripMenuItem hint=new ToolStripMenuItem("正在连接…");
 readonly Form panel=new Form();
 readonly Board board=new Board();
 readonly Label intro=new Label(),detail=new Label();
 readonly ComboBox side=new ComboBox(),dwell=new ComboBox(),speed=new ComboBox();
 readonly Button pair=new Button(),pause=new Button();
 readonly CheckBox login=new CheckBox(),usb=new CheckBox(),keyboardBox=new CheckBox();
 readonly EventWaitHandle show;
 public bool quitting;
 string pin="",lastLabel="",lastState="";
 long lastTick;
 bool loading=true;
 static Color ink=Color.FromArgb(29,48,70),green=Color.FromArgb(0,121,104),fog=Color.FromArgb(239,246,248);
 static string[] modeNames={"跟随推鼠标的方向","平板固定在左边","平板固定在右边"};
 static int[] modes={0,-1,1},delays={700,1100,1600,2200,3000};
 static double[] speeds={0.25,0.4,0.55,0.65,0.75,0.85,0.95,1,1.1,1.25,1.35,1.5,1.75,2,2.5,3};
 float s=1;
 int U(int x){return (int)Math.Round(s*x);}
 void Add(Control c,int x,int y,int w,int h,string text){
  c.Bounds=new Rectangle(U(x),U(y),U(w),U(h));c.Text=text;c.ForeColor=ink;
  panel.Controls.Add(c);
 }
 void L(string text,int x,int y,int w){Add(new Label(),x,y,w,25,text);}
 void Choices(ComboBox c,int x,int width,string[] items,int index){
  Add(c,x,296,width,32,"");c.DropDownStyle=ComboBoxStyle.DropDownList;c.Items.AddRange(items);
  c.SelectedIndex=index;c.SelectedIndexChanged+=(o,e)=>Apply();
 }
 void B(Button c,int x,int w,string text,bool solid){
  Add(c,x,499,w,40,text);
  c.FlatStyle=FlatStyle.Flat;c.FlatAppearance.BorderSize=0;c.BackColor=solid?green:fog;
  c.ForeColor=solid?Color.White:ink;c.Cursor=Cursors.Hand;
 }
 void Setup(){
  using(var g=Graphics.FromHwnd(IntPtr.Zero))s=g.DpiX/96f;
  panel.Text="跨屏鼠标";panel.FormBorderStyle=FormBorderStyle.FixedSingle;
  panel.MaximizeBox=false;panel.StartPosition=FormStartPosition.CenterScreen;
  panel.AutoScaleMode=AutoScaleMode.None;panel.BackColor=Color.White;
  panel.ClientSize=new Size(U(548),U(590));panel.Font=new Font("Microsoft YaHei UI",10);
  panel.Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
  var title=new Label();Add(title,24,17,290,38,"跨屏鼠标");title.Font=new Font(panel.Font.FontFamily,18,FontStyle.Bold);
  Add(intro,220,24,302,26,"");intro.TextAlign=ContentAlignment.MiddleRight;intro.ForeColor=green;
  Add(board,26,66,496,141,"");board.BackColor=fog;board.Font=new Font(panel.Font.FontFamily,9.5f);
  Add(detail,26,217,496,47,"");detail.ForeColor=Color.FromArgb(65,87,103);detail.Font=new Font(panel.Font.FontFamily,9.5f);
  L("平板方向",26,268,190);L("进入平板用时",252,268,130);L("平板速度",400,268,122);
  Choices(side,26,212,modeNames,0);Choices(dwell,252,134,new[]{"0.7 秒","1.1 秒","1.6 秒","2.2 秒","3 秒"},2);
  Choices(speed,400,122,Array.ConvertAll(speeds,v=>v.ToString("0.##")+" 倍"),7);
  Add(usb,26,341,500,28,"允许 USB 备用（蓝牙优先，USB 优先于热点）");
  Add(login,26,373,500,28,"蓝牙配对后，登录 Windows 时自动在后台运行");
  Add(keyboardBox,26,405,500,28,"外接键盘跟随鼠标，笔记本键盘留在电脑");keyboardBox.Enabled=Profile.HasKeyboard;keyboardBox.Checked=Profile.HasKeyboard&&Config.Read("keyboard")!="0";keyboardBox.CheckedChanged+=(o,e)=>Apply();
  usb.Checked=false;login.Checked=false;
  string[] cfg=Config.Read("settings2").Split(',');
  if(cfg.Length==5){
   int[] a=new int[5];for(int i=0;i<5;i++)if(!int.TryParse(cfg[i],out a[i]))a[i]=0;
   side.SelectedIndex=Math.Max(0,Math.Min(a[0],2));dwell.SelectedIndex=Math.Max(0,Math.Min(a[1],4));
   speed.SelectedIndex=Math.Max(0,Math.Min(a[2],speeds.Length-1));usb.Checked=a[3]!=0;login.Checked=a[4]!=0;
  }
  usb.Enabled=Profile.HasUsb;usb.Checked=usb.Checked&&usb.Enabled;
  login.CheckedChanged+=(o,e)=>Apply();usb.CheckedChanged+=(o,e)=>Apply();
  Add(wbutton,26,441,136,34,"热点设置");wbutton.FlatStyle=FlatStyle.Flat;wbutton.FlatAppearance.BorderSize=0;wbutton.BackColor=fog;wbutton.ForeColor=green;
  Add(wstatus,173,441,350,34,"");wstatus.TextAlign=ContentAlignment.MiddleLeft;
  wbutton.Click+=(o,e)=>HotspotSettings();
  B(pair,26,180,"配对平板",true);B(pause,218,140,"暂停跨屏",false);
  var hide=new Button();B(hide,370,152,"收起到托盘",false);
  L("F8 立即回电脑　·　也可以按 Ctrl + Alt + Home",26,553,495);
  pair.Click+=(o,e)=>Pair();pause.Click+=(o,e)=>Pause();hide.Click+=(o,e)=>panel.Hide();
  panel.FormClosing+=(o,e)=>{if(!quitting&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;panel.Hide();}};
  panel.Resize+=(o,e)=>{if(panel.WindowState==FormWindowState.Minimized)panel.Hide();};
  hint.Enabled=false;menu.Items.Add(hint);menu.Items.Add("打开设置",null,(o,e)=>Show());
  menu.Items.Add("设备与分辨率",null,(o,e)=>ConfigureDevice());
  reconnect.CheckOnClick=true;reconnect.Checked=Config.Read("recover")=="1";
  reconnect.CheckedChanged+=(o,e)=>Config.Write("recover",reconnect.Checked?"1":"0");
  menu.Items.Add(reconnect);
  var wifiKeys=new ToolStripMenuItem("本次允许 USB 和热点接管外接键盘");
  wifiKeys.CheckOnClick=true;
  wifiKeys.CheckedChanged+=(o,e)=>{
   engine.Return(true);engine.AllowHotKeys=wifiKeys.Checked;
  };
  menu.Items.Add(wifiKeys);
  manual.Click+=(o,e)=>{
   engine.Return(true);
   if(bridge!=null){StopManual();return;}
   if(!engine.Enabled)return;
   clipMenu.Checked=false;
   try{bridge=TextBridge.Setup(tray);}catch{bridge=null;}
   if(bridge==null)return;
   manual.Checked=true;
   var current=bridge;var handle=panel.Handle;
   engine.ClipboardAction=send=>{
    if(!quitting)panel.BeginInvoke((Action)(()=>{
     if(!quitting&&current.Active&&engine.KeyboardLive)current.Request(send);
    }));
   };
  };
  menu.Items.Add(manual);
  clipMenu.CheckOnClick=true;clipInfo.Enabled=false;
  clipMenu.CheckedChanged+=(o,e)=>{
   if(!clipMenu.Checked){clip.Stop();clipInfo.Text="剪贴板已关闭";return;}
   if(!engine.Enabled||engine.State.Remote||(!cable.Fresh&&(!Wireless||!wifi.Fresh))){
    clipMenu.Checked=false;clipInfo.Text="请先回电脑，确认已绑定的 USB 或热点就绪";return;
   }
   if(MessageBox.Show(panel,"请确认蓝牙和调试通道绑定的是同一台平板，且平板端已允许剪贴板。\r\n\r\n开启后，从电脑推边进入或从平板贴边返回时将同步新复制的纯文本，可能包含密码和验证码。传输经过两端的临时缓存。请在处理敏感信息前关闭。","跨屏剪贴板",MessageBoxButtons.OKCancel,MessageBoxIcon.Information)!=DialogResult.OK){
    clipMenu.Checked=false;return;
   }
   StopManual();clipInfo.Text="正在确认平板授权…";
   clipUsb=cable.Fresh;
   bool wired=clipUsb;
   clip.Start(new HdcMailbox(Profile.Hdc,wired?"":endpoint,wired?Profile.UsbId:client,
      ()=>wired?cable.Fresh:wifi.Fresh,wired),panel.Handle);
  };
  var fastMenu=new ToolStripMenuItem("本次使用已连接的 UiTest 指针通道…");
  fastMenu.Click+=(o,e)=>{
   engine.Return(true);
   cable.PreferFast=wifi.PreferFast=false;
   if(fastMenu.Checked){fastMenu.Checked=false;cable.Python=wifi.Python="";return;}
   using(var choose=new OpenFileDialog{Title="选择已安装 psutil 的可信 Python 解释器",Filter="Python|python.exe",RestoreDirectory=true}){
    if(choose.ShowDialog()!=DialogResult.OK)return;
    if(!File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"motion.py"))){
     MessageBox.Show("请把 motion.py 与程序放在同一目录。");return;
    }
    cable.Python=wifi.Python=choose.FileName;fastMenu.Checked=true;
   }
  };
  menu.Items.Add(fastMenu);
  menu.Items.Add(clipMenu);menu.Items.Add(clipInfo);
  menu.Items.Add(toggle);toggle.Click+=(o,e)=>Pause();
  menu.Items.Add(new ToolStripSeparator());menu.Items.Add("退出",null,(o,e)=>ExitThread());
  tray.Icon=panel.Icon;tray.ContextMenuStrip=menu;tray.Text="跨屏鼠标";tray.Visible=true;
  tray.MouseClick+=(o,e)=>{if(e.Button==MouseButtons.Left)Show();};
 }
 public Desk(EventWaitHandle signal,bool silent){
  show=signal;pin=Config.Read("peer");Setup();
  endpoint=Config.Read("hot-address");client=Config.Read("hot-pair");
  engine.Primary=radio;engine.Hot=wifi;wifi.Log=Config.Log;wifi.Configure(endpoint,client);wifi.Start();
  engine.Note=Config.Log;radio.Log=Config.Log;cable.Log=Config.Log;
  radio.SavePin=k=>Config.Write("peer",k);
  radio.Open(pin,false);cable.Start();recovery.Start();
  loading=false;Apply();
  timer.Interval=45;timer.Tick+=Tick;timer.Start();
  if(!silent)Show();
 }
 void StopManual(){
  engine.ClipboardAction=null;
  if(bridge!=null)bridge.Active=false;
  bridge=null;manual.Checked=false;
 }
 void ConfigureDevice(){
  StopManual();clipMenu.Checked=false;
  engine.Return(true);
  bool old=engine.Enabled;
  engine.Enabled=false; wifi.Wanted=false; cable.Wanted=false;
  try{
   using(var window=new ProfileWindow()){
    if(window.ShowDialog(panel)!=DialogResult.OK)return;
   }
   if(Profile.UsbChanged)SetEndpoint("","");
   keyboardBox.Enabled=Profile.HasKeyboard;
   keyboardBox.Checked=Profile.HasKeyboard;
   usb.Enabled=Profile.HasUsb;
   if(!usb.Enabled)usb.Checked=false;
   Apply();
  }finally{engine.Enabled=old;}
 }
 void HotspotSettings(){
  if(!Profile.HasUsb){MessageBox.Show(panel,"请先在托盘菜单的「设备与分辨率」中绑定一台已授权的 USB 设备。");return;}
  using(var f=new Form()){
   f.Text="热点设置";f.StartPosition=FormStartPosition.CenterParent;f.FormBorderStyle=FormBorderStyle.FixedDialog;f.ClientSize=new Size(U(468),U(278));
   f.MaximizeBox=f.MinimizeBox=false;f.BackColor=Color.White;f.Font=panel.Font;f.AutoScaleMode=AutoScaleMode.None;f.Icon=panel.Icon;
   var msg=new Label{Text="在平板上打开无线调试，填入页面显示的 IP 和端口。请只在自己的电脑热点下启用，离开热点时关闭无线调试。",Bounds=new Rectangle(U(22),U(15),U(425),U(69)),ForeColor=ink};
   var edit=new TextBox{Text=endpoint,Bounds=new Rectangle(U(22),U(90),U(425),U(32)),MaxLength=22};
   var note=new Label{Text="蓝牙优先，USB 和热点按顺序备用。\r\n外接键盘需在托盘另行启用，退出后自动关闭。",Bounds=new Rectangle(U(22),U(135),U(425),U(63)),ForeColor=ink};
   var off=new Button{Text="关闭热点备用",Bounds=new Rectangle(U(22),U(214),U(142),U(40)),FlatStyle=FlatStyle.Flat,BackColor=fog,ForeColor=ink};
   var ok=new Button{Text="绑定并启用",Bounds=new Rectangle(U(302),U(214),U(145),U(40)),FlatStyle=FlatStyle.Flat,BackColor=green,ForeColor=Color.White};
   f.Controls.AddRange(new Control[]{msg,edit,note,off,ok});
   f.AcceptButton=ok;
   off.Click+=(o,e)=>{SetEndpoint("","");f.Close();};
   ok.Click+=(o,e)=>{
    string ep=edit.Text.Trim().Replace('：',':');string a;int port;
    if(ep.IndexOf(':')<0&&Hotspot.Split(ep+":1024",out a,out port))ep=Cable.Lookup(ep);
    if(!Hotspot.Split(ep,out a,out port)){note.Text="请填入完整地址和端口，仅支持私网 IPv4 和端口。";return;}
    var stamp=Hotspot.Active(a);
    if(stamp.Length!=64){note.Text="电脑热点未发现这台设备，请检查平板的 Wi-Fi 和地址。";return;}
    SetEndpoint(ep,stamp);f.Close();
   };
   f.ShowDialog(panel);
  }
 }
 void SetEndpoint(string ep,string key){
  StopManual();clipMenu.Checked=false;
  engine.Return(true);endpoint=ep;client=key;wifi.Wanted=false;wifi.Configure(ep,key);
  Config.Write("hot-address",ep);Config.Write("hot-pair",key);
 }
 void Show(){engine.Return(true);panel.WindowState=FormWindowState.Normal;panel.Show();panel.Activate();}
 void Apply(){
  if(loading)return;
  engine.Return(true);engine.State.Mode=modes[side.SelectedIndex];engine.State.Delay=delays[dwell.SelectedIndex];engine.State.Speed=speeds[speed.SelectedIndex];
  engine.UseKeyboard=keyboardBox.Checked;Config.Write("keyboard",keyboardBox.Checked?"1":"0");
  Config.Write("settings2",String.Join(",",side.SelectedIndex,dwell.SelectedIndex,speed.SelectedIndex,usb.Checked?1:0,login.Checked?1:0));
  Config.StartWithUser(pin.Length!=0&&login.Checked);
 }
 void Pair(){
  StopManual();clipMenu.Checked=false;
  if(pin.Length!=0){
   if(MessageBox.Show(panel,"解除工具和这台平板的绑定？要重新配对时，请在两端的蓝牙设置里移除原配对。","跨屏鼠标",MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK)return;
   engine.Return(true);SetEndpoint("","");Config.Write("peer","");pin=radio.Pin="";radio.Forget();Apply();
  }
  if(radio.Enrollment)radio.CancelPair();else radio.Pair();
 }
 void Pause(){StopManual();clipMenu.Checked=false;engine.Return(true);engine.Enabled=!engine.Enabled;toggle.Text=pause.Text=engine.Enabled?"暂停跨屏":"恢复跨屏";}
 void Tick(object sender,EventArgs args){
  if(quitting)return;
  if(show.WaitOne(0))Show();
  engine.Check();
  if(clipMenu.Checked){
   string notice=clip.Tick(engine.State.Remote,engine.NormalReturn,engine.Enabled&&(clipUsb?cable.Fresh:Wireless&&wifi.Fresh));
   if(!clip.Running)clipMenu.Checked=false;
   if(notice!=null){
    clipInfo.Text=notice;
    tray.ShowBalloonTip(1600,"跨屏剪贴板",notice,ToolTipIcon.Info);
   }
  }
  if(pin!=radio.Pin){pin=radio.Pin;Config.StartWithUser(login.Checked&&pin.Length!=0);}
  bool r=radio.Online;
  recovery.Pin=pin;recovery.HasBackup=Wireless||usb.Checked;recovery.Connected=r;recovery.Enabled=reconnect.Checked&&engine.Enabled&&!radio.Enrollment;
  if(r)engine.State.SawRadio(Clock.Ms);
  wifi.Wanted=engine.Enabled&&Wireless;
  cable.Wanted=engine.Enabled&&usb.Checked;
  if(!engine.State.Remote){
   engine.Hot=cable.Fresh?cable:wifi;
   engine.Spare=engine.Hot==wifi?cable:wifi;
   var next=r&&(!engine.UseKeyboard||!engine.AllowHotKeys||radio.HasKeyboard||!engine.Hot.Fresh)?(IMouseLink)radio:engine.Hot.Fresh?engine.Hot:null;
   if(!r&&!engine.Hot.Fresh&&engine.UseKeyboard&&engine.State.RecentRadio(Clock.Ms))next=null;
   engine.Link=next;
   if(next==wifi){engine.State.W=wifi.Width;engine.State.H=wifi.Height;}
   else if(next==cable){engine.State.W=cable.Width;engine.State.H=cable.Height;}
   else{engine.State.W=Profile.Width;engine.State.H=Profile.Height;}
  }
  cable.PreferFast=engine.Enabled&&engine.Hot==cable&&cable.Python.Length>0;
  wifi.PreferFast=engine.Enabled&&engine.Hot==wifi&&wifi.Python.Length>0;
  bool online=engine.Enabled&&engine.Link!=null&&engine.Link.Online&&engine.RawOK;
  string state=!engine.RawOK?"鼠标监听不可用":!engine.Enabled?"已暂停":engine.UsingUsb?(engine.KeyboardLive?"USB · 鼠标和外接键盘":"USB · 仅鼠标"):engine.WifiMoving?(engine.KeyboardLive?"热点 · 鼠标和外接键盘":"热点 · 仅鼠标"):engine.Reconnecting?"蓝牙重连中 · F8 返回电脑":engine.State.Remote?(engine.KeyboardLive?"平板 · 鼠标和外接键盘":"平板 · 仅鼠标"):engine.Link==cable?"USB 已连接":r?"蓝牙已连接":engine.UseKeyboard&&engine.State.RecentRadio(Clock.Ms)?"蓝牙重连中":wifi.Fresh?"热点鼠标已连接":cable.Online?"USB 已连接":radio.Status=="蓝牙已连接"?"正在确认蓝牙鼠标":radio.Status;
  if(engine.Hot!=null&&engine.Hot.FastReady&&engine.Link==engine.Hot)state+=" · 低延迟";
  if(lastState!=state){lastState=state;hint.Text=intro.Text=state;tray.Text="跨屏鼠标  ·  "+state;Config.Log(state);}
  if(!panel.Visible||Clock.Ms-lastTick<150)return;
  lastTick=Clock.Ms;
  wstatus.Text=!Wireless?"未开启 · 需要平板无线调试":wifi.Fresh?"热点已就绪 · "+wifi.Width+" × "+wifi.Height:wifi.Status;
  board.Side=engine.State.Remote?engine.State.Side:engine.State.Mode;
  board.Percentage=engine.State.Remote?engine.State.ReturnPercent(Clock.Ms):engine.State.go.Progress(Clock.Ms,engine.State.Delay);
  board.Remote=engine.State.Remote;board.Linked=online;
  board.Route=engine.State.Remote?"在平板左侧或右侧贴边停留 2 秒即可返回":online?"朝平板一侧持续推 "+dwell.Text+"，停在边缘不会切换":"电脑通过蓝牙模拟鼠标";
  board.Invalidate();
  string label=radio.Enrollment?"在平板蓝牙设置中选择 "+Environment.MachineName+"，按系统提示配对。已配对后会尝试自动连接。":
   pin!=""?r?"在平板任一侧贴边停留 2 秒返回。按 F8 可立即返回。自动模式会根据你推鼠标的方向选择左边或右边。":"请保持两端蓝牙开启，等待平板重新连接。"+(cable.Online?"当前可用数据线操作。":""):
   "点「配对平板」开始首次连接。自动模式按推鼠标的方向判断左右，换边后可直接从另一边推过去。";
  if(r&&!radio.Enrollment){
   int u=radio.pace.Units;string ms=u>0?"蓝牙间隔 "+(u*1.25).ToString("0.##")+" 毫秒":"蓝牙已连接";
   label=ms+"　·　"+(engine.UseKeyboard?(radio.HasKeyboard?"外接键盘已就绪":"等待平板启用键盘"):"仅鼠标")+"\r\n平板左右任一侧贴边停留 2 秒返回，移开即可取消。";
  }
  if(engine.Link==cable)label="USB 已就绪。外接键盘按设置跟随，内置键盘留在电脑。";
  if(engine.Link==wifi)label="热点接管已就绪。外接键盘按托盘设置切换。\r\n蓝牙恢复后，松开按键和鼠标即可切回。";
  if(lastLabel!=label){detail.Text=lastLabel=label;}
  pair.Text=pin!=""?"解除绑定":radio.Enrollment?"取消配对等待":"配对平板";
 }
 protected override void ExitThreadCore(){
  if(quitting)return;quitting=true;
  StopManual();clip.Stop();timer.Stop();recovery.Dispose();engine.Dispose();tray.Visible=false;tray.Dispose();radio.Dispose();cable.Dispose();wifi.Dispose();panel.Dispose();
  base.ExitThreadCore();
 }
}
static class Program{
 [DllImport("user32.dll")]static extern bool SetProcessDpiAwarenessContext(IntPtr value);
 [STAThread] static void Main(string[] args){
  SetProcessDpiAwarenessContext(new IntPtr(-4));
  bool own;
  using(var m=new Mutex(true,@"Local\HarmonyPointer",out own))
  using(var e=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\ShowHarmonyPointer")){
   if(!own){e.Set();return;}
   if(Process.GetProcessesByName("跨屏鼠标").Length>0&&Process.GetCurrentProcess().ProcessName!="跨屏鼠标"){if(Array.IndexOf(args,"--tray")<0)MessageBox.Show("已有跨屏鼠标正在运行，请从托盘操作。","跨屏鼠标");return;}
   Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
   Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
   Profile.Load();
   if(Array.IndexOf(args,"--tray")<0 && (!Profile.Configured || Array.IndexOf(args,"--setup")>=0)){
    using(var window=new ProfileWindow()){
     if(window.ShowDialog()!=DialogResult.OK)return;
     if(Profile.UsbChanged){Config.Write("hot-address","");Config.Write("hot-pair","");}
    }
   }
   Desk desk=null;
   try{desk=new Desk(e,Array.IndexOf(args,"--tray")>=0);Application.Run(desk);}
   catch(Exception x){Config.Log(x.GetType().Name);}
   finally{if(desk!=null&&!desk.quitting)desk.ExitThread();m.ReleaseMutex();}
  }
 }
}
}
