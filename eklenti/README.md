# Kurum Ajan (VS Code)

Kurum içi, OpenAI uyumlu bir LLM ile çalışan kodlama ajanı. OpenCode 2.6.6'dan uyarlanmıştır; OpenCode ekibiyle bağlantısı yoktur.

**Kurulum:** Extensions → sağ üstteki **…** → **Install from VSIX…** → `kurum-ajan.vsix`. VS Code 1.101 veya yenisi gerekir.

**Açma:** Sol çubuktaki Kurum Ajan simgesi → **Kurum Ajan'ı aç** (Ctrl+Alt+K). Ajan, VS Code'da açık olan projede başlar.

## Güvenlik incelemesi için

- **Program içermez.** `.exe`, `.dll`, `.node` yoktur; bütün kod JavaScript'tir. Sunucu, VS Code'un kendi sürecinde (`Code.exe`, Node kipi)
  ve yalnızca `127.0.0.1` üzerinde, her açılışta değişen parolayla çalışır.
- **Ne yapabilir?** Açık projedeki dosyaları okur; varsayılan olarak kullanıcının onayıyla dosya değiştirir ve kullanıcının yetkisiyle komut çalıştırır.
- **Edge ve masaüstü kontrolü** ayrı araçlardır. Edge kontrolü DevTools bağlantısını, masaüstü kontrolü (varsayılan açık) PowerShell üzerinden
  Windows erişilebilirlik arayüzünü kullanır; ikisi de kullanıldıkça onay ister. Yönetici ikisini de kapatabilir: `C:\ProgramData\kurum-ajan\izinli-adresler.json` içine
  `{"kapali": ["masaustu", "tarayici", "uzanti"]}`.
- **Görsel kip** (varsayılan açık) izin verilen uygulama penceresinin görüntüsünü göz modeline gönderir. Tarayıcı,
  terminal ve parola yöneticisi pencereleri kapsam dışıdır. Kapatmak için `kapali` listesine `gorsel` ekleyin.
- **Görsel inceleme:** kullanıcının sohbete eklediği görüntüler eklentinin veri klasöründe saklanır ve yalnızca kurum içi göz
  modeline gönderilir. Göz modeli, kullanıcının girdiği LLM sunucusunun kendi listesinden bulunur; `kapali` içinde `gorsel` varsa aranmaz.
- **"Hiç sorma" izin düzeyi** (varsayılan kapalı) bütün onayları kaldırır; dışa aktarım yasakları ve ağ kilidi sürer. Kapatmak için `kapali`
  listesine `hicsorma` ekleyin.
- **Test otomasyonu** yalnızca kullanıcı başlatınca çalışır. UI deposuna, kullanıcının **Bitbucket'a gönder** onayıyla ve yalnızca
  `otomasyon/test-id-<modül>` adlı dalı gönderir; o dalda test-id dışında değişiklik olamaz. Testler için projenin Maven'ı ve görünmez bir tarayıcı çalışır.
- **Nereye bağlanır?** Yalnızca kullanıcının girdiği ve özel ağa çözülen LLM, MCP, test ortamı ve Git adreslerine. Telemetri, güncelleme denetimi ve dış model
  listesi yoktur. Ajanın çalıştırdığı bir program vekil ayarına uymazsa bu kilidin dışında kalır; kesin güvence ağ güvenlik duvarıdır.
- **Anahtar** VS Code'un gizli kasasında saklanır. Sohbetler, okunan dosya parçaları ve denetim kaydı VS Code'un bu eklentiye ayırdığı veri
  klasöründe şifresiz durur.
- **Kaynak:** https://github.com/stroupp/kurum-ajan — `eklenti/` ve `kaynak/`. `eklenti\paketle.cmd` ile aynı paket yeniden derlenebilir.
