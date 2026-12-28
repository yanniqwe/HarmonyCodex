using System;
using System.Drawing;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Windows.Forms;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
namespace CrossMouse {
sealed class TextBridge {
 [DllImport("user32.dll")]static extern uint GetClipboardSequenceNumber();
 readonly string node,script,endpoint;
 readonly NotifyIcon tray;
 bool busy;
 public bool Active=true;
 TextBridge(string exe,string file,string address,NotifyIcon icon){
  node=exe;script=file;endpoint=address;tray=icon;
 }
 internal static bool Private(string host,string port){
  IPAddress addr;int n;
  if(!IPAddress.TryParse(host,out addr)||addr.ToString()!=host||!int.TryParse(port,out n)||port!=n.ToString()||n<1024||n>65535)return false;
  var b=addr.GetAddressBytes();
  return b.Length==4&&(b[0]==10||b[0]==172&&b[1]>=16&&b[1]<=31||b[0]==192&&b[1]==168);
 }
 public static TextBridge Setup(NotifyIcon icon){
  string root=AppDomain.CurrentDomain.BaseDirectory;
  string file=Path.Combine(root,"exchange","clip.cjs");
  if(!File.Exists(file))file=Path.GetFullPath(Path.Combine(root,"..","exchange","clip.cjs"));
  if(!File.Exists(file)){MessageBox.Show("请保留配套的 exchange 目录。");return null;}
  using(var choose=new OpenFileDialog{Title="选择本机可信的 node.exe",Filter="Node.js|node.exe",RestoreDirectory=true})
  using(var form=new Form{Text="本次允许跨屏文字",ClientSize=new Size(400,182),FormBorderStyle=FormBorderStyle.FixedDialog,StartPosition=FormStartPosition.CenterScreen,MaximizeBox=false,MinimizeBox=false}){
   if(choose.ShowDialog()!=DialogResult.OK||!Path.GetFileName(choose.FileName).Equals("node.exe",StringComparison.OrdinalIgnoreCase))return null;
   var desc=new Label{Text="填写已配对平板文字服务的 IPv4 和端口，用冒号分隔。\n在平板一侧按 Ctrl + Alt + V 发送电脑剪贴板纯文本，\n按 Ctrl + Alt + C 取回并替换电脑剪贴板。",Left=16,Top=14,Width=370,Height=67};
   var edit=new TextBox{Left=16,Top=88,Width=365};
   var ok=new Button{Text="本次启用",Left=276,Top=130,Width=102,Height=32,Enabled=false,DialogResult=DialogResult.OK};
   edit.TextChanged+=(o,e)=>{var parts=edit.Text.Trim().Split(':');ok.Enabled=parts.Length==2&&Private(parts[0],parts[1]);};
   form.Controls.AddRange(new Control[]{desc,edit,ok});form.AcceptButton=ok;
   if(form.ShowDialog()!=DialogResult.OK)return null;
   return new TextBridge(choose.FileName,file,edit.Text.Trim().Replace(':',' '),icon);
  }
 }
 static readonly UTF8Encoding Utf=new UTF8Encoding(false,true);
 string Transfer(bool send,string value){
  var psi=new ProcessStartInfo(node,"\""+script+"\" "+(send?"push ":"pull ")+endpoint){
    WorkingDirectory=Path.GetDirectoryName(script),UseShellExecute=false,CreateNoWindow=true,
    RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Utf};
  using(var p=Process.Start(psi)){
   var output=p.StandardOutput.ReadToEndAsync();p.BeginErrorReadLine();
   var input=Task.Run(()=>{try{var bytes=Utf.GetBytes(value);p.StandardInput.BaseStream.Write(bytes,0,bytes.Length);}finally{p.StandardInput.Close();}});
   if(!p.WaitForExit(12000)){try{p.Kill();}catch{}throw new IOException();}
   if(p.ExitCode!=0||!Task.WaitAll(new Task[]{input,output},1500))throw new IOException();
   return output.Result;
  }
 }
 public async void Request(bool send){
  if(!Active||busy)return;
  busy=true;string msg="未传输，请检查配对、文字长度或有效期。";
  try{
   uint before=GetClipboardSequenceNumber();
   string data=send?Clipboard.GetText(TextDataFormat.UnicodeText):"";
   if(send&&(data.Length==0||data.IndexOf('\0')>=0||Utf.GetByteCount(data)>32768))return;
   string result=await Task.Run(()=>Transfer(send,data));
   if(!Active)return;
   if(send)msg="已暂存，请在平板的跨屏文字页取回。";
   else if(before!=GetClipboardSequenceNumber())msg="剪贴板已变化，本次未覆盖，请重新发送。";
   else if(result.Length>0&&Utf.GetByteCount(result)<=32768&&result.IndexOf('\0')<0){
    Clipboard.SetText(result,TextDataFormat.UnicodeText);msg="已复制到电脑。";
   }
  }catch{}finally{busy=false;if(Active)try{tray.ShowBalloonTip(2000,"跨屏文字",msg,ToolTipIcon.Info);}catch{}}
 }
}
}
