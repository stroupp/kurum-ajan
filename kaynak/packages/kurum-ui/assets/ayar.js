// Ayarlar sayfası: modeller, izinler, araçlar, bağlantılar, kurallar, denetim ve sistem durumu.
import { $, api, bildir, d, dene, el, konum, onay } from "./ortak.js"

let donus = () => {}
let degisti = async () => {}
/** Sohbete dönüş ve araç listesini yenileme işlevlerini app.js verir. */
export const bagla = (islev) => ({ donus, degisti } = islev)

const SAYFALAR = [
  ["model", "Modeller"], ["izin", "İzinler"], ["arac", "Araçlar"], ["mcp", "MCP"], ["veri", "Veritabanı"], ["kural", "Kurallar ve hafıza"], ["kullanim", "Kullanım"], ["kayit", "Denetim"], ["durum", "Sistem durumu"],
]
let sayfa = "model"

export const durumYukle = async () => {
  d.durum = await api("GET", "/api/kurum/durum")
  // Sunucu yeni bulunan görsel modeli yalnızca bir kez bildirir.
  if (d.durum.gozArama.durum === "bulundu") yeniGoz = d.durum.gozArama.ayrinti
  if (yeniGoz || d.durum.gozArama.durum === "araniyor") gozIzle()
}

let yeniGoz = ""
let izliyor = false
/** Görsel model arka planda aranırken bekler; bulununca ajanın araçlarını yeniler. */
const gozIzle = dene(async () => {
  if (izliyor) return
  izliyor = true
  try {
    const araniyor = () => d.durum.gozArama.durum === "araniyor"
    // Araçları yenilemek süren işi keser; iş bitene kadar beklenir.
    while (araniyor() || (yeniGoz && d.calisan.size)) {
      await new Promise((r) => setTimeout(r, 1500))
      if (araniyor()) await durumYukle().catch(() => {})
    }
    if (yeniGoz) {
      const ad = yeniGoz.split("/").at(-1)
      yeniGoz = ""
      await api("POST", "/api/location/reload")
      await degisti()
      bildir(`Görsel model bağlandı: ${ad}`)
      // Modelin koordinat biçimini öğrenir; sonuç "Gözü test et" ile her zaman görülebilir.
      api("POST", "/api/kurum/goz", gozResmi()).catch(() => {})
    }
    // Doldurulmakta olan form silinmesin.
    if (d.sayfa === "ayar" && ["model", "arac"].includes(sayfa) && !$("#ekran form.alanlar")) await ciz()
  } finally {
    izliyor = false
  }
})

export const ayarAc = dene(async (hedef) => {
  if (typeof hedef === "string") sayfa = hedef
  d.sayfa = "ayar"
  // Ayarlar geniş alan ister; düzenleyici o sırada gizlenir.
  document.body.classList.add("ayarda")
  $("#otomasyon").setAttribute("aria-pressed", "false")
  await durumYukle()
  await ciz()
})

async function ciz(...ek) {
  const icerik = await { model: modeller, izin: izinler, arac: araclar, mcp, veri: veritabani, kural: kurallar, kullanim, kayit: kayitlar, durum: durumlar }[sayfa](...ek)
  $("#ekran").replaceChildren(
    el("div", { class: "ust" }, el("h1", {}, "Ayarlar"), el("button", { onclick: () => donus() }, "Sohbete dön")),
    el("div", { class: "sekmeler", role: "tablist" }, SAYFALAR.map(([id, ad]) =>
      el("button", { role: "tab", "aria-selected": String(id === sayfa), onclick: () => ayarAc(id) }, ad))),
    el("div", { class: "akis" }, el("div", { class: "sayfa" }, icerik)))
}

const baslik = (ad, not) => [el("h2", {}, ad), not ? el("p", { class: "aciklama" }, not) : null]

// ---- modeller ----
function adimListesi(s) {
  return el("div", {},
    el("ul", { class: "adimlar" }, s.steps.map((a) => el("li", {},
      el("b", { class: a.ok ? "tamam" : "yok", "aria-label": a.ok ? "Başarılı" : "Başarısız" }, a.ok ? "✓" : "✕"),
      el("span", {}, a.name, el("small", {}, a.detail)),
      el("small", {}, `${a.ms} ms`)))),
    el("p", {}, el("strong", { class: s.ok ? "tamam" : "yok" }, s.ok ? "Bu model ajan olarak kullanılabilir." : "Bu model bu ayarlarla ajan olarak çalışamaz.")))
}

const alan = (v, ad, etiket, not, { genis, ...ek } = {}) =>
  el("label", { class: genis ? "genis" : "" }, etiket, el("input", { ...ek, name: ad, value: String(v[ad] ?? "") }), not ? el("small", {}, not) : null)

function llmFormu(v, yeni) {
  const secim = (ad, etiket, not) =>
    el("label", { class: "secim" }, el("input", { type: "checkbox", name: ad, checked: !!v[ad] }), el("span", {}, etiket, el("small", {}, not)))
  const sonuc = el("div", { class: "genis" })
  const liste = el("datalist", { id: "modeller" })
  const test = el("button", { type: "button" }, "Bağlantıyı test et")
  const form = el("form", { class: "alanlar", autocomplete: "off" },
    alan(v, "baseURL", "LLM adresi", "OpenAI uyumlu adres; genellikle /v1 ile biter. Yalnızca iç ağ adresleri kabul edilir.", { genis: true, required: true, placeholder: "https://llm.kurum.local/v1" }),
    alan(v, "model", "Model adı", "Sunucunun beklediği kimlik. Test, var olan modelleri listeler.", { required: true }),
    alan(v, "modelName", "Görünen ad", ""),
    alan(v, "key", "API anahtarı", v.hasKey ? "Kayıtlı bir anahtar var. Değiştirmek için yazın." : "Gerekmiyorsa boş bırakın. Windows hesabınıza bağlı olarak şifrelenir.", { type: "password", autocomplete: "new-password", genis: true }),
    alan(v, "context", "Bağlam uzunluğu (token)", "Sunucudaki max_model_len. Test bulursa önerir.", { type: "number", min: "8192", required: true }),
    alan(v, "output", "En fazla çıktı (token)", "Düşünme de bu sınırdan yer.", { type: "number", min: "256", required: true }),
    el("label", {}, "Düşünme düzeyi", el("select", { name: "thinking" }, [["", "Sunucunun varsayılanı"], ["off", "Kapalı"], ["low", "Düşük: hızlı"], ["high", "Yüksek: dengeli"], ["max", "En yüksek: yavaş"]].map(([d, ad]) => el("option", { value: d, selected: d === (v.thinking ?? "") }, ad))),
      el("small", {}, "GLM-5.3'te düşünme kapatılamaz; varsayılanı en yüksektir.")),
    alan(v, "temperature", "Sıcaklık", "Boş bırakılırsa sunucunun varsayılanı.", { type: "number", min: "0", max: "2", step: "any" }),
    alan(v, "id", "Kısa ad", yeni ? "Küçük harf, rakam ve tire." : "Sonradan değişmez.", { required: true, readOnly: !yeni }),
    secim("tools", "Araç çağırma (tool calling)", "Ajanın dosya okuyup komut çalıştırması için şart."),
    secim("images", "Görsel girdi", "Yalnızca model görsel okuyabiliyorsa açın."),
    el("label", { class: "genis" }, "Ek HTTP başlıkları",
      el("textarea", { name: "headers", rows: 2, placeholder: "X-Ekip: test-otomasyon", value: Object.entries(v.headers ?? {}).map(([k, x]) => `${k}: ${x}`).join("\n") }),
      el("small", {}, "Her satıra bir tane. Gizli değer yazmayın; bu alan şifrelenmez.")),
    liste, sonuc,
    el("div", { class: "dugmeler genis" }, test, el("span", { class: "bosluk" }),
      el("button", { type: "button", onclick: () => ayarAc() }, "Vazgeç"),
      el("button", { class: "ana", type: "submit" }, "Kaydet")))
  const f = (ad) => form.elements.namedItem(ad)
  f("model").setAttribute("list", "modeller")
  const oku = () => {
    const headers = {}
    for (const s of f("headers").value.split("\n")) {
      const i = s.indexOf(":")
      if (i > 0) headers[s.slice(0, i).trim()] = s.slice(i + 1).trim()
    }
    return {
      id: f("id").value.trim(), name: v.name, baseURL: f("baseURL").value, model: f("model").value.trim(),
      modelName: f("modelName").value.trim(), context: Number(f("context").value), output: Number(f("output").value),
      temperature: f("temperature").value === "" ? null : Number(f("temperature").value),
      tools: f("tools").checked, thinking: f("thinking").value, images: f("images").checked, headers,
      ...(f("key").value ? { key: f("key").value } : {}),
    }
  }
  test.addEventListener("click", async () => {
    test.disabled = true
    sonuc.replaceChildren(el("p", { class: "dusunce" }, "Test ediliyor; model yavaşsa birkaç dakikayı bulabilir…"))
    try {
      const s = await api("POST", "/api/kurum/test", oku())
      liste.replaceChildren(...s.models.map((m) => el("option", { value: m })))
      sonuc.replaceChildren(adimListesi(s))
      if (s.context && s.context !== Number(f("context").value)) {
        const oneri = el("p", {}, `Sunucu bağlamı ${s.context.toLocaleString("tr")} olarak bildiriyor. `,
          el("button", { type: "button", onclick: () => { f("context").value = s.context; oneri.remove() } }, "Bu değeri kullan"))
        sonuc.append(oneri)
      }
    } catch (hata) {
      sonuc.replaceChildren(el("div", { class: "hata-kutu" }, hata.message))
    }
    test.disabled = false
  })
  form.addEventListener("submit", (e) => {
    e.preventDefault()
    dene(async () => {
      await api("PUT", "/api/kurum/llm", oku())
      // Göz modeli eklenince gorsel_incele aracı listeye girsin; araç listesi klasör açılırken kurulur.
      await api("POST", "/api/location/reload")
      await ayarAc("model")
      bildir("LLM kaydedildi.")
      await degisti()
    })()
  })
  return form
}

function sunucuKurallari() {
  const sayi = el("input", { type: "number", min: "1", max: "32", value: String(d.durum.ayar.esZamanli) })
  return [
    ...baslik("Sunucu kuralları", "Bütün sohbetler, alt ajanlar ve özetler birlikte sayılır. Sunucu 429 (istek sınırı) dönerse 1, 3, sonra 10'ar dakika hiç istek gönderilmez; programı kapatıp açmak beklemeyi sıfırlamaz."),
    el("div", { class: "alanlar" }, el("label", {}, "Aynı anda en fazla istek", sayi, el("small", {}, "Sunucunuzun izin verdiğinden biraz düşük tutun.")),
      el("div", { class: "dugmeler genis" }, el("span", { class: "bosluk" }), el("button", { class: "ana", onclick: () => ayarla({ esZamanli: Number(sayi.value) })() }, "Kaydet"))),
  ]
}

/** Görsel model kendiliğinden bulunamadıysa ya da başka sunucudaysa yalnızca adresi sorar. */
function gozKarti() {
  const s = d.durum, ara = s.gozArama, ana = s.llm.find((m) => m.default) ?? s.llm[0]
  if (s.locked || !ana || s.goz) return null
  if (ara.durum === "araniyor")
    return el("div", { class: "kart sakin", role: "status" }, el("h3", {}, "Görsel model aranıyor…"),
      el("p", {}, "Sunucunuzun listesinde görüntü okuyabilen model aranıp deneniyor. Bulununca kendiliğinden eklenir."))
  const girdi = (ad, etiket, not, ek) => el("label", ek?.genis ? { class: "genis" } : {}, etiket, el("input", { name: ad, ...ek?.oz }), el("small", {}, not))
  const sonuc = el("div", { class: "genis", role: "status" })
  const dugme = el("button", { class: "ana", type: "submit" }, "Bul ve ekle")
  const form = el("form", { class: "alanlar", autocomplete: "off" },
    girdi("baseURL", "Adres", "Görsel model başka bir sunucudaysa onun adresini yazın.", { genis: true, oz: { required: true, value: ana.baseURL } }),
    girdi("key", "API anahtarı", "Aynı sunucudaysa boş bırakın.", { oz: { type: "password", autocomplete: "new-password" } }),
    girdi("model", "Model adı", "Boş bırakın; sunucunun listesinden seçilir."),
    sonuc, el("div", { class: "dugmeler genis" }, el("span", { class: "bosluk" }), dugme))
  form.addEventListener("submit", async (e) => {
    e.preventDefault()
    dugme.disabled = true
    sonuc.replaceChildren(el("p", { class: "dusunce" }, "Model aranıp deneniyor; bir dakikayı bulabilir…"))
    try {
      await api("POST", "/api/kurum/goz-bul", Object.fromEntries(new FormData(form)))
      await ayarAc("model")
    } catch (hata) {
      sonuc.replaceChildren(el("div", { class: "hata-kutu" }, hata.message))
      dugme.disabled = false
    }
  })
  return el("div", { class: "kart sakin" }, el("h3", {}, "Görsel model"),
    el("p", {}, "Eklediğiniz görselleri ve ekranı inceler, yanıtı ana modelinize iletir."),
    ara.durum === "yok" ? el("p", {}, `Kendiliğinden bulunamadı: ${ara.ayrinti}`) : null, form)
}

function modeller(duzenlenen) {
  const s = d.durum
  const satir = (m) => el("div", { class: "llm" },
    el("div", {}, el("strong", {}, m.modelName), m.default ? el("span", { class: "etiket" }, "Varsayılan") : null, `${m.id}/${m.model}` === s.ayar.goz ? el("span", { class: "etiket" }, "Göz") : null,
      el("small", {}, `${m.baseURL} · ${m.model} · ${m.context.toLocaleString("tr")} token`)),
    s.locked ? null : [
      m.default ? null : el("button", { onclick: dene(async () => {
        await api("PUT", "/api/kurum/varsayilan", { id: m.id, model: m.model })
        await ayarAc()
      }) }, "Varsayılan yap"),
      el("button", { onclick: () => ciz(m) }, "Düzenle"),
      el("button", { class: "tehlike", onclick: dene(async () => {
        if (!(await onay(`${m.modelName} silinsin mi?`, "Sil"))) return
        await api("DELETE", "/api/kurum/llm", { id: m.id, model: m.model })
        await api("POST", "/api/location/reload")
        await ayarAc()
      }) }, "Sil"),
    ])
  const bos = () => llmFormu({ ...s.template, id: s.llm.some((m) => m.id === s.template.id) ? `llm-${Date.now().toString(36)}` : s.template.id }, true)
  return [
    baslik("Modeller", s.locked ? "Bu liste yönetici tarafından kilitlendi." : s.llm.length ? "Hazır dış model listesi yoktur; yalnızca burada eklediğiniz modeller kullanılır." : "Adresi ve anahtarı girip kaydedin. Görsel model aynı sunucudaysa kendiliğinden bulunup eklenir."),
    s.llm.map(satir),
    s.locked ? null : duzenlenen === "yeni" || !s.llm.length ? bos() : duzenlenen ? llmFormu(duzenlenen, false)
      : el("div", { class: "dugmeler" }, el("button", { onclick: () => ciz("yeni") }, "Yeni LLM ekle")),
    duzenlenen ? null : gozKarti(),
    s.llm.length && !duzenlenen ? sunucuKurallari() : null,
  ].flat()
}

// ---- izinler ----
function izinler() {
  const secim = (deger, ad, not) => el("label", { class: "secim" },
    el("input", { type: "radio", name: "izin", checked: d.durum.mode === deger, disabled: deger === "hic" && d.durum.kapali.includes("hicsorma"), onchange: dene(async () => {
      if (deger === "hic" && !(await onay("Ajan bundan sonra hiçbir işlemde sizi beklemez: dosya değiştirme ve silme, komutlar, Edge, masaüstü, \"Gönder\" ve \"Onayla\" gibi düğmeler dahil. Yaptığı işlem geri alınamayabilir. Açılsın mı?", "Hiç sormasın"))) return ayarAc()
      await api("PUT", "/api/kurum/izin", { mode: deger })
      await durumYukle()
      bildir("İzin düzeyi değişti.")
    }) }),
    el("span", {}, el("strong", {}, ad), el("small", {}, not)))
  return [
    baslik("Ajanın izinleri", "Bilinen dışa aktarım komutları (curl, scp, git push gibi) her düzeyde engellenir."),
    el("div", { class: "izin" },
      secim("sor", "Her değişiklikte sor", "Dosya değiştirmeden ve komut çalıştırmadan önce onay ister."),
      secim("duzenle", "Dosyaları düzenlesin, komutları sorsun", "Proje içindeki dosyaları onaysız değiştirir."),
      secim("otomatik", "Kendi başına çalışsın", "Komutları da onaysız çalıştırır. Edge, masaüstü ve proje dışındaki klasörler için yine sorar."),
      secim("hic", "Hiç sorma", "Hiçbir işlemde onay istemez; Gönder, Sil, Onayla gibi düğmeler dahil. Yalnızca test ortamında kullanın." + (d.durum.kapali.includes("hicsorma") ? " Yöneticiniz kapattı." : ""))),
    el("p", { class: "aciklama" }, "“Hiç sorma” dışındaki düzeylerde Edge ve masaüstü ayrıca sorulur; Gönder, Sil, Onayla, Öde gibi düğmeler için “hep izin ver” sunulmaz. Dışa aktarım yasakları, ağ kilidi ve parola alanı koruması her düzeyde geçerlidir."),
  ].flat()
}

// ---- araçlar ----
const ayarla = (patch, mesaj) => dene(async () => {
  await api("PUT", "/api/kurum/ayar", patch)
  // Araç listesi klasör açılırken kurulur; değişiklik hemen geçerli olsun.
  await api("POST", "/api/location/reload")
  await ayarAc()
  bildir(mesaj ?? "Ayar kaydedildi.")
})
function anahtar(ad, etiket, not) {
  const s = d.durum
  const kilitli = s.kapali.includes(ad) || s.zorunlu.includes(ad)
  return el("label", { class: "secim" },
    el("input", { type: "checkbox", checked: s.ayar[ad], disabled: kilitli, onchange: (e) => ayarla({ [ad]: e.target.checked })() }),
    el("span", {}, el("strong", {}, etiket), el("small", {}, not, kilitli ? " Yöneticiniz belirliyor." : "")))
}

async function edgeBolumu() {
  const s = d.durum
  if (!s.ayar.tarayici) return null
  const mod = (deger, ad, not) => el("label", { class: "secim" },
    el("input", { type: "radio", name: "edge", checked: s.ayar.edge === deger, disabled: deger === "uzanti" && s.kapali.includes("uzanti"), onchange: ayarla({ edge: deger }) }),
    el("span", {}, el("strong", {}, ad), el("small", {}, not)))
  const kutu = el("div", { class: "izin girinti" },
    mod("ayri", "Ayrı Edge penceresi", "Kurulum gerekmez. Boş bir profille açılır; kişisel oturumlarınıza dokunmaz, bütün trafiği dış ağ kilidinden geçer."),
    mod("uzanti", "Kendi Edge'im", "Giriş yaptığınız iç uygulamalarla çalışır. Küçük bir uzantı gerekir; ajan yalnızca paylaştığınız ve kendi açtığı sekmeleri görür."))
  if (s.ayar.edge !== "uzanti") return kutu
  const u = await api("GET", "/api/kurum/uzanti")
  const kopyala = (metin) => dene(async () => {
    await navigator.clipboard.writeText(metin)
    bildir("Kopyalandı.")
  })
  kutu.append(el("div", { class: "kart sakin" },
    el("h3", {}, u.bagli ? "Uzantı bağlı ✓" : "Uzantıyı bir kez kurun"),
    u.bagli ? el("p", {}, "Bir sekmeyi paylaşmak için Edge araç çubuğundaki Kurum Ajan simgesine basın.") : el("ol", {},
      el("li", {}, "Edge'de ", el("code", {}, "edge://extensions"), " adresini açıp ", el("strong", {}, "Geliştirici modu"), "nu etkinleştirin."),
      el("li", {}, el("strong", {}, "Paketlenmemiş öğe yükle"), "ye basıp şu klasörü seçin: ", el("code", {}, u.klasor), " ", el("button", { type: "button", onclick: kopyala(u.klasor) }, "Kopyala")),
      el("li", {}, "Araç çubuğundaki Kurum Ajan simgesine basıp şu kodu yapıştırın: ", el("code", { class: "kod" }, u.kod), " ", el("button", { type: "button", onclick: kopyala(u.kod) }, "Kopyala"))),
    el("small", {}, `Kurum politikası uzantıları engelliyorsa BT'den şu kimliğe izin isteyin: ${u.kimlik}`),
    el("div", { class: "dugmeler" }, el("button", { onclick: () => ayarAc() }, "Bağlantıyı denetle"))))
  return kutu
}

/** Yerleri bilinen düğmelerin resmi: göz modeli bunları doğru noktada bulursa ekranı da kullanabilir. */
function gozResmi() {
  const [w, h] = [1200, 750]
  const tuval = el("canvas", { width: w, height: h })
  const c = tuval.getContext("2d")
  c.fillStyle = "#f4f6f6"; c.fillRect(0, 0, w, h)
  c.fillStyle = "#0f5c63"; c.fillRect(0, 0, w, 56)
  c.font = "600 22px sans-serif"; c.fillStyle = "#fff"; c.fillText("Deneme ekranı", 24, 36)
  const kaydir = () => Math.round(Math.random() * 80)
  const hedefler = [["Müşteri Ara", 90 + kaydir(), 130 + kaydir()], ["Raporu Kaydet", 820 + kaydir(), 330 + kaydir()], ["Vazgeç", 300 + kaydir(), 600 + kaydir()]].map(([ad, x, y]) => {
    c.font = "20px sans-serif"
    const en = Math.round(c.measureText(ad).width) + 44
    c.fillStyle = "#fff"; c.strokeStyle = "#8a9a9c"; c.fillRect(x, y, en, 46); c.strokeRect(x, y, en, 46)
    c.fillStyle = "#172022"; c.fillText(ad, x + 22, y + 30)
    return { ad: `"${ad}" button`, x: x + en / 2, y: y + 23, w: en, h: 46 }
  })
  return { png: tuval.toDataURL("image/png"), genislik: w, yukseklik: h, hedefler }
}

function gozBolumu() {
  const s = d.durum
  const gorenler = s.llm.filter((m) => m.images)
  const sonuc = el("p", { role: "status" })
  const test = el("button", { type: "button", onclick: dene(async () => {
    test.disabled = true
    sonuc.className = "dusunce"
    sonuc.textContent = "Deneniyor; bir dakikayı bulabilir…"
    try {
      const c = await api("POST", "/api/kurum/goz", gozResmi())
      sonuc.className = c.tamam ? "tamam" : "yok"
      sonuc.textContent = c.tamam ? "✓ Göz modeli üç düğmeyi de doğru yerde buldu." : `✕ Bu model ekran kullanmak için yeterince isabetli değil: ${c.sonuclar.map((x) => `${x.ad.replace(/ button$/, "")} ${x.ayrinti}`).join(", ")}.`
    } catch (hata) {
      sonuc.className = "yok"
      sonuc.textContent = hata.message
    }
    test.disabled = false
  }) }, "Gözü test et")
  return el("section", {}, ...baslik("Görsel inceleme", "Ana modeliniz görüntü okuyamıyorsa bu model onun yerine bakar: sohbete eklediğiniz görselleri ve ekran görüntülerini inceler, yanıtı ana modele iletir. Görüntüde ne varsa kurumunuzun o model sunucusuna gider."),
    el("div", { class: "kart sakin" },
      gorenler.length
        ? [el("label", {}, "Göz modeli ", el("select", { "aria-label": "Göz modeli", onchange: (e) => ayarla({ goz: e.target.value })() },
            el("option", { value: "", selected: !s.ayar.goz }, "Seçin"), gorenler.map((m) => el("option", { value: `${m.id}/${m.model}`, selected: s.ayar.goz === `${m.id}/${m.model}` }, m.modelName)))),
          s.ayar.goz ? el("div", { class: "dugmeler" }, test) : null, sonuc]
        : [el("p", {}, s.gozArama.durum === "araniyor" ? "Görsel model aranıyor…" : "Henüz görsel okuyabilen model yok."), el("div", { class: "dugmeler" }, el("button", { class: "ana", onclick: () => ayarAc("model") }, "Modeller sayfasını aç"))]))
}

function gorselBolumu() {
  const s = d.durum
  if (!s.ayar.masaustu) return null
  return el("div", { class: "izin girinti" },
    anahtar("gorsel", "Görsel kip", "Öğe bilgisi vermeyen uygulamalarda (Citrix, bazı eski ekranlar) pencerenin görüntüsünü göz modeline gösterir." + (s.ayar.goz ? "" : " Göz modeli bağlanınca çalışır.")))
}

const s_java = () => d.durum.java
  ? [anahtar("java", "Java kod zekâsı", "Tamamlama, hata işaretleme, tanıma gitme, yeniden adlandırma. Bir Java dosyası açılınca başlar; yaklaşık 1 GB bellek kullanır. Ajan da düzenlediği dosyanın derleme hatalarını görür."),
      d.durum.ayar.java ? el("div", { class: "girinti" }, anahtar("javaCevrimdisi", "Maven çevrimdışı çalışsın", "Yalnızca bilgisayardaki .m2 deposu kullanılır. Kapatırsanız eksik kitaplıklar settings.xml'deki iç depodan indirilir; dış adresler yine engellenir.")) : null]
  : el("p", { class: "aciklama" }, d.durum.eklenti ? "Java tamamlama ve hata işaretleme için VS Code'un kendi Java eklentisini kullanabilirsiniz." : "Java kod zekâsı için java-destegi klasörü kurum-ajan.exe'nin yanında olmalı.")

async function araclar() {
  return [
    baslik("Araçlar"),
    el("div", { class: "izin" },
      anahtar("tarayici", "Edge kontrolü", "İç web uygulamalarını açar, tıklar, form doldurur, konsol ve ağ kayıtlarını okur."),
      await edgeBolumu(),
      anahtar("masaustu", "Masaüstü kontrolü (computer use)", "Windows uygulamalarında öğe ağacını okuyup tıklar ve yazar. Tarayıcı, terminal, parola yöneticisi ve bu uygulamanın kendi penceresi kapalıdır."),
      gorselBolumu(),
      s_java(),
      anahtar("hafiza", "Kalıcı hafıza", "Düzeltmelerinizi ve proje bilgilerini sonraki sohbetlerde hatırlar."),
      anahtar("komutAgi", "Komutların ağını kilitle", "curl, git, npm, pip gibi vekil ayarına uyan araçlar yalnızca iç ağa çıkabilir. Kesin güvence için güvenlik duvarı yine gerekir."),
      anahtar("gizle", "Parolaları modelden gizle", "Ayar dosyalarındaki parola ve anahtarlar modele GIZLI_… olarak gider; ajan dosyayı düzenleyince gerçek değer korunur. Kalıpla bulunur, hepsini yakalayacağı garanti değildir."),
      anahtar("haber", "Haber ver", "Pencere arkadayken iş bitince ya da ajan onayınızı beklerken Windows bildirimi gösterir."),
      anahtar("denetim", "Denetim kaydı", "Her araç çağrısını veri\\denetim altına yazar.")),
    gozBolumu(),
    baslik("Kancalar", "Araç çalışmadan önce veya sonra kendi komutunuzu çalıştırır. Önceki kanca sıfırdan farklı kodla biterse işlem durdurulur."),
    kancaFormu(),
  ].flat()
}

function kancaFormu() {
  const k = d.durum.ayar.kancalar
  const metin = (liste) => liste.map((h) => `${h.arac ?? "*"}: ${h.komut}`).join("\n")
  const coz = (deger) => deger.split("\n").filter((s) => s.trim()).map((s) => {
    const i = s.indexOf(":")
    if (i < 1) throw new Error(`"${s}" satırı "araç: komut" biçiminde değil.`)
    const arac = s.slice(0, i).trim()
    return { ...(arac === "*" ? {} : { arac }), komut: s.slice(i + 1).trim() }
  })
  const once = el("textarea", { rows: 2, placeholder: "shell: python kontrol.py", value: metin(k.aracOncesi) })
  const sonra = el("textarea", { rows: 2, placeholder: "edit|write: mvn -q spotless:apply", value: metin(k.aracSonrasi) })
  return el("div", { class: "alanlar tek" },
    el("label", {}, "Araçtan önce", once, el("small", {}, "Her satıra bir tane: araç: komut. Bütün araçlar için * yazın.")),
    el("label", {}, "Araçtan sonra", sonra),
    el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }),
      el("button", { class: "ana", onclick: dene(async () => ayarla({ kancalar: { aracOncesi: coz(once.value), aracSonrasi: coz(sonra.value) } })()) }, "Kancaları kaydet")))
}

// ---- MCP ----
const MCPDURUM = { connected: "bağlı", pending: "bağlanıyor", disabled: "kapalı", failed: "hata", needs_auth: "giriş gerekli" }
async function mcp(duzenlenen) {
  const liste = await api("GET", "/api/kurum/mcp")
  const durum = d.klasor ? await api("GET", `/api/mcp?${konum()}`).then((c) => c.data, () => []) : []
  const kaydet = (deger, mesaj) => dene(async () => {
    await api("PUT", "/api/kurum/mcp", deger)
    await api("POST", "/api/location/reload")
    await ayarAc("mcp")
    bildir(mesaj)
  })
  const satir = (m) => {
    const st = durum.find((x) => x.name === m.name)?.status
    return el("div", { class: "llm" },
      el("div", {}, el("strong", {}, m.name), el("span", { class: "etiket" }, m.disabled ? "kapalı" : (MCPDURUM[st?.status] ?? "proje seçilince bağlanır")),
        el("small", {}, m.type === "remote" ? m.url : m.command.join(" ")),
        st?.error ? el("small", { class: "yok" }, st.error) : null),
      el("button", { onclick: kaydet({ ...m, disabled: !m.disabled }, m.disabled ? "Açıldı." : "Kapatıldı.") }, m.disabled ? "Aç" : "Kapat"),
      el("button", { onclick: () => ciz(m) }, "Düzenle"),
      el("button", { class: "tehlike", onclick: dene(async () => {
        if (!(await onay(`${m.name} silinsin mi?`, "Sil"))) return
        await api("DELETE", "/api/kurum/mcp", { name: m.name })
        await api("POST", "/api/location/reload")
        await ayarAc("mcp")
      }) }, "Sil"))
  }
  const form = () => {
    const v = duzenlenen && duzenlenen !== "yeni" ? duzenlenen : { name: "", type: "local", command: [], url: "" }
    const tur = el("select", { name: "type" }, el("option", { value: "local", selected: v.type === "local" }, "Yerel program"), el("option", { value: "remote", selected: v.type === "remote" }, "İç ağdaki sunucu (HTTP)"))
    const hedef = el("input", { name: "hedef", required: true, value: v.type === "remote" ? v.url : v.command.join(" ") })
    const f = el("form", { class: "alanlar" },
      alan(v, "name", "Ad", "Küçük harf, rakam, tire.", { required: true, readOnly: duzenlenen !== "yeni" }),
      el("label", {}, "Tür", tur),
      el("label", { class: "genis" }, "Komut veya adres", hedef, el("small", {}, "Yerel: C:\\araclar\\jira-mcp.exe --salt-okunur. Boşluk içeren yolu tırnağa alın. Sunucu: https://mcp.kurum.local/jira")),
      el("div", { class: "dugmeler genis" }, el("span", { class: "bosluk" }), el("button", { type: "button", onclick: () => ayarAc("mcp") }, "Vazgeç"), el("button", { class: "ana", type: "submit" }, "Kaydet")))
    f.addEventListener("submit", (e) => {
      e.preventDefault()
      const parcala = (s) => [...s.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2])
      kaydet({ name: f.elements.namedItem("name").value.trim(), type: tur.value, ...(tur.value === "remote" ? { url: hedef.value } : { command: parcala(hedef.value) }) }, "MCP sunucusu kaydedildi.")()
    })
    return f
  }
  return [
    baslik("MCP sunucuları", "Jira, veritabanı veya kurum içi API gibi ek araçlar bağlar. Uzak sunucular yalnızca iç ağda olabilir."),
    liste.map(satir),
    duzenlenen ? form() : el("button", { onclick: () => ciz("yeni") }, "MCP sunucusu ekle"),
  ].flat()
}

// ---- veritabanı ----
async function veritabani(duzenlenen) {
  const v = await api("GET", "/api/kurum/veritabani")
  // Yeni kaynak ajanın araç listesine ancak yenileme ile girer.
  const yenile = async (mesaj) => {
    await api("POST", "/api/location/reload")
    await ayarAc("veri")
    bildir(mesaj)
  }
  const satir = (k) => {
    const sonuc = el("small", { role: "status" })
    const dugme = el("button", { onclick: dene(async () => {
      dugme.disabled = true
      sonuc.className = ""
      sonuc.textContent = "Bağlanıyor…"
      try {
        const c = await api("POST", "/api/kurum/veritabani-dene", { ad: k.ad })
        sonuc.className = c.tablo === 0 ? "uyari" : "tamam"
        sonuc.textContent = c.tablo === 0 ? "Bağlandı ama şemada görünen tablo yok: şema adı yanlış ya da yetki eksik." : `Bağlandı (${c.ms} ms)${c.tablo ? `, ${c.tablo} tablo görünüyor` : ""}.`
      } catch (hata) {
        sonuc.className = "yok"
        sonuc.textContent = hata.message
      } finally {
        dugme.disabled = false
      }
    }) }, "Bağlantıyı dene")
    return el("div", { class: "llm" },
      el("div", {}, el("strong", {}, k.ad), k.parola ? null : el("span", { class: "etiket" }, "parola yok"), el("small", {}, `${k.adres} · ${k.sema} · ${k.kullanici}`), sonuc),
      dugme, el("button", { onclick: () => ciz(k) }, "Düzenle"),
      el("button", { class: "tehlike", onclick: dene(async () => {
        if (!(await onay(`${k.ad} silinsin mi?`, "Sil"))) return
        await api("DELETE", "/api/kurum/veritabani-kaynak", { ad: k.ad })
        await yenile("Silindi.")
      }) }, "Sil"))
  }
  const form = () => {
    const yeni = duzenlenen === "yeni"
    const son = v.kaynaklar.at(-1)
    // Aynı veritabanının ikinci şeması eklenirken adres ve kullanıcı hazır gelir.
    const k = yeni ? { ad: "", adres: son?.adres ?? "", sema: "", kullanici: son?.kullanici ?? "" } : duzenlenen
    const f = el("form", { class: "alanlar", autocomplete: "off" },
      alan(k, "ad", "Ad", "Ajanın ve testlerin kullanacağı kısa ad.", { required: true, placeholder: "limit" }),
      alan(k, "sema", "Şema", "", { required: true, placeholder: "LIMITLER" }),
      alan(k, "adres", "Veritabanı adresi", "tnsnames.ora adı ya da sunucu:1521/servis. Yalnızca test ortamı.", { genis: true, required: true, placeholder: "TESTDB" }),
      alan(k, "kullanici", "Kullanıcı", "Yalnızca SELECT yetkisi olan bir hesap kullanın.", { required: true }),
      el("label", {}, "Parola", el("input", { type: "password", name: "parola", autocomplete: "new-password", placeholder: k.parola || son ? "Kayıtlı; değiştirmek için yazın" : "" })),
      el("div", { class: "dugmeler genis" }, el("span", { class: "bosluk" }), el("button", { type: "button", onclick: () => ayarAc("veri") }, "Vazgeç"), el("button", { class: "ana", type: "submit" }, "Kaydet")))
    f.addEventListener("submit", dene(async (e) => {
      e.preventDefault()
      const deger = { ...Object.fromEntries(new FormData(f)), ...(yeni ? {} : { eski: k.ad }) }
      let c = await api("PUT", "/api/kurum/veritabani-kaynak", deger)
      if (c.uretim) {
        if (!(await onay(`${c.uretim} Test veritabanı olduğundan emin misiniz?`, "Evet, test veritabanı"))) return
        c = await api("PUT", "/api/kurum/veritabani-kaynak", { ...deger, eminim: true })
      }
      await yenile("Kaydedildi. Bağlantıyı deneyin.")
    }))
    return f
  }
  const genel = el("form", { class: "alanlar tek", autocomplete: "off" },
    alan(v, "tns", "tnsnames.ora", "Adresi TNS adıyla yazıyorsanız gerekir.", { placeholder: "C:\\oracle\\network\\admin\\tnsnames.ora" }),
    alan(v, "surucu", "JDBC sürücüsü (ojdbc jar)", v.surucu ? "" : v.bulunan.surucu ? `Boş bırakılırsa: ${v.bulunan.surucu}` : "Maven deponuzda bulunamadı; dosyanın yolunu yazın."),
    alan(v, "java", "Java 17+ klasörü", v.java ? "" : v.bulunan.java ? `Boş bırakılırsa: ${v.bulunan.java}` : "Bu bilgisayarda bulunamadı; JDK klasörünün yolunu yazın."),
    el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }), el("button", { type: "submit" }, "Kaydet")))
  genel.addEventListener("submit", dene(async (e) => {
    e.preventDefault()
    await api("PUT", "/api/kurum/veritabani", Object.fromEntries(new FormData(genel)))
    await ayarAc("veri")
    bildir("Kaydedildi.")
  }))
  return [
    baslik("Test veritabanları", "Ajan tabloları arar, yapısını ve satırlarını okur; hiçbir şeyi değiştiremez. Okunan satırlar, içlerinde müşteri verisi varsa o da, kurumunuzun modeline ve bu bilgisayardaki sohbet kaydına gider."),
    v.kaynaklar.map(satir),
    duzenlenen ? form() : el("button", { class: v.kaynaklar.length ? "" : "ana", onclick: () => ciz("yeni") }, "Veritabanı ekle"),
    el("details", { open: !v.bulunan.surucu || !v.bulunan.java }, el("summary", {}, "Bağlantı dosyaları"), genel),
  ].flat()
}

// ---- kurallar ve hafıza ----
async function kurallar() {
  const bolum = async (ad, etiket, not) => {
    const adres = `/api/kurum/metin?ad=${ad}&klasor=${encodeURIComponent(d.klasor)}`
    const v = await api("GET", adres)
    const kutu = el("textarea", { rows: ad.endsWith("hafiza") ? 6 : 12, "aria-label": etiket, value: v.metin })
    // textarea satır sonlarını dönüştürür; karşılaştırma sunucudan gelen özgün metinle yapılır.
    let eski = v.metin
    return el("section", {}, baslik(etiket, not), el("div", { class: "alanlar tek" }, kutu, el("small", {}, v.yol),
      el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }), el("button", { class: "ana", onclick: dene(async () => {
        await api("PUT", "/api/kurum/metin", { ad, klasor: d.klasor, eski, metin: kutu.value })
        eski = kutu.value
        bildir("Kaydedildi. Yeni sohbetlerde geçerli olur.")
      }) }, "Kaydet"))))
  }
  return [
    d.klasor ? await bolum("proje-kurallari", "Bu projenin kuralları", "Projenin kökündeki AGENTS.md. Derleme ve test komutlarını, mimari kararları yazın. /init ile ajana hazırlatabilirsiniz.") : null,
    await bolum("genel-kurallar", "Genel kurallar", "Bütün projelerde geçerlidir."),
    d.klasor ? await bolum("proje-hafiza", "Bu projenin hafızası", "Ajanın bu proje için kaydettiği notlar. Yanlış olanı silin.") : null,
    await bolum("genel-hafiza", "Genel hafıza", "Tercihleriniz."),
  ]
}

// ---- denetim ----
async function kayitlar() {
  const k = await api("GET", "/api/kurum/kayitlar")
  const ozet = (e) => {
    const g = e.girdi ?? {}
    return e.adres ?? e.hata ?? g.command ?? g.path ?? g.url ?? g.action ?? g.pattern ?? e.komut ?? ""
  }
  const yaz = (x) => (typeof x === "string" ? x : JSON.stringify(x))
  return [
    baslik("Denetim kaydı", d.durum.ayar.denetim ? "Son 200 kayıt. Dosya içerikleri yazılmaz, yalnızca uzunluk ve özet tutulur." : "Kayıt kapalı. Araçlar sayfasından açabilirsiniz."),
    k.intact ? null : el("div", { class: "hata-kutu" }, "Bugünkü kayıt zinciri kopuk: dosya sonradan değiştirilmiş olabilir."),
    k.entries.length
      ? el("table", { class: "kayit" }, el("tr", {}, ["Saat", "Tür", "Araç", "Ayrıntı"].map((x) => el("th", {}, x))),
          k.entries.map((e) => el("tr", {}, el("td", {}, new Date(e.zaman).toLocaleTimeString("tr")), el("td", {}, [e.tur, e.durum].filter(Boolean).join(" · ")), el("td", {}, e.arac ?? ""), el("td", {}, yaz(ozet(e)).slice(0, 160)))))
      : el("p", {}, "Henüz kayıt yok."),
    el("small", {}, k.file),
  ].flat()
}

// ---- kullanım özeti ----
let donem = 30
async function kullanim() {
  const r = await api("GET", `/api/kurum/kullanim?gun=${donem}`)
  const cerceve = el("iframe", { class: "rapor uzun", title: "Kullanım özeti", srcdoc: r.html })
  cerceve.setAttribute("sandbox", "allow-same-origin allow-modals")
  return [
    baslik("Kullanım özeti", "Kaç iş yapıldığı ve ne kadar sürdüğü. Yalnızca bu bilgisayardaki ölçülmüş değerler; hiçbir yere gönderilmez."),
    el("div", { class: "dugmeler secimler" },
      el("select", { "aria-label": "Dönem", onchange: (e) => { donem = Number(e.target.value); ayarAc("kullanim") } }, [[7, "Son 7 gün"], [30, "Son 30 gün"], [90, "Son 90 gün"]].map(([v, t]) => el("option", { value: String(v), selected: v === donem }, t))),
      el("span", { class: "bosluk" }),
      el("button", { onclick: dene(async () => { await navigator.clipboard.writeText(r.metin); bildir("Özet kopyalandı.") }) }, "Özeti kopyala"),
      d.durum.eklenti ? null : el("button", { onclick: () => cerceve.contentWindow.print() }, "Yazdır ya da PDF"),
      el("button", { onclick: dene(async () => bildir(`Kaydedildi: ${(await api("POST", "/api/kurum/kullanim", { gun: donem })).dosya}`)) }, "Dosyaya kaydet")),
    cerceve,
  ].flat()
}

// ---- sistem durumu ----
const ISARET = { tamam: ["✓", "tamam"], uyari: ["!", "uyari"], hata: ["✕", "yok"], bekliyor: ["…", "uyari"] }
async function durumlar() {
  const s = d.durum
  const yeniden = el("button", { class: "ana", onclick: dene(async () => {
    yeniden.disabled = true
    yeniden.textContent = "Denetleniyor…"
    try {
      await api("POST", "/api/kurum/denetle")
    } finally {
      await ayarAc("durum")
    }
  }) }, "Yeniden denetle")
  return [
    baslik("Sistem durumu", "Her açılışta denetlenir. Eksik adım tamamlanır, tamam olan atlanır."),
    el("ul", { class: "adimlar" }, s.adimlar.map((a) => el("li", {},
      el("b", { class: ISARET[a.durum][1] }, ISARET[a.durum][0]),
      el("span", {}, a.ad, el("small", {}, a.ayrinti), a.cozum && a.durum !== "tamam" ? el("small", { class: ISARET[a.durum][1] }, `Çözüm: ${a.cozum}`) : null),
      el("small", {}, new Date(a.zaman).toLocaleTimeString("tr"))))),
    el("div", { class: "dugmeler" }, yeniden),
    baslik("Engellenen bağlantılar"),
    s.blocked.length
      ? el("ul", {}, s.blocked.slice(-15).reverse().map((b) => el("li", {}, `${new Date(b.time).toLocaleTimeString("tr")} · ${b.host} · ${b.reason}`)))
      : el("p", {}, "Bu açılışta engellenen bağlantı yok."),
    el("small", {}, `Yapılandırma: ${s.configFile}`),
  ].flat()
}
