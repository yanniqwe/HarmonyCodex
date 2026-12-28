using System;
using CrossMouse;
class Tests2 {
 static int n;
 static void Check(bool yes){if(!yes)throw new Exception("failed "+(n+1));n++;}
 static bool zero(byte[] b){if(b==null||b.Length!=8)return false;foreach(var v in b)if(v!=0)return false;return true;}
 static void Main(){
  const string example=@"\\?\HID#SAMPLE#FIRST";
  var digest=Profile.Fingerprint(example);
  Check(digest.Length==64&&Profile.Matches(example,digest));
  Check(Profile.Matches(example.ToLowerInvariant(),digest));
  Check(!Profile.Matches(example+"-OTHER",digest));
  Check(!Profile.Matches(example,""));
  Check(!Profile.Matches("",digest));
  Check(!Profile.Matches("unknown",""));
  var k=new KeyReport();
  Check(k.Input(0x1d,false,false)[0]==1);
  Check(k.Input(0x2e,false,false)[2]==6);
  Check(k.Input(0x2e,false,false)==null);
  Check(k.Input(0x2e,false,true)[0]==1);
  Check(zero(k.Input(0x1d,false,true)));
  Check(k.Input(0x38,true,false)[0]==64);
  Check(zero(k.Input(0x38,true,true)));
  for(int sc=1;sc<84;sc++){
   var press=k.Input(sc,false,false);
   if(press!=null){Check(!zero(press));Check(zero(k.Input(sc,false,true)));}
  }
  for(int sc=1;sc<94;sc++){
   var press=k.Input(sc,true,false);
   if(press!=null){Check(!zero(press));Check(zero(k.Input(sc,true,true)));}
  }
  Check(KeyReport.Usage(0x48,true)==82);
  Check(KeyReport.Usage(0x53,true)==76);
  Check(KeyReport.Usage(0x35,false)==56);
  Check(KeyReport.Usage(0x1c,true)==88);
  Check(KeyReport.Usage(0x20,false)==7);
  Check(KeyReport.Usage(0x2a,false)==225);
  Console.WriteLine("PASS "+n);
 }
}
