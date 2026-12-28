# Kurum Ajan

OpenCode 2.6.6'dan uyarlanmış, yalnızca kurum içi LLM ile çalışan kodlama ajanı.

## Çalıştırma

Kurulum ve yönetici yetkisi gerekmez.

1. Zip'in tamamını yazabildiğiniz bir klasöre açın (örneğin `C:\Araclar\KurumAjan`). `java-destegi` klasörü `kurum-ajan.exe` ile yan yana
   kalmalı; Java yazmıyorsanız silebilirsiniz.
2. Çift tıklayın. Siyah pencere açık kaldığı sürece çalışır; arayüz Edge penceresinde açılır.
3. **LLM adresi** alanına GLM sunucusunun adresini yazın, gerekiyorsa anahtarı girin ve **Bağlantıyı test et**'e basın.
4. Dört adım da ✓ olunca **Kaydet**'e basın, proje klasörünü seçin ve yazmaya başlayın.

Bütün veriler `.exe`'nin yanındaki `veri` klasöründedir. Silerseniz uygulama ilk haline döner.

Gerekenler: Windows 10/11 x64, Edge, LLM adresine ağ erişimi. Değişiklik görünümü ve geri alma için Git gerekir.
Derleme ve test için projenin kendi araçları (JDK, Maven gibi) kullanılır.

## Hata olursa

İstediğiniz kadar yeniden çalıştırabilirsiniz; tamamlanan adımlar atlanır, eksikler tamamlanır.

- **Açılmazsa** siyah pencere nedeni ve çözümü yazıp bekler. Ayrıntı `veri\hata.log` dosyasındadır.
- **Zaten açıksa** ikinci kopya başlamaz, var olan pencere yeniden açılır.
- **İş sürerken kapanırsa** yeniden açınca iş kendiliğinden sürer. Sürmezse sohbette **Kaldığı yerden devam et** düğmesi çıkar.
- **Ayarlar → Sistem durumu** her adımı ve çözümünü gösterir. Komut satırından: `kurum-ajan.exe denetle`.
- Değiştirdiğiniz ayar ve kural dosyalarının üstüne yeni sürümde de yazılmaz.

| LLM testinde belirti | Olası neden |
| --- | --- |
| Adres banka ağında ✕ | Adres genel bir IP'ye çözülüyor. İç adresse yönetici listesine ekleyin (aşağıda). |
| HTTP 404 | Adresin sonunda `/v1` eksik veya model adı yanlış. |
| HTTP 401 / 403 | Anahtar yanlış veya eksik. |
| Araç çağırma ✕ | Sunucuda araç ayrıştırıcısı kapalı. vLLM'de `--enable-auto-tool-choice` ve modele uygun `--tool-call-parser` gerekir. |
| Sertifika hatası | Banka kök sertifikası Windows sertifika deposunda olmalı. |
| "Çıktı sınırına takıldı" | Düşünme, yanıta yer bırakmıyor. **En fazla çıktı** değerini yükseltin veya **Düşünme düzeyi**'ni düşürün. |

### GLM-5.3 için ayarlar

| Alan | Değer |
| --- | --- |
| Model adı | Test, sunucudaki adı listeler; NVIDIA sürümünde genellikle `nvidia/GLM-5.3-NVFP4` |
| Bağlam uzunluğu | Sunucunun `--context-length` (SGLang) veya `--max-model-len` (vLLM) değeri. Test bulursa önerir. |
| En fazla çıktı | 65536. Bağlam dolmaya yaklaşınca kendiliğinden küçülür. |
| Düşünme düzeyi | Günlük iş için Yüksek, zor iş için En yüksek, basit iş için Düşük. Bu modelde düşünme kapatılamaz. |
| Görsel girdi | Kapalı; model yalnızca metin okur. |

Sunucu SGLang ise `--tool-call-parser glm47 --reasoning-parser glm45` ile başlatılmış olmalıdır.

Bağlamın yaklaşık %85'i dolunca konuşma kendiliğinden özetlenir. Özet ayrıntı kaybettirir: ayrı işler için yeni sohbet açın, kalıcı
bilgileri `AGENTS.md` dosyasına yazın.

### İstek sınırı (429)

- Sunucu 429 dönerse program 1 dakika, yine dönerse 3, sonra 10'ar dakika **hiç istek göndermez**. Süre dolunca önce tek istek dener; iş
  kendiliğinden sürer. Bekleme bütün sohbetleri ve bağlantı testini kapsar, programı kapatıp açmak sıfırlamaz.
- Aynı anda en fazla 6 istek açılır; **Ayarlar → Modeller → Sunucu kuralları**'ndan değişir. Aynı anahtarı başka bir araçta da
  kullanıyorsanız düşürün: program yalnızca kendi isteklerini sayabilir.

## IDE görünümü

Solda dosyalar, arama ve Git; ortada düzenleyici ve terminal; sağda sohbet. Aradaki sınırlar sürüklenir. Açık dosya yoksa
sohbet bütün alanı kaplar.

| Kısayol | İşlev |
| --- | --- |
| Ctrl+P | Dosya aç (`Servis:12` satıra gider) |
| Ctrl+S | Kaydet |
| Ctrl+Shift+F | Projede ara |
| Ctrl+L | Seçili satırları sohbete ekle |
| F12 veya Ctrl+tık | Tanıma git (Java, Kotlin, C#, Python, JS/TS) |
| Shift+F12 | Kullanımları göster |
| Ctrl+" | Terminal |
| F2, Delete | Dosya ağacında yeniden adlandır, sil |

- Ajanın değiştirdiği dosya kendiliğinden açılır; dosya ağacının altından kapatılabilir.
- Dosya diskte değiştiyse üstüne yazılmaz, hangisini istediğiniz sorulur. `windows-1254` kodlu dosyalar aynı kodlamayla kaydedilir.
- Silinen ve geri döndürülen dosyaların kopyası `veri\cop` altında durur.
- Java dışındaki dillerde tanıma gitme metin aramasıyla çalışır. Hata ayıklayıcı (breakpoint) yoktur.
- Terminal sizin terminalinizdir: komut yasakları ve ağ kilidi yalnızca ajanın komutlarına uygulanır.

## Java kod zekâsı

Bir `.java` dosyası açılınca Eclipse Java dil sunucusu arka planda başlar; durumu düzenleyicinin sağ altında yazar, basınca
sorun listesi açılır. İlk açılış projeye göre birkaç saniye ile birkaç dakika sürer.

| Kısayol | İşlev |
| --- | --- |
| Ctrl+Boşluk | Tamamlama (gereken `import` kendiliğinden eklenir) |
| Ctrl+. | Hızlı düzeltme: eksik import, metot oluşturma, import düzenleme |
| F12, Ctrl+tık | Tanıma git; kitaplık sınıfları salt okunur açılır |
| Shift+F12 | Bütün kullanımlar |
| F2 | Yeniden adlandır: bütün dosyalarda değişir ve kaydedilir |
| Ctrl+Shift+O | Dosyadaki metotlar |
| Shift+Alt+F | Biçimlendir |

- Ajan bir Java dosyasını değiştirince derleme hatalarını hemen görür ve düzeltir.
- **"Proje eksik yüklendi"** yazarsa bir kitaplık yerel Maven deposunda yoktur. Terminalde bir kez `mvn test-compile` çalıştırın,
  sonra sorun penceresinden **Projeyi yeniden yükle**'ye basın.
- Maven varsayılan olarak çevrimdışıdır ve `.m2` deposunu kullanır. Ayarlar → Araçlar'dan iç depoya bağlanmasına izin
  verebilirsiniz; dış adresler o zaman da engellenir.
- Projenize dosya yazmaz, `target` içeriğine dokunmaz (yoksa boş `target/classes` klasörlerini açar). `.m2` deposunda eksikse birkaç standart Maven eklentisini (5 MB) ekler.
- Yaklaşık 1 GB bellek kullanır; 45 dakika kullanılmazsa kapanır. Büyük projede sınırı `KURUM_JAVA_BELLEK=3g` ortam değişkeniyle artırın.
- Gradle projeleri yalnızca Gradle bilgisayara daha önce indirilmişse yüklenir.

## Kullanım

- `/` komutları açar: `/init` (proje kurallarını hazırlar), `/hata`, `/test`, `/incele`, `/guvenlik`, `/locator-onar`,
  `/commit-mesaji`, `/acikla`, `/goal` (hedefe kadar çalışır), `/ozetle`.
- `@` ile dosya eklenir.
- Ajan çalışırken yazdığınız mesaj sıraya girer, bir sonraki adımda okunur.
- Mesajınızın üstüne gelince çıkan **Buraya geri al**, konuşmayı ve dosya değişikliklerini geri alır.
- Komut satırı: `kurum-ajan.exe run "soru"` tek seferlik çalıştırır, `kurum-ajan.exe tui` terminal arayüzünü açar.

Kendi komutlarınız `veri\ayar\commands\*.md`, ajanlarınız `veri\ayar\agents\*.md`, becerileriniz
`veri\ayar\skills\<ad>\SKILL.md`. Projeye özel olanlar projenin `.opencode` klasörüne konur.

## Edge kontrolü

Ajan iç web uygulamalarını açar, tıklar, form doldurur ve test seçicisi çıkarır. Shadow DOM ve iframe desteklenir.

- **Ayrı Edge penceresi (varsayılan):** Kurulum istemez. Trafiği dış ağ kilidinden geçer. Microsoft Entra ile giriş gibi
  dış adrese uğrayan oturum açma burada çalışmaz.
- **Kendi Edge'im:** Giriş yaptığınız uygulamalarla çalışır. Ayarlar → Araçlar bölümündeki üç adımla uzantı kurulur. Ajan
  yalnızca paylaştığınız ve kendi açtığı sekmeleri görür; sizin sekmenizi kapatamaz. Bu kipte sayfanın kendi istekleri
  kesilmez.

## Masaüstü kontrolü (computer use)

Açık gelir; Ayarlar → Araçlar bölümünden kapatılır. "Hiç sorma" dışındaki her izin düzeyinde uygulama uygulama onay ister. Önce Windows'un erişilebilirlik bilgisine bakar; bu yüzden
görsel okuyamayan modelle de çalışır.

**Görsel kip:** Erişilebilirlik bilgisi vermeyen uygulamalar (Citrix, eski Java arayüzleri) içindir. Ekranı görsel okuyabilen ikinci
bir model ("göz") görür, kararı asıl modeliniz verir.

Göz modeli bağlanınca (aşağıda) kendiliğinden çalışır. Araçlar → **Gözü test et** ✕ verirse model ekran kullanmak için yeterince isabetli
değildir; **Görsel kip**'i kapatın.

Tıklamadan önce noktaya yakından ikinci kez bakılır; öğe doğrulanamazsa tıklanmaz. Üstü başka bir pencereyle kapalı pencerenin
görüntüsü alınmaz. Görüntü sohbette de gösterilir ve göz modelinin sunucusuna gider: ekranda müşteri verisi varsa o da gider.

Tarayıcı, terminal, parola yöneticisi, sistem ayarları ve uygulamanın kendi onay penceresi kapalıdır. Parola alanına
yazılmaz. Gönder, Sil, Onayla, Öde gibi düğmeler "Hiç sorma" dışındaki düzeylerde her seferinde sorulur.

## Görsel inceleme

Ana modeliniz (GLM) görüntü okuyamaz; görüntülere görsel okuyabilen ikinci bir model ("göz", örneğin Qwen3.6) bakar.

**Ayrıca bir şey kurmanız gerekmez.** Ana modelin adresini ve anahtarını kaydedince program sunucunun listesinde görsel okuyabilen modeli arar,
küçük bir resimle gerçekten gördüğünü dener ve aynı anahtarla ekler. Modeller sayfasında **Göz** etiketiyle görünür.

- **Bulunamazsa** Modeller sayfasındaki **Görsel model** kutusu nedenini yazar. Model başka bir sunucudaysa adresini yazıp **Bul ve ekle**'ye basın;
  sunucu model listesi vermiyorsa model adını da yazın.
- **İstemiyorsanız** modeli silin; kendiliğinden geri gelmez.

Sohbette görüntüyü **yapıştırın** (Ctrl+V), kutuya **sürükleyin** ya da 📎 ile seçin ve sorunuzu yazın.

Ajan görüntüyü `gorsel_incele` aracıyla göz modeline sorar, yanıtla işe devam eder; gerekirse aynı görüntü için yeni sorular sorar.
Projedeki resimleri de inceleyebilir: "target/screenshots altındaki son hata ekranını incele". Görüntüdeki her şey göz modelinin sunucusuna
gider.

## Test otomasyonu

Bir React projesinin Selenide + Cucumber testlerini baştan yazar. Sol çubuktaki tüp simgesiyle açılır.

1. UI projesini açın ve formda çalışma akışını seçin.
2. Kaydedince UI kodu okunur ve sayfalar listelenir. İstemediklerinizin işaretini kaldırın, acil olanı **Öne al** ile başa alın.
3. **Başlat**'a basın. Önce açılış ve giriş testi, sonra bütün sayfaların açılış testi, en son ana akışlar yazılır.

| | Lokal | Test ortamı |
| --- | --- | --- |
| Uygulama nerede çalışır? | Bu bilgisayarda | Test ortamında |
| Test-id'ler nereye eklenir? | **Ekle** derseniz UI klasörünüze; commit'i siz atarsınız | Kodun ayrı bir kopyasında modül başına bir dala |
| Bitbucket'a ne gider? | Hiçbir şey | **Bitbucket'a gönder** derseniz yalnızca o dal |
| Testler ne zaman koşar? | Hemen | Pull request birleşip sürüm ortama çıkınca. Bu arada testler yazılır ve derlenir |

Akış istediğiniz zaman değişir; yazılmış testler yeniden yazılmaz, yeni akışta koşulur.

- Program dağıtım başlatmaz, ana dallara göndermez. Test-id'lerin ortama çıktığını 5 dakikada bir sayfanın dosyalarına bakarak anlar;
  **Ortama çıktı** ile siz de bildirebilirsiniz.
- Gönderilecek dalda yalnızca test-id eklendiği her seferinde denetlenir; başka bir değişiklik varsa dal hazırlanmaz.
- Ajan bu işte yalnızca `src/test` altına yazar; komut satırı, tarayıcı ve masaüstü kapalıdır.
- Bir sayfa, testi programın kendi koşusunda geçince tamam sayılır. Geçmeyen ya da uygulama hatası bulunan sayfa size bırakılır.
- Geçen her sayfa test projesine yerel olarak commit edilir. Yeni kurulan projede depo kendiliğinden açılır; `main` ya da `develop` gibi bir
  daldaysanız önce yerel `otomasyon/testler` dalına geçilir. Testler hiçbir yere gönderilmez.
- İlerleme test projesindeki `otomasyon/plan.json` dosyasındadır; kapatıp açınca kaldığı sayfadan sürer.

Gerekenler: Java 17+, Maven, kurumun Maven deposuna erişim ve tarayıcınızla aynı sürümde sürücü (`msedgedriver.exe`). Yolları formun
**Gelişmiş** bölümündedir. Test kullanıcısının parolası şifreli saklanır; modele ve koda yazılmaz.

## İzin düzeyleri

Ayarlar → İzinler:

| Düzey | Dosya | Komut | Edge, masaüstü, proje dışı |
| --- | --- | --- | --- |
| Her değişiklikte sor | sorar | sorar | sorar |
| Dosyaları düzenlesin, komutları sorsun | sormaz | sorar | sorar |
| Kendi başına çalışsın | sormaz | sormaz | sorar |
| Hiç sorma | sormaz | sormaz | sormaz |

**Hiç sorma** kritik düğmelerde de beklemez; yaptığı işlem geri alınamayabilir. Yalnızca test ortamında kullanın. `git push` ve `curl` gibi
dışa aktarım komutları, dış adresler ve parola alanları bu düzeyde de yasaktır.

## Dışarıya ne gider?

Uygulama yalnızca LLM ekranında eklediğiniz ve özel ağa çözülen adreslere bağlanır. Hazır model kataloğu, dış LLM
sağlayıcıları, web araması, güncelleme denetimi, npm indirme, uzak erişim tüneli ve OpenTelemetry aktarımı çıkarılmış veya
kapatılmıştır. Ajanın komutları da bir vekil sunucudan geçer; `git`, `npm`, `pip` gibi vekil ayarına uyan araçlar yalnızca iç
ağa çıkabilir.

**Sınırı:** Vekil ayarına uymayan bir program (örneğin bir Java süreci veya özel betik) kilidin dışındadır. Kesin güvence için
bilgisayarın internet çıkışını güvenlik duvarında kapatın.

Kod parçaları ve komut çıktıları, çalışma gereği sizin LLM sunucunuza gönderilir. O sunucunun günlük ve saklama
ayarlarını ayrıca kontrol edin.

## Yönetici ayarı (isteğe bağlı)

`C:\ProgramData\kurum-ajan\izinli-adresler.json`:

```json
{
  "adresler": ["llm.kurum.example"],
  "llmKilitli": true,
  "kapali": ["masaustu", "uzanti"],
  "zorunlu": ["denetim", "komutAgi"],
  "ad": "Ekip Ajanı"
}
```

- `adresler`: özel ağa çözülmese de izin verilecek ana makineler.
- `llmKilitli`: kullanıcıların arayüzden LLM eklemesini ve değiştirmesini engeller.
- `kapali` / `zorunlu`: `tarayici`, `masaustu`, `gorsel`, `uzanti`, `komutAgi`, `denetim`, `hafiza` özelliklerini sabitler. `kapali` içine
  `hicsorma` yazılırsa "Hiç sorma" düzeyi seçilemez.
- `ad`: arayüzde görünen ad.

Bu klasöre yazma yetkisini yalnızca yöneticilere verin; Windows varsayılan olarak herkesin yeni klasör açmasına izin verir.
Edge uzantısının kimliği: `blfbmdoepjaeeamimhbmieojhdkmohfk`.

## Bilinen kısıtlar

- `.exe` imzasızdır. AppLocker, SmartScreen veya antivirüs engelleyebilir; BT'nin izin vermesi veya imzalaması gerekir.
  İlk kullanımda `veri\cache\bin` altına iki yardımcı daha açılır: `rg.exe` (arama) ve `opencode-pty.exe` (terminal).
  Java kod zekâsı için `java-destegi\jre\bin\java.exe` dosyasının da çalışabilmesi gerekir.
- Komutlar yalıtılmış bir kum havuzunda değil, sizin Windows yetkinizle çalışır.
- LLM anahtarı Windows DPAPI ile şifrelenir. Klasörü başka bilgisayara taşırsanız anahtarı yeniden girin.
- Sohbetler, okunan dosya içerikleri ve ekran görüntüleri `veri` altında şifresiz durur.
- Denetim kaydı kullanıcının kendi klasöründedir: zincir değişikliği gösterir ama silinmesini engellemez.

Lisans: MIT. OpenCode'un telif bildirimi `LICENSE`, düzenleyici (Monaco) ve terminal (xterm.js) bildirimleri
`UCUNCU-TARAF-LISANSLARI.txt`, Java desteğininkiler `java-destegi\LISANSLAR.txt` dosyasındadır; bu uygulama OpenCode ekibi tarafından yapılmamıştır.
