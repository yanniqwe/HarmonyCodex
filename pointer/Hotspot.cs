using System;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Security.Cryptography;
using Windows.Networking.Connectivity;
using Windows.Networking.NetworkOperators;

namespace CrossMouse {
sealed class Hotspot {
 public static string Digest(string s){
  using(var hash=SHA256.Create())return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(s))).Replace("-","");
 }
 internal static bool Split(string endpoint,out string address,out int port){
  address="";port=0;
  if(String.IsNullOrEmpty(endpoint))return false;
  var m=Regex.Match(endpoint,@"\A((?:[0-9]{1,3}\.){3}[0-9]{1,3}):([1-9][0-9]{0,4})\z");
  if(!m.Success)return false;
  IPAddress ip;
  if(!IPAddress.TryParse(m.Groups[1].Value,out ip)||ip.ToString()!=m.Groups[1].Value)return false;
  byte[] bytes=ip.GetAddressBytes();
  if(bytes[0]!=10 && !(bytes[0]==172 && bytes[1]>=16 && bytes[1]<=31)
      && !(bytes[0]==192 && bytes[1]==168))return false;
  if(bytes[3]==0||bytes[3]==255)return false;
  address=ip.ToString();port=int.Parse(m.Groups[2].Value);
  return port>=1024&&port<=65535;
 }
 internal static string Active(string address){
  try{
   foreach(var p in NetworkInformation.GetConnectionProfiles()){
    if(p.NetworkAdapter==null)continue;
    NetworkOperatorTetheringManager mgr;
    try{mgr=NetworkOperatorTetheringManager.CreateFromConnectionProfile(p);}catch{continue;}
    if(mgr.TetheringOperationalState!=TetheringOperationalState.On)continue;
    foreach(var client in mgr.GetTetheringClients()){
     if(string.IsNullOrWhiteSpace(client.MacAddress))continue;
     foreach(var h in client.HostNames){
      if(h.CanonicalName==address)return Digest("CrossMouse pair|"+client.MacAddress.ToUpperInvariant());
     }
    }
   }
  }catch{}
  return "";
 }
}
}
