// Masaüstü kontrolü testinin formu; test sırasında csc ile derlenir.
using System; using System.Windows.Forms;
static class P { [STAThread] static void Main() {
  var f = new Form { Text = "Kurum Ajan Deneme Formu", Width = 380, Height = 240, Left = 40, Top = 40, StartPosition = FormStartPosition.Manual };
  var t = new TextBox { AccessibleName = "Musteri adi", Left = 20, Top = 20, Width = 200 };
  var b = new Button { Text = "Kaydet", Left = 20, Top = 70 };
  var l = new Label { Text = "Bekliyor", Left = 20, Top = 120, Width = 320 };
  b.Click += (s, e) => l.Text = "Kaydedildi: " + t.Text;
  var k = new Timer { Interval = 60000 }; k.Tick += (s, e) => f.Close(); k.Start();
  f.Controls.AddRange(new Control[] { t, b, l }); Application.Run(f);
} }
