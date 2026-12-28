using System;
using System.Threading;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Foundation;
namespace CrossMouse {
sealed class Pace:IDisposable{
 readonly Radio radio;
 readonly AutoResetEvent kick=new AutoResetEvent(false);
 volatile bool stop;
 volatile string id;
 int interval;
 public int Units{get{return Interlocked.CompareExchange(ref interval,0,0);}}
 public Pace(Radio r){radio=r;var t=new Thread(Loop);t.IsBackground=true;t.Start();}
 public void Set(string s){if(id!=s){id=s;kick.Set();}}
 void Loop(){
  while(!stop){
   string key=id;
   try{
    if(!string.IsNullOrEmpty(key)){
     var op=BluetoothLEDevice.FromIdAsync(key);
     for(int n=0;n<300&&op.Status==AsyncStatus.Started;n++)Thread.Sleep(10);
     if(op.Status!=AsyncStatus.Completed){op.Cancel();throw new Exception("BLE device not available");}
     using(var dev=op.GetResults()){
      if(dev==null)throw new Exception("BLE unavailable");
      using(var perf=dev.RequestPreferredConnectionParameters(BluetoothLEPreferredConnectionParameters.ThroughputOptimized)){
       int n=0;
       while(!stop&&key==id){
        int current=dev.GetConnectionParameters().ConnectionInterval;
        if(Interlocked.Exchange(ref interval,current)!=current)radio.Log("BLE interval "+(current*1.25)+" ms");
        if(n++>12&&current>15)break;
        kick.WaitOne(1150);
       }
      }
     }
    }
   }catch(Exception ex){radio.Log("Timing: "+ex.GetType().Name);}
   if(stop)break;
   if(id==key)kick.WaitOne(string.IsNullOrEmpty(id)?2500:2000);
  }
 }
 public void Dispose(){stop=true;kick.Set();}
}
}
