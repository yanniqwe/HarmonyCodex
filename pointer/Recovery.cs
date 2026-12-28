using System;
using System.Threading;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Devices.Enumeration;
using Windows.Foundation;

namespace CrossMouse {
// Only the previously pinned, still paired Bluetooth endpoint is eligible.
sealed class Recovery:IDisposable {
 static T Wait<T>(IAsyncOperation<T> op){
  int n=0;while(op.Status==AsyncStatus.Started&&n++<480)Thread.Sleep(10);
  if(op.Status!=AsyncStatus.Completed){op.Cancel();throw new TimeoutException();}return op.GetResults();
 }
 internal static void RequestSession(string pin,Func<bool> needed,int ms,Action<string> log){
  if(pin.Length!=64||!needed())return;
  foreach(var d in Wait(DeviceInformation.FindAllAsync(BluetoothLEDevice.GetDeviceSelectorFromPairingState(true)))){
   if(Hotspot.Digest(d.Id)!=pin||!needed())continue;
   using(var b=Wait(BluetoothLEDevice.FromIdAsync(d.Id))){
    if(b==null||!b.DeviceInformation.Pairing.IsPaired||!needed())return;
    using(var c=Wait(GattSession.FromDeviceIdAsync(b.BluetoothDeviceId))){
     if(c==null||!c.CanMaintainConnection||!needed())return;
     c.MaintainConnection=true;
     long until=Clock.Ms+ms;
     bool showed=false;
     while(Clock.Ms<until&&needed()){
      if(!showed&&c.SessionStatus==GattSessionStatus.Active){log("BLE transport active, waiting for HID");showed=true;}
      Thread.Sleep(350);
     }
    }
   }
   return;
  }
 }
 internal volatile bool Enabled,Connected,HasBackup;
 internal static int Window(bool backup){return backup?43000:10000;}
 internal volatile string Pin="";
 volatile bool stopping;
 internal void Start(){
  new Thread(Loop){IsBackground=true,Name="Paired device recovery"}.Start();
 }
 internal static int Delay(int attempt){
  return attempt==0?5000:attempt==1?23000:attempt==2?65000:150000;
 }
 internal static bool MayTry(bool enabled,bool connected,string pin,int attempt){
  return enabled&&!connected&&pin!=null&&pin.Length==64&&attempt>=0&&attempt<4;
 }
 void Loop(){
  string last="";long since=0;int attempt=0;
  while(!stopping){
   Thread.Sleep(450);
   string pin=Pin;
   if(pin!=last||!Enabled||Connected){since=0;attempt=0;last=pin;}
   if(!MayTry(Enabled,Connected,pin,attempt))continue;
   if(since==0)since=Clock.Ms;
   if(Clock.Ms-since<Delay(attempt))continue;
   attempt++;
   try{RequestSession(pin,()=>!stopping&&Enabled&&!Connected&&Pin==pin,Window(HasBackup),Config.Log);}
   catch(Exception ex){Config.Log("Reconnect "+ex.GetType().Name);}
   since=Clock.Ms;
  }
 }
 public void Dispose(){stopping=true;}
}
}
