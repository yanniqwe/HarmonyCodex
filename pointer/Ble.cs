using System;
using System.Text;
using System.Threading;
using System.Diagnostics;
using System.Security.Cryptography;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Storage.Streams;
using Windows.Foundation;
using System.Collections.Generic;
using G=Windows.Devices.Bluetooth.GenericAttributeProfile.GattCharacteristicProperties;

namespace CrossMouse {
interface IMouseLink {
 bool Online{get;} string Info{get;}
 void Move(int dx,int dy,int x,int y,int mask,int wheel);
 void Release();
}
sealed class Radio:IMouseLink,IDisposable {
 public volatile string Status="正在检查蓝牙";
 public volatile bool Publishing;public volatile int Delivered;
 public volatile bool Enrollment;
 public volatile string Pin;
 public Action<string> SavePin;
 public Action<string> Log=delegate{};
 static Guid U(int id){return new Guid(id,0,0x1000,0x80,0,0,0x80,0x5f,0x9b,0x34,0xfb);}
 static T Wait<T>(IAsyncOperation<T> job,int ms){
  long deadline=Clock.Ms+ms;
  while(job.Status==AsyncStatus.Started){
   if(Clock.Ms>=deadline){job.Cancel();throw new TimeoutException("蓝牙请求超时");}
   Thread.Sleep(2);
  }
  return job.GetResults();
 }
 static IBuffer Buffer(byte[] bytes){using(DataWriter w=new DataWriter()){w.WriteBytes(bytes);return w.DetachBuffer();}}
 // Report ID is stored in the Report Reference descriptor, not in a BLE payload.
 internal static readonly byte[] Map=new byte[]{
  0x05,0x01,0x09,0x02,0xA1,0x01,0x85,0x01,0x09,0x01,0xA1,0x00,
  0x05,0x09,0x19,0x01,0x29,0x03,0x15,0x00,0x25,0x01,0x95,0x03,0x75,0x01,0x81,0x02,
  0x95,0x01,0x75,0x05,0x81,0x03,0x05,0x01,0x09,0x30,0x09,0x31,
  0x15,0x81,0x25,0x7F,0x75,0x08,0x95,0x02,0x81,0x06,
  0x09,0x38,0x95,0x01,0x81,0x06,0xC0,0xC0,
  // Keyboard, report 2. Eight modifiers and up to six non-modifier keys.
  0x05,0x01,0x09,0x06,0xA1,0x01,0x85,0x02,0x05,0x07,
  0x19,0xE0,0x29,0xE7,0x15,0x00,0x25,0x01,0x75,0x01,0x95,0x08,0x81,0x02,
  0x95,0x01,0x75,0x08,0x81,0x01,0x95,0x06,0x75,0x08,0x15,0x00,0x26,0xFF,0,
  0x05,0x07,0x19,0x00,0x2A,0xFF,0x00,0x81,0x00,0xC0};
 GattLocalCharacteristic keyboard;
 volatile GattSubscribedClient keyPeer;
 public bool HasKeyboard{get{return keyPeer!=null&&peer!=null;}}
 public Pace pace;
 public volatile bool LowLatency=true;
 public volatile bool busy;
 public volatile int KeyAcks;public volatile int Generation;

 public volatile int Worst;
 static int SignStep(int d,int cap){return Math.Max(-cap,Math.Min(cap,d));}
 [System.Runtime.InteropServices.DllImport("winmm.dll")]static extern uint timeBeginPeriod(uint ms);
 [System.Runtime.InteropServices.DllImport("winmm.dll")]static extern uint timeEndPeriod(uint ms);
 long nextKeep;

 long sampleFrom;
 int samples;
 long sampleTotal;
 public void Keep(){
  long now=Clock.Ms;
  if(HasKeyboard&&!busy&&now-nextKeep>=0&&now-LastPacket>7000){
   nextKeep=now+9000;Keys(new byte[8]);
  }
 }

 public volatile int Period;
 long lastPacket;
 public long LastPacket {get{return Interlocked.Read(ref lastPacket);}}
 public void Boost(string id){if(pace!=null)pace.Set(id);}
 public void Keys(byte[] data){
  lock(sync){
   if(!HasKeyboard)return;
   var copy=(byte[])data.Clone();
   if(packets.Count>150){packets.Clear();copy=new byte[8];}
   packets.AddLast(new Packet(0,0,0,0){Key=copy});
  }wake.Set();
 }
 GattServiceProvider hid;
 GattLocalCharacteristic report,boot;
 volatile GattSubscribedClient peer;
 volatile GattLocalCharacteristic tx;
 volatile bool stop,bootMode;
 volatile int epoch;
 readonly object sync=new object();
 readonly LinkedList<Packet> packets=new LinkedList<Packet>();
 readonly AutoResetEvent wake=new AutoResetEvent(false);
 readonly AutoResetEvent changed=new AutoResetEvent(false);
 Thread manager;
 long enrollUntil,advAt;
 volatile bool confirmed;
 public bool Online{get{return peer!=null&&confirmed;}}
 public string Info{get{return Status;}}
 public void Open(string pin,bool add){
  Pin=pin;pace=new Pace(this);
  if(add) Pair();
  manager=new Thread(Loop);manager.IsBackground=true;manager.Name="BLE";manager.Start();
  var sender=new Thread(Send);sender.IsBackground=true;sender.Name="HID";sender.Start();
 }
 public void Pair(){Interlocked.Exchange(ref enrollUntil,Clock.Ms+180000);Enrollment=true;changed.Set();}
 public void Forget(){Drop();Enrollment=false;changed.Set();} public void CancelPair(){Enrollment=false;changed.Set();}
 GattLocalCharacteristic Add(GattServiceProvider service,int id,G props,byte[] val){
  var p=new GattLocalCharacteristicParameters();
  p.CharacteristicProperties=props;
  p.ReadProtectionLevel=GattProtectionLevel.EncryptionRequired;
  p.WriteProtectionLevel=GattProtectionLevel.EncryptionRequired;
  if(val!=null) p.StaticValue=Buffer(val);
  var r=Wait(service.Service.CreateCharacteristicAsync(U(id),p),4000);
  if(r.Error!=BluetoothError.Success) throw new Exception("特征 "+id.ToString("X")+" "+r.Error);
  return r.Characteristic;
 }
 GattServiceProvider Provider(int uuid){
  var r=Wait(GattServiceProvider.CreateAsync(U(uuid)),5000);
  if(r.Error!=BluetoothError.Success)throw new Exception("服务 "+uuid.ToString("X")+" "+r.Error);
  return r.ServiceProvider;
 }
 void Setup(){
  var a=Wait(BluetoothAdapter.GetDefaultAsync(),5000);
  if(a==null||!a.IsPeripheralRoleSupported)throw new Exception("电脑蓝牙外设模式不可用");
  hid=Provider(0x1812);
  Add(hid,0x2a4a,G.Read,new byte[]{0x11,0x01,0x00,0x02});
  Add(hid,0x2a4b,G.Read,Map);
  Add(hid,0x2a4c,G.WriteWithoutResponse,null).WriteRequested+=Control;
  var protocol=Add(hid,0x2a4e,G.Read|G.WriteWithoutResponse,null);
  protocol.ReadRequested+=ReadProtocol;protocol.WriteRequested+=Protocol;
  report=Add(hid,0x2a4d,G.Read|G.Notify,new byte[4]);
  var dp=new GattLocalDescriptorParameters();
  dp.ReadProtectionLevel=GattProtectionLevel.EncryptionRequired;
  dp.StaticValue=Buffer(new byte[]{1,1});
  var rd=Wait(report.CreateDescriptorAsync(U(0x2908),dp),5000);
  if(rd.Error!=BluetoothError.Success)throw new Exception("鼠标描述符 "+rd.Error);
  boot=Add(hid,0x2a33,G.Read|G.Notify,new byte[3]);
  keyboard=Add(hid,0x2a4d,G.Read|G.Notify,new byte[8]);
  var kd=new GattLocalDescriptorParameters();
  kd.ReadProtectionLevel=GattProtectionLevel.EncryptionRequired;
  kd.StaticValue=Buffer(new byte[]{2,1});
  var kr=Wait(keyboard.CreateDescriptorAsync(U(0x2908),kd),5000);
  if(kr.Error!=BluetoothError.Success)throw new Exception("Keyboard report "+kr.Error);
  keyboard.SubscribedClientsChanged+=Subscribers;
  report.SubscribedClientsChanged+=Subscribers;boot.SubscribedClientsChanged+=Subscribers;
  hid.AdvertisementStatusChanged+=AdChanged;
  // Battery service is optional here. No invented charge data.
  Log("HID ready");
 }
 void AdChanged(GattServiceProvider p,GattServiceProviderAdvertisementStatusChangedEventArgs a){
  if(a.Status!=GattServiceProviderAdvertisementStatus.Aborted||a.Error!=BluetoothError.Success)Log("BLE "+a.Status+" "+a.Error); changed.Set();
 }
 void Subscribers(GattLocalCharacteristic c,object e){changed.Set();}
 void Control(GattLocalCharacteristic c,GattWriteRequestedEventArgs a){HandleWrite(a,false);}
 void Protocol(GattLocalCharacteristic c,GattWriteRequestedEventArgs a){HandleWrite(a,true);}
 void HandleWrite(GattWriteRequestedEventArgs a,bool protocol){
  var d=a.GetDeferral();try{
   var r=Wait(a.GetRequestAsync(),2000);if(r==null)return;
   if(protocol&&r.Value.Length==1){var dr=DataReader.FromBuffer(r.Value);bootMode=dr.ReadByte()==0;changed.Set();}
   if(r.Option==GattWriteOption.WriteWithResponse)r.Respond();
  }catch{}finally{d.Complete();}
 }
 void ReadProtocol(GattLocalCharacteristic c,GattReadRequestedEventArgs a){
  var d=a.GetDeferral();try{var r=Wait(a.GetRequestAsync(),2000);if(r!=null)r.RespondWithValue(Buffer(new byte[]{bootMode?(byte)0:(byte)1}));}catch{}finally{d.Complete();}
 }
 static string Key(string id){
  using(var hash=SHA256.Create())return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(id))).Replace("-","");
 }
 void Drop(){
  lock(sync){if(peer!=null)Generation++;confirmed=false;peer=null;keyPeer=null;tx=null;epoch++;packets.Clear();}
 }
 string last="",links="";
 void Poll(){
  if(Enrollment&&Clock.Ms>Interlocked.Read(ref enrollUntil))Enrollment=false;
  var ch=(bootMode&&boot.SubscribedClients.Count>0)||report.SubscribedClients.Count==0?boot:report;
  string clients="Clients "+report.SubscribedClients.Count+" / "+boot.SubscribedClients.Count+" / keyboard "+keyboard.SubscribedClients.Count;
  foreach(var c in ch.SubscribedClients)clients+=" "+c.Session.SessionStatus+" "+(Key(c.Session.DeviceId.Id)==Pin?"known":"new");
  if(links!=clients){links=clients;Log(links);}
  GattSubscribedClient found=null;
  string identity="";
  foreach(var c in ch.SubscribedClients){
   if(c.Session.SessionStatus!=GattSessionStatus.Active)continue;
   string key=Key(c.Session.DeviceId.Id);
   if(key==Pin){found=c;identity=key;break;}
   if(!Enrollment||!String.IsNullOrEmpty(Pin))continue;
   if(ch.SubscribedClients.Count>1){Status="有多个连接，请只保留平板";return;}
   var device=Wait(BluetoothLEDevice.FromIdAsync(c.Session.DeviceId.Id),2500);
   if(device==null){Status="等待系统确认配对";continue;}
   bool paired=device.DeviceInformation.Pairing.IsPaired;
   device.Dispose();
   if(!paired){Status="请完成蓝牙配对";return;}
   found=c;identity=key;break;
  }
  if(found!=null){
   if(identity!=Pin){if(!Enrollment||Pin.Length!=0)return;if(SavePin!=null)SavePin(identity); Pin=identity;Log("Paired peer pinned");}
   Enrollment=false;
   if(peer==null||tx!=ch||last!=identity){
    Drop();last=identity;tx=ch;peer=found;Release();Log("Mouse subscribed");
   }
   GattSubscribedClient k=null;
   foreach(var client in keyboard.SubscribedClients)if(client.Session.SessionStatus==GattSessionStatus.Active&&Key(client.Session.DeviceId.Id)==identity){k=client;break;}
   if(k==null)keyPeer=null;
   else if(keyPeer==null){keyPeer=k;Keys(new byte[8]);Log("External keyboard ready");nextKeep=Clock.Ms+9000;}
   Boost(LowLatency?found.Session.DeviceId.Id:null);
   Status="蓝牙已连接";return;
  }
  if(peer!=null){Drop();Log("Mouse disconnected");} if(Clock.Ms-LastPacket>8000)Boost(null);
  if(Publishing && hid.AdvertisementStatus!=GattServiceProviderAdvertisementStatus.Started &&
    hid.AdvertisementStatus!=GattServiceProviderAdvertisementStatus.StartedWithoutAllAdvertisementData) {
     if(Clock.Ms-advAt>6000)throw new Exception("蓝牙广播中断");Status="启动蓝牙广播";return;
  }
  Status=Enrollment?"等待平板配对":String.IsNullOrEmpty(Pin)?"尚未配对":"等待平板自动重连";
 }
 void Loop(){
  while(!stop){
   try{
    Setup();
    while(!stop){
     bool enable=Enrollment||!String.IsNullOrEmpty(Pin);
     if(enable&&!Publishing){
      if(Publishing)hid.StopAdvertising();
      advAt=Clock.Ms;
      var adv=new GattServiceProviderAdvertisingParameters();
      adv.IsConnectable=true;adv.IsDiscoverable=true;
      hid.StartAdvertising(adv);Publishing=true;
     }else if(!enable&&Publishing){hid.StopAdvertising();Publishing=false;}
     Poll();Keep();
     changed.WaitOne(busy||peer==null&&Pin.Length!=0&&Clock.Ms-LastPacket<18000?70:250);
    }
   }catch(Exception e){Status="蓝牙暂不可用";Log(e.GetType().Name);}
   Drop();try{if(hid!=null){hid.AdvertisementStatusChanged-=AdChanged;if(Publishing)hid.StopAdvertising();}}catch{}
   Publishing=false;hid=null;report=null;boot=null;
   if(!stop){changed.Reset();changed.WaitOne(4000);}
  }
 }
 struct Packet{
  public int X,Y,M,W;public byte[] Key;
  public Packet(int x,int y,int m,int w){X=x;Y=y;M=m;W=w;Key=null;}
 }
 static int Clamp(int i){return Math.Max(-127,Math.Min(127,i));}
 public void Move(int dx,int dy,int x,int y,int mask,int wheel){
  if(peer==null)return;
  lock(sync){
   if(peer==null)return;
   if(packets.Count>=600){packets.Clear();packets.AddLast(new Packet(0,0,0,0));if(HasKeyboard)packets.AddLast(new Packet(0,0,0,0){Key=new byte[8]});}
   if(packets.Count>0&&packets.Last.Value.Key==null&&wheel==0){
    Packet z=packets.Last.Value;
    if(z.W==0&&z.M==mask&&Math.Abs(z.X)<360&&Math.Abs(z.Y)<360&&Math.Abs(dx)<360){
     z.X+=dx;z.Y+=dy;packets.Last.Value=z;return;
    }
   }
   packets.AddLast(new Packet(dx,dy,mask,wheel));
  }wake.Set();
 }
 public void Release(){
  lock(sync){packets.Clear();epoch++;if(peer!=null)packets.AddLast(new Packet(0,0,0,0));if(HasKeyboard)packets.AddLast(new Packet(0,0,0,0){Key=new byte[8]});}
  wake.Set();
 }
 void Notify(GattLocalCharacteristic ch,GattSubscribedClient dst,byte[] bytes){
  long start=Clock.Ms;
  using(var complete=new ManualResetEventSlim(false)){
   var req=ch.NotifyValueAsync(Buffer(bytes),dst);
   req.Completed=(o,status)=>{try{complete.Set();}catch(ObjectDisposedException){}};
   if(!complete.Wait(300)){req.Cancel();throw new TimeoutException();}
   var result=req.GetResults();
   if(result.Status!=GattCommunicationStatus.Success)throw new Exception("send failed");
  }
  long end=Clock.Ms;
  Interlocked.Exchange(ref lastPacket,end);
  Period=(int)(end-start);
  if(busy&&bytes.Length<=4){
   if(sampleFrom==0){sampleFrom=start;samples=0;sampleTotal=0;Worst=0;}
   sampleTotal+=Period;Worst=Math.Max(Worst,Period);samples++;
   if(samples>=160||(end-sampleFrom>2500&&samples>=24)){
    Log("BLE ack: "+samples+" mean "+(sampleTotal*1.0/samples).ToString("0.0")+" ms, max "+Worst+" ms");sampleFrom=0;
   }
  }else if(!busy)sampleFrom=0;
 }
 void Send(){
  bool precise=false;
  long last=0;
  while(!stop){
   wake.WaitOne(180);
   if(precise!=busy){if(busy)timeBeginPeriod(1);else timeEndPeriod(1);precise=busy;}
   while(!stop&&peer!=null){
    // Shape movement to the connection interval instead of issuing 8,000 tiny writes/s.
    bool motion=false;
    lock(sync)if(packets.Count>0){var h=packets.First.Value;motion=h.Key==null&&h.W==0&&(h.X!=0||h.Y!=0)&&Math.Abs(h.X)<400;}
    if(motion){
     int targetMs=pace.Units>8?8:6;
     int left=(int)(targetMs-(Clock.Ms-last));
     if(left>0)Thread.Sleep(left);
    }
    Packet p;int ver;GattLocalCharacteristic target;GattSubscribedClient dst;
    lock(sync){
     if(packets.Count==0||peer==null)break;
     p=packets.First.Value;packets.RemoveFirst();ver=epoch;target=tx;dst=peer;
     while(p.Key==null&&packets.Count>0&&packets.First.Value.Key==null&&packets.First.Value.M==p.M&&Math.Abs(p.X)<260&&Math.Abs(p.Y)<260&&Math.Abs(packets.First.Value.X)<400){
      Packet n=packets.First.Value;packets.RemoveFirst();p.X+=n.X;p.Y+=n.Y;p.W+=n.W;
     }
    }
    try{
     if(p.Key!=null){
      dst=keyPeer;if(dst==null||epoch!=ver)continue;
      Notify(keyboard,dst,p.Key);KeyAcks++;continue;
     }
     do{
      int x=Clamp(p.X),y=Clamp(p.Y),w=Clamp(p.W);
      byte[] data=target==boot?new byte[]{(byte)p.M,(byte)x,(byte)y}:new byte[]{(byte)p.M,(byte)x,(byte)y,(byte)w};
      if(epoch!=ver)break;
      last=Clock.Ms;
      Notify(target,dst,data);
      if(!confirmed){
       lock(sync){if(peer==dst&&epoch==ver){confirmed=true;Log("Mouse ready");}}
      }
      Delivered++;p.X-=x;p.Y-=y;p.W-=w;
     }while(epoch==ver&&(p.X!=0||p.Y!=0||p.W!=0));
    }catch(Exception e){Log("HID "+e.GetType().Name);if(epoch==ver)Drop();changed.Set();break;}
   }
  }
  if(precise)timeEndPeriod(1);
 }
 public void Dispose(){Release();Thread.Sleep(40);stop=true;if(pace!=null)pace.Dispose();changed.Set();wake.Set();if(manager!=null)manager.Join(600);}
}
static class Clock{public static long Ms{get{return Stopwatch.GetTimestamp()*1000/Stopwatch.Frequency;}}}
}





