using System;
using System.Text;
using System.Collections.Generic;
namespace CrossMouse {
// USB HID usage -> OpenHarmony KeyEvent::KEYCODE_*.
// Never translate typed characters into text or shell commands.
sealed class PadInput {
 static readonly int[] Mods={2072,2047,2045,2076,2073,2048,2046,2077};
 static readonly int[] Edit={2054,2070,2055,2049,2050,2057,2058,2059,2060,2061,2061,2062,2063,2056,2043,2044,2064,2074};
 static readonly int[] Nav={2079,2075,2080,2083,2081,2068,2071,2082,2069,2015,2014,2013,2012};
 internal static int Code(int u){
  if(u>=224&&u<=231)return Mods[u-224];
  if(u>=4&&u<=29)return 2017+u-4;
  if(u>=30&&u<=39)return 2000+(u-29)%10;
  if(u>=40&&u<58)return Edit[u-40];
  if(u>=58&&u<=69)return 2090+u-58;
  if(u>=70&&u<=82)return Nav[u-70];
  if(u>=89&&u<=97)return 2104+u-89;
  switch(u){
   case 83:return 2102;case 84:return 2113;case 85:return 2114;case 86:return 2115;
   case 87:return 2116;case 88:return 2119;case 98:return 2103;case 99:return 2117;
   case 100:return 2061;case 101:return 2067;default:return 0;
  }
 }
 internal static string Chord(int usage,int mods){
  int code=Code(usage);
  if(code==0||mods<0||mods>255)return "";
  if(usage>=224)mods&=~(1<<(usage-224));
  var s=new StringBuilder();
  for(int i=0;i<8;i++)if((mods&(1<<i))!=0)s.Append(" -d ").Append(Mods[i]);
  s.Append(" -d ").Append(code).Append(" -u ").Append(code);
  for(int i=7;i>=0;i--)if((mods&(1<<i))!=0)s.Append(" -u ").Append(Mods[i]);
  return s.ToString();
 }
 int modifiers,solo;
 readonly HashSet<int> pressed=new HashSet<int>();
 internal bool Held { get{return modifiers!=0||pressed.Count!=0;} }
 internal int Mask {get{return modifiers;}}
 internal void Reset(){pressed.Clear();modifiers=solo=0;}
 internal void CancelSolo(){solo=0;}
 internal int Observe(int u,bool up){
  if(Code(u)==0)return 0;
  if(u>=224){
   int bit=1<<(u-224);
   if(!up){
    if((modifiers&bit)!=0)return 0;
    solo=Held?0:bit;modifiers|=bit;return 0;
   }
   bool tap=(solo==bit&&(modifiers&bit)!=0);modifiers&=~bit;solo=0;
   return tap?u:0;
  }
  if(up){pressed.Remove(u);return 0;}
  solo=0;pressed.Add(u);return u;
 }
}
enum Route { None, Bluetooth, Hotspot }
sealed class Handoff {
 long upSince=-1;
 internal void Clear(){upSince=-1;}
 internal bool Stable(long now){return upSince>=0&&now-upSince>=450;}
 internal Route Choose(bool onWifi,bool ble,bool wifi,bool busy,long now){
  if(!ble)upSince=-1;
  if(!onWifi)return ble?Route.Bluetooth:wifi?Route.Hotspot:Route.None;
  if(!wifi)return ble?Route.Bluetooth:Route.None;
  if(!ble)return Route.Hotspot;
  if(upSince<0)upSince=now;
  return Stable(now)&&!busy?Route.Bluetooth:Route.Hotspot;
 }
}
}

