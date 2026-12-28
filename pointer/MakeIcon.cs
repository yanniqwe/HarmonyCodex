using System;using System.Drawing;using System.Drawing.Drawing2D;using System.Drawing.Imaging;using System.IO;
class Logo{
 static byte[] Paint(int size){
  using(var b=new Bitmap(size,size))using(var g=Graphics.FromImage(b))using(var m=new MemoryStream()){
   g.SmoothingMode=SmoothingMode.AntiAlias;g.ScaleTransform(size/64f,size/64f);
   using(var p=new GraphicsPath()){
    p.AddArc(1,1,28,28,180,90);p.AddArc(35,1,28,28,270,90);p.AddArc(35,35,28,28,0,90);p.AddArc(1,35,28,28,90,90);p.CloseFigure();
    using(var fill=new LinearGradientBrush(new Rectangle(0,0,64,64),Color.FromArgb(0,168,146),Color.FromArgb(0,92,99),70))g.FillPath(fill,p);
   }
   using(var a=new SolidBrush(Color.FromArgb(160,255,237)))g.FillRectangle(a,29,9,5,46);
   using(var pen=new Pen(Color.White,4)){g.DrawLine(pen,10,31,24,31);g.DrawLine(pen,16,24,9,31);g.DrawLine(pen,9,31,16,38);}
   g.FillPolygon(Brushes.White,new[]{new Point(38,17),new Point(59,35),new Point(49,36),new Point(55,48),new Point(49,51),new Point(43,39),new Point(37,46)});
   b.Save(m,ImageFormat.Png);return m.ToArray();
  }
 }
 static void Main(){
  int[] n={16,20,24,32,48,64,128,256};byte[][] a=new byte[n.Length][];
  using(var f=new BinaryWriter(File.Create("pointer.ico"))){
   f.Write((short)0);f.Write((short)1);f.Write((short)n.Length);int pos=6+n.Length*16;
   for(int i=0;i<n.Length;i++){a[i]=Paint(n[i]);f.Write((byte)n[i]);f.Write((byte)n[i]);f.Write((short)0);f.Write((short)1);f.Write((short)32);f.Write(a[i].Length);f.Write(pos);pos+=a[i].Length;}
   foreach(var b in a)f.Write(b);
  }
 }
}
