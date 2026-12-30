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

## Git ve dallar

Git panelinin (Ctrl+Shift+G) üstünde bulunduğunuz dal yazar. Dal adına basınca bütün dallar açılır.

| İşlem | Nasıl |
| --- | --- |
| Yeni dal | Dal penceresine adını yazıp **Yeni dal aç**'a basın. Başlangıç şu anki yeriniz ya da uzaktaki ana dal olabilir. |
| Dal değiştirme | Listede dala basın. |
| Birleştirme | Dalın yanındaki **Birleştir**, o dalı bulunduğunuz dala alır. |
| Silme | **Sil** yalnızca bu bilgisayardaki dalı siler; hemen ardından **Geri getir** ile dönebilirsiniz. |
| Çekme | **Çek**, uzak depodaki yeni commit'leri bulunduğunuz dala alır (`git pull`; rebase yapmaz). |
| Gönderme | **Gönder** önce gidecek commit'leri gösterir, onaylarsanız gönderir (`git push`). |
| Geçmiş | Panelin altındaki **Geçmiş** bölümünde commit'e basınca dosyaları, dosyaya basınca farkı görünür. |

- **Commit edilmemiş değişiklik kaybolmaz.** Dal değiştirirken sorulur: yanınızda götürür ya da o dalda bırakırsınız. Bıraktığınızı o dala
  dönünce panelden geri getirirsiniz.
- **İşlem yarıda kalırsa** (başka programda açık dosya, erişilemeyen sunucu, hata veren kanca) dosyalarınız önceki haline döner. O sırada
  değişen bir dosya olduğu gibi bırakılır, önceki hali `veri\cop` altına kopyalanır ve yeri yazılır. Program tam bu sırada kapanırsa
  önceki haller bir hafta projedeki `.git\kurum-ajan` klasöründe durur; hangisinin hangi dosya olduğu oradaki `liste.json`'da yazar.
- **Çakışma olursa** dosyalarda `<<<<<<<` işaretli yerleri düzeltip **Bitir**'e basın. **Ajana çözdür** işi sohbete yazar. **Vazgeç**
  birleştirmeden önceki hale döner; bu sırada elle değiştirdiğiniz dosyaların kopyası `veri\cop` altına alınır.
- **Ana dallar gönderilmez ve silinmez:** `main`, `master`, `develop`, `test`, `uat`, `prod`, `release/…` ve uzak deponun varsayılan dalı.
  Varsayılan dal her göndermeden önce sunucuya sorulur. Zorla gönderme (force) yoktur.
- Uzak depo iç ağda olmalıdır. Git girişiniz bilgisayarda kayıtlı değilse bir kez terminalde `git ls-remote` çalıştırıp giriş yapın.
- Ajan ya da test otomasyonu aynı depoda çalışırken dal değiştirilmez.
- **Ajan** komut izninizle dal açabilir, değiştirebilir ve birleştirebilir; `git push` komutu her izin düzeyinde engellenir.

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

- `/` komutları açar: `/init` (proje kurallarını hazırlar), `/test-kur` (test otomasyonunu kurar), `/hata`, `/test`, `/incele`, `/guvenlik`,
  `/locator-onar`, `/commit-mesaji`, `/acikla`, `/goal` (hedefe kadar çalışır), `/ozetle`.
- `@` ile dosya eklenir.
- Ajan çalışırken yazdığınız mesaj sıraya girer, bir sonraki adımda okunur.
- Mesajınızın üstüne gelince çıkan **Buraya geri al**, konuşmayı ve dosya değişikliklerini geri alır.
- **Bu parçayı geri al:** Ajanın değişikliğinin beğenmediğiniz bölümünü tek başına geri alır. Düğme dosya düzenleme kartında ve üstteki
  **Değişiklikler** penceresindedir. Yanlış bastıysanız karttaki **Yeniden uygula** geri getirir. O bölüm sonradan değiştiyse dosyaya dokunulmaz.
  Geri aldığınız yer bir sonraki mesajınızda ajana söylenir. Düzenleyicinin fark görünümünde aynı işi ok işareti, sağ tık menüsü ya da
  Ctrl+K, Ctrl+R yapar.
- **Dışa aktar:** Son yanıtı ya da bütün sohbeti Jira, Word/Outlook, Markdown ya da düz metin olarak kopyalar veya `veri\disa-aktarilan` altına
  yazar. Araç çıktıları eklenmez, bulunan parolalar `****` olur. Göndermeden önce metni yine de okuyun.
- **Haber verme:** Pencere arkadayken 15 saniyeden uzun süren iş bitince ya da ajan onayınızı beklerken Windows bildirimi çıkar. Tarayıcı izni
  ilk gerektiğinde sorulur; kurumunuz bildirimleri kapattıysa pencere başlığında ● görünür. VS Code'da bildirim VS Code'un içinde çıkar.
  Ayarlar → Araçlar → **Haber ver** ile kapatılır.
- **Kullanım özeti:** Ayarlar → **Kullanım**, verilen iş sayısını, ajanın çalıştığı süreyi, değişen dosyaları ve test otomasyonunun durumunu
  gösterir; yazdırılabilir. Yalnızca bu bilgisayarda ölçülen sayıları içerir, kazanılan insan süresini tahmin etmez.
- Komut satırı: `kurum-ajan.exe run "soru"` tek seferlik çalıştırır, `kurum-ajan.exe tui` terminal arayüzünü açar.

Kendi komutlarınız `veri\ayar\commands\*.md`, ajanlarınız `veri\ayar\agents\*.md`, becerileriniz
`veri\ayar\skills\<ad>\SKILL.md`. Projeye özel olanlar projenin `.opencode` klasörüne konur ve Git ile ekiple paylaşılır.

**Projenin kendi ayarları sınırlıdır.** Bir depoyu açmak onun kodunu çalıştırmamalıdır; bu yüzden projedeki `opencode.json` ve `.opencode`
klasöründen yalnızca komut metni, ajan tarifi, beceri, proje içindeki kural dosyaları ve yasaklar alınır. Projenin eklentileri, MCP
sunucuları, biçimlendiricileri, model adresleri ve izin gevşeten kuralları yok sayılır, komut metnindeki `` !`...` `` parçası çalıştırılmaz.
Yok sayılan bir ayar varsa sohbetin altında yazar. Gerekeni Ayarlar'dan kendiniz ekleyin. Projenin testini ya da derlemesini çalıştırmak
ise o projenin kodunu çalıştırır; tanımadığınız depoda onay vermeden önce komuta bakın.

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

## Test veritabanı

Ajan test veritabanındaki tabloları okuyabilir, testler de kaydın gerçekten yazıldığını SELECT ile doğrulayabilir. Yalnızca Oracle desteklenir.

1. Ayarlar → **Veritabanı** → **Veritabanı ekle**: ad, şema, adres (`sunucu:1521/servis` ya da `tnsnames.ora` adı), kullanıcı ve parola.
2. **Bağlantıyı dene**'ye basın. `ojdbc` dosyası yerel Maven deposunda aranır; bulunamazsa yolunu yazın. Java 17+ gerekir.

- Yalnızca SELECT çalışır ve bağlantı salt okunurdur. Yine de yalnızca okuma yetkisi olan bir hesap kullanın; asıl güvence odur.
- Adı üretim ya da UAT ortamına benzeyen adres sizden onay almadan eklenmez. Kurum ağının dışındaki adres hiç eklenmez.
- Sohbette her veritabanı ilk kullanımda izin ister. Test otomasyonu yalnızca o proje için işaretlediğiniz veritabanlarını okur.
- Ajanın yazdığı test kendi veritabanı bağlantısını açamaz ve program başlatamaz; hazır `Database` sınıfını kullanır. Bu, yazılan koda bakan bir
  denetimdir, kesin sınır değildir.
- Okunan satırlar olduğu gibi kurum içi modele gider. Parola modele gitmez.

## Test otomasyonu

Bir React projesinin Selenide + Cucumber testlerini baştan yazar. **Test kiti programın içindedir:** ayrı bir eklenti, MCP sunucusu ya da
kurulum gerekmez.

**Sohbetten kurma.** UI projesini açıp sohbete "test otomasyonunu kur" yazın ya da `/test-kur` komutunu kullanın. Ajan bilgisayarda Java'yı,
Maven'ı ve tarayıcı sürücüsünü arar, `package.json`'dan başlatma komutunu okur ve yalnızca bulamadığını sorar.

- Kaydedilecek ayarlar bir onay kartında tek tek görünür; siz izin vermeden kaydedilmez. Söylemediğiniz ayar değişmez.
- **Parolayı sohbete yazmayın.** Gerektiğinde sohbette ayrı bir alan açılır; oraya yazılan parola modele gitmez, şifreli saklanır. Test
  kullanıcısını değiştirirseniz eski parola silinir ve yenisi istenir.
- Sonrasını da sohbetten yönetebilirsiniz: "yalnızca limit sayfalarını seç", "başlat", "gece 21:00'de kendiliğinden başlasın", "limit test
  veritabanını ekle", "rapor ver".
- Bazı şeyler bilerek yalnızca ekrandadır: test-id ekleme, Bitbucket'a gönderme, iş kuralı onayı, `npm start` gibi proje betikleri dışındaki
  başlatma komutları ve `\\sunucu\...` biçimindeki ağ yolları.

**Hazır test projeniz varsa** klasörünü açmanız yeter: Cucumber kullanan Maven projesine kit kendiliğinden bağlanır. "@Limit testlerini koş"
ya da "kırık testi onar" yazın. Kırılan seçicinin onarılabilmesi için kitin yardımcı sınıfları gerekir; ajan onayınızla ekler, var olan test
kodunu değiştirmez.

**Projenin kendi test komutu.** `heal.config.json` ya da `heal.env` dosyasında bir test komutu yazıyorsa program onu siz onaylamadan
çalıştırmaz. Komut sohbette ve "Test otomasyonu" ekranında gösterilir; onay yalnızca o haline geçerlidir, dosya değişirse yeniden sorulur.
Gradle projesinde bu komutun yazılı olması gerekir. Testleri koşma izni, test kodunu ve derleme dosyalarını (`pom.xml`, `mvnw.cmd`) kendi
yetkinizle çalıştırma izni demektir.

**Ekrandan kurma.** Aynı ayarlar sol çubuktaki tüp simgesindedir:

1. UI projesini açın ve formda çalışma akışını seçin.
2. Kaydedince UI kodu okunur ve sayfalar listelenir. İstemediklerinizin işaretini kaldırın, acil olanı **Öne al** ile başa alın.
3. **Başlat**'a basın. Önce açılış ve giriş testi, sonra bütün sayfaların açılış testi, en son ana akışlar yazılır. Derinlik olarak
   iş kurallarını seçtiyseniz onlar da eklenir (aşağıda).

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
- Adresler koddan bulunur; alt dosyalardaki rotalar ve `basename` birleştirilir. Yanlışsa sayfanın altındaki **Düzelt** ile adresi yazın, listede
  olmayan sayfayı **Sayfa ekle** ile dosyasını göstererek ekleyin.
- Bir sayfa, testi programın kendi koşusunda geçince tamam sayılır. Geçmeyen ya da uygulama hatası bulunan sayfa size bırakılır.
- Geçen her sayfa test projesine yerel olarak commit edilir. Yeni kurulan projede depo kendiliğinden açılır; `main` ya da `develop` gibi bir
  daldaysanız önce yerel `otomasyon/testler` dalına geçilir. Testler hiçbir yere gönderilmez.
- Takılan sayfanın yarım dosyaları `otomasyon/takilan` altına kaldırılır; böylece öteki sayfaların derlemesini bozmaz. **Yeniden dene** deyince
  geri gelir ve ajana nerede kaldığı söylenir. Ajandan sonra sizin de düzenlediğiniz dosya yerinde kalır.
- İlerleme test projesindeki `otomasyon/plan.json` dosyasındadır; kapatıp açınca kaldığı sayfadan sürer.

**İş kuralları.** Derinlik olarak iş kurallarını seçerseniz model, sayfanın kodundan kuralları çıkarır ("limit aşılınca uyarı çıkar" gibi). Formda BFF ve
BE kodunun klasörünü ya da Bitbucket adresini verirseniz sunucudaki kurallar da okunur. Kod ne yapıyorsa kural onu söyler, doğrusunu siz bilirsiniz:

- Siz onaylamadan hiçbir kural için test yazılmaz. **Kurallar** penceresinde dayandığı kod satırları görünür; düzeltin, reddedin ya da kendi
  kuralınızı ekleyin.
- Onaylı kuralın testi yoksa sayfa tamamlanmış sayılmaz. Metnini değiştirdiğiniz kuralın testi yeniden yazılır, reddettiğiniz kuralınki silinir.
- Uygulama kurala uymuyorsa test gevşetilmez; **Olası uygulama hatası** olarak size bildirilir.
- Kod okunamazsa sayfa tamamlanmış sayılmaz. **Kurallar** penceresinden yeniden okutun, kuralı kendiniz ekleyin ya da kuralsız onaylayın.
- Kurallar test projesinde `is-kurallari/<sayfa>.md` dosyasındadır ve testlerle birlikte commit edilir.

**Servisler.** Test koşarken sayfanın çağırdığı servisler ve yanıtları kaydedilir; ajan testi bunlara bakarak yazar. **Servisler** düğmesiyle
görürsünüz. Kayıt `veri` klasöründe durur, Git'e girmez.

**Kendiliğinden başlama.** **Saat ver** ile çalışacağı günleri ve saatleri seçin (örneğin hafta içi 20:00-07:00).

- Bilgisayar açık ve uyanık, Kurum Ajan da açık kalmalıdır; ekranı kilitleyebilirsiniz.
- Test ortamı ya da model yanıt vermezse program bekleyip yeniden dener; kesinti yüzünden sayfayı başarısız saymaz.
- Bitiş saatinde yeni sayfaya başlamaz. Süren sayfa 20 dakika içinde bitmezse kenara kaldırılır, sonraki gece oradan sürer.
- İş biterse bütün testler bir kez birlikte koşulur. Uzun toplu işleri model ekibinize önceden haber verin.

**Hepsini koş** biten testleri birlikte koşar; düşen sayfa tek başına bir kez daha denenir, yine düşerse yapılacaklara döner. Yalnızca tek
başına geçen senaryo geçmiş sayılmaz, raporda ayrıca yazar. **Rapor** tamamlanan sayfaları, kuralları, olası uygulama hatalarını ve ölçülen
süreleri tek sayfada gösterir; yazdırılabilir.

Gerekenler: Java 17+, Maven, kurumun Maven deposuna erişim ve tarayıcınızla aynı ana sürümde sürücü (`msedgedriver.exe`). Hepsi bilgisayarda aranır.
Sürücüyü `veri\surucu` klasörüne koyarsanız kendiliğinden kullanılır; İndirilenler'deki dosya siz seçmeden çalıştırılmaz. Yollar formun
**Gelişmiş** bölümünden de verilebilir. Test kullanıcısının parolası şifreli saklanır; modele ve koda yazılmaz.

## İzin düzeyleri

Ayarlar → İzinler:

| Düzey | Dosya | Komut | Edge, masaüstü, proje dışı |
| --- | --- | --- | --- |
| Her değişiklikte sor | sorar | sorar | sorar |
| Dosyaları düzenlesin, komutları sorsun | sormaz | sorar | sorar |
| Kendi başına çalışsın | sormaz | sormaz | sorar |
| Hiç sorma | sormaz | sormaz | sormaz |

`git status`, `git log`, `git branch`, `ls` gibi yalnızca okuyan komutlar hiçbir düzeyde sorulmaz. Dal değiştiren, dosyaya yazan ya da proje
dışına bakan biçimleri (`git branch -D`, `git log > dosya`, `ls C:\`) öteki komutlar gibi sorulur.

**MCP araçları** bağlı sisteme yazabildiği için, **test veritabanı** da gerçek veri okuduğu için "Hiç sorma" dışındaki her düzeyde sorulur. **Bu tür için hep izin ver** yalnızca o aracı ya da veritabanını kapsar.

**Hiç sorma** kritik düğmelerde de beklemez; yaptığı işlem geri alınamayabilir. Yalnızca test ortamında kullanın. `git push` ve `curl` gibi
dışa aktarım komutları, dış adresler ve parola alanları bu düzeyde de yasaktır.

## Parolalar ve modele giden metin

Dosyalardaki parola ve anahtarlar modele `GIZLI_…` diye bir yer tutucuyla gider. `application.yml`, `.properties`, `.env`, `settings.xml`,
`.npmrc` gibi ayar dosyaları, komut çıktıları, arama sonuçları, `@` ile eklediğiniz dosyalar ve MCP yanıtları kapsanır. Ajan dosyayı düzenleyince
gerçek değer korunur; yer tutucu komutta kullanılamaz, başka dosyaya kopyalanamaz. Ajanın araması `.env` ve anahtar dosyalarını atlar.

- **Garanti değildir:** Değerler adından ve biçiminden bulunur. Adı parola ya da anahtar olmayan bir alandaki gizli değer, müşteri verisi ve ekran
  görüntüsü gizlenmez.
- **Sizin yazdığınız gizlenmez.** Sohbete elle yazdığınız test parolası modele olduğu gibi gider ki ajan onunla giriş yapabilsin.
- Sohbet kaydı bilgisayarınızda gerçek değerlerle durur.
- Ayarlar → Araçlar → **Parolaları modelden gizle** ile kapatılır; yönetici `"zorunlu": ["gizle"]` ile sabitleyebilir.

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
- `kapali` / `zorunlu`: `tarayici`, `masaustu`, `gorsel`, `uzanti`, `komutAgi`, `denetim`, `hafiza`, `gizle`, `haber` özelliklerini sabitler. `kapali` içine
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
- Test otomasyonu gece bilgisayar uyku kipine geçerse durur, uyanınca sürer. Bilgisayarı kendisi uyandırmaz.
- Test veritabanı desteği H2 ile denendi; gerçek bir Oracle sunucusuyla henüz denenmedi.
- Denetim kaydı kullanıcının kendi klasöründedir: zincir değişikliği gösterir ama silinmesini engellemez.

Lisans: MIT. OpenCode'un telif bildirimi `LICENSE`, düzenleyici (Monaco) ve terminal (xterm.js) bildirimleri
`UCUNCU-TARAF-LISANSLARI.txt`, Java desteğininkiler `java-destegi\LISANSLAR.txt` dosyasındadır; bu uygulama OpenCode ekibi tarafından yapılmamıştır.
