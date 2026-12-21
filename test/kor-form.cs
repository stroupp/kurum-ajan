// Öğe bilgisi vermeyen, her şeyi kendi çizen pencere (Citrix ya da eski arayüzler gibi). Olayları dosyaya yazar.
using System; using System.Drawing; using System.IO; using System.Windows.Forms;
class Kor : Form {
  string dosya; string yazi = ""; Color durum = Color.LightGray;
  Rectangle mavi = new Rectangle(40, 40, 170, 50), yesil = new Rectangle(330, 180, 170, 50), alan = new Rectangle(40, 180, 230, 40), kutu = new Rectangle(330, 40, 170, 50);
  Kor(string d) { dosya = d; Text = "Kurum Kör Uygulama"; ClientSize = new Size(560, 280); StartPosition = FormStartPosition.Manual; Left = 30; Top = 30; DoubleBuffered = true; KeyPreview = true; AutoScaleMode = AutoScaleMode.None; }
  void Yaz(string s) { File.AppendAllText(dosya, s + "\n"); Invalidate(); }
  protected override void OnPaint(PaintEventArgs e) {
    var g = e.Graphics; g.Clear(Color.White); g.FillRectangle(new SolidBrush(Color.FromArgb(30, 90, 220)), mavi); g.FillRectangle(new SolidBrush(Color.FromArgb(20, 160, 60)), yesil);
    g.FillRectangle(new SolidBrush(Color.FromArgb(250, 220, 90)), alan); g.FillRectangle(new SolidBrush(durum), kutu); g.DrawString(yazi, Font, Brushes.Black, alan.X + 6, alan.Y + 10);
  }
  protected override void OnMouseDown(MouseEventArgs e) {
    if (mavi.Contains(e.Location)) { durum = Color.FromArgb(220, 30, 200); Yaz("mavi"); } else if (yesil.Contains(e.Location)) Yaz("yesil"); else if (alan.Contains(e.Location)) Yaz("alan"); else Yaz("bos " + e.X + "," + e.Y);
  }
  protected override void OnKeyPress(KeyPressEventArgs e) { if (e.KeyChar >= ' ') { yazi += e.KeyChar; Yaz("tus " + e.KeyChar); } }
  [STAThread] static void Main(string[] a) { var f = new Kor(a[0]); var k = new Timer { Interval = 75000 }; k.Tick += (s, e) => f.Close(); k.Start(); Application.Run(f); }
}
