# Kurum Ajan (npm paketi)

Kurum içi, OpenAI uyumlu bir LLM ile çalışan kodlama ve test otomasyonu ajanı. OpenCode 2.6.6'dan uyarlanmıştır; OpenCode ekibiyle
bağlantısı yoktur.

Gerekenler: Windows 10/11, Edge ve Node.js 22.15 veya üstü. Node.js daha eskiyse (18, 20) VS Code 1.101 veya üstü kurulu olmalıdır; o zaman
VS Code'un içindeki Node kendiliğinden kullanılır, bilgisayardaki Node.js değişmez. Kurumunuzun yazılım onayı gerekiyorsa kurmadan önce alın.

```powershell
npm install -g .\kurum-ajan.tgz
kurum-ajan
```

Paketin bağımlılığı ve kurulum betiği yoktur; kurarken internetten bir şey indirmez. PowerShell "running scripts is disabled" derse
`kurum-ajan.cmd` yazın. Komut penceresi açık kaldığı sürece çalışır; arayüz Edge penceresinde açılır.

- **Güncelleme:** Kurum Ajan'ı kapatıp yeni `kurum-ajan.tgz` ile aynı komutu çalıştırın. Ayarlar ve sohbetler `%LOCALAPPDATA%\KurumAjan\veri`
  klasöründedir; güncelleme ve kaldırma bunları silmez.
- **Kaldırma:** `npm uninstall -g kurum-ajan`
- **Dosya araması** ripgrep ister. VS Code kuruluysa onun içindeki kullanılır. Bulunamazsa `rg.exe` yolunu `OPENCODE_RIPGREP_PATH` ortam değişkenine yazın.
- **Test otomasyonu dahildir:** test kiti paketin içindedir; ayrı bir eklenti ya da MCP sunucusu gerekmez. Sohbete "test otomasyonunu kur" yazın.
- **Bu pakette yok:** terminal paneli ve Java kod zekâsı. Ajan komutları ve Maven testlerini yine çalıştırır.

## Güvenlik incelemesi için

- **Program içermez.** `.exe`, `.dll`, `.node` yoktur; bütün kod JavaScript ve WebAssembly'dir. Kurulu `node.exe` ile (eskiyse VS Code'un `Code.exe` programıyla, Node kipinde), yalnızca `127.0.0.1`
  üzerinde ve her açılışta değişen parolayla çalışır.
- **Ne yapabilir?** Projedeki dosyaları okur; varsayılan olarak onayla dosya değiştirir, kullanıcının yetkisiyle komut çalıştırır, Edge'i ve
  masaüstünü kontrol eder. Yönetici `C:\ProgramData\kurum-ajan\izinli-adresler.json` ile kapatabilir:
  `{"kapali": ["masaustu", "tarayici", "uzanti", "hicsorma"]}`.
- **Açılan projeye güvenilmez.** Projenin kendi eklentisi, MCP sunucusu ve izin gevşeten kuralları yok sayılır. MCP araçları onay ister.
- **Git:** çekme ve gönderme yalnızca kullanıcının düğmesiyle yapılır; gidecek commit'ler önce gösterilir, ana dallara gönderilmez. Ajanın
  `git push` komutu her izin düzeyinde engellenir.
- **Test veritabanı** yalnızca kullanıcı eklerse okunur: tek bir SELECT, salt okunur bağlantı, yalnızca kurum ağındaki adres. Parola Windows DPAPI
  ile şifrelenir, modele gitmez.
- **Parolalar:** ayar dosyaları ve araç çıktılarındaki parola ve anahtarlar modele yer tutucuyla gider. Kalıpla bulunur, tam bir güvence değildir.
- **Nereye bağlanır?** Yalnızca kullanıcının girdiği ve özel ağa çözülen adreslere, bir de açık projenin özel ağdaki Git deposuna. Telemetri ve güncelleme denetimi yoktur. Ajanın çalıştırdığı bir
  program vekil ayarına uymazsa bu kilidin dışında kalır; kesin güvence ağ güvenlik duvarıdır.
- **LLM anahtarı** Windows DPAPI ile şifrelenir. Sohbetler ve denetim kaydı veri klasöründe şifresiz durur.
