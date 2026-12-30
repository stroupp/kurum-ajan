# Kurum Ajan

Kurum içi bir LLM ile çalışan, kurulum istemeyen kodlama ajanı ve küçük IDE. [OpenCode](https://github.com/anomalyco/opencode) 2.6.6'dan
uyarlandı. Windows 10/11 x64 ve Edge içindir; arayüzü Türkçedir.

*An install-free coding agent and small IDE for Windows that talks only to a private, OpenAI-compatible LLM. Forked from OpenCode 2.6.6.
The interface and documentation are in Turkish.*

![Java tamamlama ve hata işaretleme](belgeler/ekran.png)

## İndirme

Üç biçimi vardır; ajan ve arayüz aynıdır.

| | VS Code eklentisi | npm paketi | Taşınabilir program |
| --- | --- | --- | --- |
| Dosya | [kurum-ajan.vsix](../../releases/latest/download/kurum-ajan.vsix) (8 MB) | [kurum-ajan.tgz](../../releases/latest/download/kurum-ajan.tgz) (8 MB) | [KurumAjan-tasinabilir.zip](../../releases/download/v2.6.6-kurum.5/KurumAjan-tasinabilir.zip) (216 MB, eski sürüm: 2.6.6-kurum.5; sonraki güvenlik düzeltmelerini içermez) |
| Gereken | VS Code 1.101+ | Node.js 22.15+ ya da eski Node.js ile VS Code 1.101+ | Yok |
| İçinde `.exe` | Yok | Yok | Var, imzasız |
| Java hata işaretleme | VS Code'un Java eklentisiyle | Yok | Dahil |
| Terminal paneli | Var | Yok | Var |

**Eklenti:** VS Code'da **Extensions → … → Install from VSIX…** Güvenlik incelemesi için notlar: [eklenti/README.md](eklenti/README.md).

**npm paketi:** İndirdiğiniz klasörde `npm install -g .\kurum-ajan.tgz`, sonra `kurum-ajan`. Kurarken internetten bir şey indirmez.
Ayrıntılar ve güvenlik notları: [npm/README.md](npm/README.md).

**Taşınabilir program:** Zip'i bir klasöre açın ve `kurum-ajan.exe`'yi çalıştırın. `.exe` imzasızdır; SmartScreen veya AppLocker engelleyebilir.

Hiçbiri yönetici yetkisi istemez. Kurumunuzun yazılım onayı gerekiyorsa kurmadan önce alın. Kullanım, kısayollar, yönetici ayarları ve hata
çözümleri: [paket/OKUBENI.md](paket/OKUBENI.md).

## Neler yapar?

- **LLM'i siz eklersiniz.** OpenAI uyumlu ve araç çağırabilen bir sunucu yeterlidir. Hazır model listesi ve dış sağlayıcı yoktur.
- **Ajan:** dosya okuma ve düzenleme, komut çalıştırma, planlama, alt ajanlar, kalıcı hafıza, komutlar, beceriler ve onay kuralları.
- **IDE:** dosya ağacı, düzenleyici, arama, terminal ve değişiklik görünümü.
- **Git:** dal açma, değiştirme, birleştirme ve silme; çekme, gönderme, çakışma çözme ve geçmiş. Gönderme yalnızca sizin düğmenizle
  yapılır, ana dallara kapalıdır; ajanın `git push` komutu engellenir.
- **Java:** tamamlama, hata işaretleme, tanıma gitme, yeniden adlandırma. Ajan düzenlediği dosyanın derleme hatalarını hemen görür.
- **Edge ve masaüstü kontrolü:** erişilebilirlik bilgisiyle çalışır; görsel okuyamayan modelle de kullanılır. Görsel kip, ekranı
  ikinci bir kurum içi modelle görür. Edge ve masaüstü her kullanımda onay ister.
- **Görsel inceleme:** sohbete yapıştırılan ekran görüntüsünü görsel okuyabilen ikinci model inceler, ana model yanıtla işe devam eder.
  Bu model, girdiğiniz sunucunun listesinden kendiliğinden bulunup eklenir.
- **Test otomasyonu:** Test kiti programın içindedir, ayrıca bir şey kurulmaz. Kurulumu ve ayarları sohbetten yaptırabilirsiniz. React
  projesinin sayfalarını koddan bulur, eksik test-id'leri onayınızla ekler, Selenide + Cucumber testlerini sayfa sayfa yazıp koşar. Uygulama
  kendi bilgisayarınızda ya da test ortamında olabilir; akışı siz seçersiniz. İş kurallarını koddan çıkarıp onayınıza sunar,
  onayladıklarınızı teste çevirir. Seçtiğiniz saatlerde kendiliğinden çalışır ve durumunu raporlar.
- **Test veritabanı:** Oracle test veritabanını salt okunur sorgular; testler kaydın yazıldığını oradan doğrular.
- **Günlük kullanım:** ajanın değişikliğini parça parça geri alma, sohbeti Jira ya da mail için dışa aktarma, uzun iş bitince bildirim,
  ölçülmüş kullanım özeti.
- **Sunucu kurallarına uyar:** eş zamanlı istek sınırı vardır; 429 gelince 1, 3, sonra 10'ar dakika bekler ve işi kendisi sürdürür.
- **Güvenli varsayılanlar:** açılan projenin kendi eklentisi, MCP'si ve izinleri çalıştırılmaz; MCP araçları onay ister; ayar dosyalarındaki
  parolalar modele yer tutucuyla gider.
- **Kaldığı yerden devam:** yarıda kesilen kurulum ve iş, yeniden açılınca sürer. Hatalar nedeni ve çözümüyle gösterilir.

## Ağ kilidi ve sınırları

Uygulama yalnızca özel ağa çözülen veya yöneticinin izin verdiği adreslere bağlanır. OpenCode'un model kataloğu, güncelleme denetimi,
web araması ve telemetri aktarımı çıkarıldı veya kapatıldı. LLM anahtarı Windows DPAPI ile şifrelenir.

Bu bir güvenlik duvarı değildir. Ajanın çalıştırdığı bir program vekil ayarına uymazsa kilidin dışında kalır; kesin güvence için
internet çıkışını ağda kapatın. Komutlar kum havuzunda değil, sizin Windows yetkinizle çalışır.

Testler sahte bir LLM sunucusuyla yapılır. Kendi modelinizle denemeden önce uygulamadaki **Bağlantıyı test et** adımını çalıştırın.

## Kaynak düzeni

| Klasör | İçerik |
| --- | --- |
| `kaynak/` | OpenCode kaynağı ve değişiklikler. Eklenen kod `packages/*/src/kurum`, `packages/kurum-ui` ve `packages/kurum-uzanti` altındadır. |
| `eklenti/` | VS Code eklentisi. `eklenti\paketle.cmd` sunucuyu tek JavaScript dosyasına derler ve `.vsix` üretir. |
| `npm/` | npm paketi. `npm\paketle.cmd`, eklentiyle aynı sunucudan `kurum-ajan.tgz` üretir. |
| `paket/` | Zip'e giren belgeler; derlenen `.exe` de buraya yazılır. |
| `tools/` | Bun, düzenleyici paketleme ve Java desteği hazırlama betikleri. |
| `test/` | Uçtan uca testler ve sahte LLM sunucusu. |

İlk kayıt OpenCode 2.6.6'nın değiştirilmemiş halidir; ikinci kayıtla farkı bütün değişiklikleri gösterir.

## Derleme

Node.js, Git ve internet erişimi olan bir Windows bilgisayarda, PowerShell ile:

```powershell
git clone https://github.com/stroupp/kurum-ajan.git C:\kurum-ajan
cd C:\kurum-ajan
npm ci --prefix tools
$env:Path = "$PWD\tools\node_modules\bun\bin;$env:Path"
cd kaynak
bun install --frozen-lockfile --filter './packages/cli'
cd ..
.\derle.cmd
```

Kısa bir klasör yolu kullanın; uzun yollarda Windows dosya adı sınırına takılabilir. Çıktı: `paket\kurum-ajan.exe`. Dağıtım zip'i: `powershell -ExecutionPolicy Bypass -File tools\zip.ps1`.

**Java desteği:** En kolayı, sürüm zip'indeki `java-destegi` klasörünü `paket\` içine kopyalamaktır. Kendiniz hazırlamak için aşağıdaki
iki dosyayı `tools\java\cikan\jdtls` ve `tools\java\cikan\jre` klasörlerine açın, `test\tohum.ts` ile standart Maven eklentilerini indirip
`paket\java-destegi\maven-eklentileri` klasörüne koyun, sonra `node tools\java\hazirla.cjs` çalıştırın.

| Dosya | SHA-256 |
| --- | --- |
| [jdt-language-server-1.64.0-202612071418.tar.gz](https://download.eclipse.org/jdtls/milestones/1.64.0/jdt-language-server-1.64.0-202612071418.tar.gz) | `3621cbc4649c676873676bfde8bcf07bf3ed08da19e04bd98ab8aff5debdf6fd` |
| [OpenJDK25U-jre_x64_windows_hotspot_25.0.5.1_2.zip](https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/OpenJDK25U-jre_x64_windows_hotspot_25.0.5.1_2.zip) | `3260a1b9899f30ac80d737daafc053042c525249f52d066101fbf81d78d73f25` |

## Testler

Önce derleyin. Edge gerekir; Java testleri için `paket\java-destegi` ve yerel Maven deposunda Selenide ile Cucumber da gerekir
(`test\ornek-java` içinde bir kez `mvn test-compile`).

```powershell
node test\e2e.cjs
node test\e2e2.cjs
node test\uzun.cjs
node test\sinir.cjs
node test\dayanikli.cjs
node test\e2e-java.cjs
bun run test\ide-java.ts
bun run test\dosya.ts
node test\kopru.cjs
node test\ajan-yetenek.cjs
node test\gorus.cjs
node test\hicsorma.cjs
node test\gorsel-incele.cjs
node test\guvenlik.cjs
bun run test\gizli.ts
node test\npm-paket.cjs
node test\otomasyon.cjs lokal <kit klasörü>
node test\otomasyon.cjs ortam <kit klasörü>
node test\sohbet-kurulum.cjs kurulum <kit klasörü>
node test\sohbet-kurulum.cjs kosu <kit klasörü>
node test\sohbet-kurulum.cjs hazir <kit klasörü>
node test\sohbet-kurulum.cjs ayar <kit klasörü>
node test\otomasyon-is.cjs kural <kit klasörü>
node test\otomasyon-is.cjs gece <kit klasörü>
node test\otomasyon-is.cjs toplu <kit klasörü>
node test\gunluk.cjs
node test\dal.cjs islem
node test\dal.cjs saglam
node test\dal.cjs geri
node test\dal.cjs koruma
node test\dal.cjs yaris
node test\dal.cjs ajan
node test\dal.cjs ekran
node test\eklenti-kopru.cjs
node test\ayar-izle.cjs
bun run test\parca.ts
bun run test\surucu.ts
bun run test\surec.ts
bun run test\taban.ts
bun run test\veri.ts
bun run test\zaman.ts
bun run test\izin.ts
bun run test\git-komut.ts
bun run test\depo-adresi.ts
```

`node -r .\gizli-baslat.cjs` ile başlatılan testler ekranda pencere açmaz. Aynı testler eklentinin sunucusuyla da çalışır; `test` klasöründe `node -r .\node-kip.cjs e2e.cjs` gibi başlatın. Kurulu npm paketi için
`KURUM_NPM` değişkenine paketteki `kurum-ajan.mjs` yolunu verip `npm-kip.cjs` kullanın.

`ariza-kip.cjs` de kurulu paketi çalıştırır ama hataları taklit eder: `dal.cjs ariza` geri dönüşün kendisini bozar;
`KURUM_ARIZA=ag` ya da `disk` ile `dal.cjs geri`, `koruma` ve `yaris`, projeyi ağ sürücüsündeymiş ya da `.git` başka diskteymiş gibi dener.

## Lisans

MIT; bkz. [LICENSE](LICENSE). Bu proje OpenCode ekibi tarafından yapılmamıştır ve onlarla bağlantısı yoktur. Monaco ve xterm.js bildirimleri
[paket/UCUNCU-TARAF-LISANSLARI.txt](paket/UCUNCU-TARAF-LISANSLARI.txt) dosyasındadır. Zip'teki Eclipse JDT Language Server (EPL 2.0),
Eclipse Temurin JRE (GPL v2, Classpath Exception) ve Maven eklentilerinin lisansları `java-destegi\LISANSLAR.txt` dosyasındadır.
