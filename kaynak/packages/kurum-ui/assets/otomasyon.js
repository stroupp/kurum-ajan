// Test otomasyonu sayfası: projeyi seçilen akışta (lokal ya da test ortamı) sayfa sayfa otomatize eder.
import { $, api, bildir, d, dene, el, onay } from "./ortak.js"

let islev = {}
/** app.js verir: donus (sohbete dön), oturumAc, klasorSec, farkGorunumu. */
export const otomasyonKur = (v) => (islev = v)

let v = null
let formda = false
let suzgec = ""
let sayac = 0
let sonCizim = {}

const yukle = async () => (v = await api("GET", `/api/kurum/otomasyon?klasor=${encodeURIComponent(d.klasor)}`))
const islem = (ad, ek = {}) => api("POST", "/api/kurum/otomasyon", { klasor: d.klasor, islem: ad, ...ek })

export const otomasyonAc = dene(async () => {
  if (!d.klasor) return bildir("Önce proje klasörünü seçin.")
  d.sayfa = "otomasyon"
  document.body.classList.add("ayarda")
  $("#otomasyon").setAttribute("aria-pressed", "true")
  await yukle()
  formda = !v.kayitli
  sonCizim = {}
  cerceve()
  izle()
})

/** Çalışan iş varken ekranı tazeler; sayfadan çıkınca durur. */
function izle() {
  clearTimeout(sayac)
  if (d.sayfa !== "otomasyon" || formda) return
  sayac = setTimeout(async () => {
    try {
      await yukle()
      if (d.sayfa === "otomasyon" && !formda) guncelle()
    } catch {
      // Bağlantı gelince sürer.
    }
    izle()
  }, v.surucu?.calisiyor ? 1500 : 5000)
}

/** Düğme işlemi: sürerken düğme kapalıdır, bitince ekran tazelenir. */
const yap = (is) => dene(async (e) => {
  const dugme = e?.currentTarget
  if (dugme) dugme.disabled = true
  try {
    await is()
  } finally {
    if (dugme) dugme.disabled = false
    await yukle()
    if (d.sayfa === "otomasyon" && !formda) guncelle()
    izle()
  }
})

function cerceve() {
  $("#ekran").replaceChildren(
    el("div", { class: "ust" }, el("h1", {}, "Test otomasyonu"),
      el("span", { id: "otoDugmeler", class: "dugmeler" }),
      el("button", { onclick: () => islev.donus() }, "Sohbete dön")),
    el("div", { class: "akis" }, el("div", { class: "sayfa oto", id: "oto" })))
  if (formda) return $("#oto").replaceChildren(form())
  $("#oto").replaceChildren(
    el("div", { id: "otoAkis" }), el("div", { id: "otoDurum" }), el("div", { id: "otoBekleyen" }),
    el("div", { class: "otoListe" },
      el("input", { type: "search", placeholder: "Sayfalarda ara", "aria-label": "Sayfalarda ara", value: suzgec, oninput: (e) => { suzgec = e.target.value; guncelle() } }),
      el("div", { id: "otoTablo" })),
    el("details", { id: "otoGunluk" }, el("summary", {}, "Neler yapıldı"), el("ol", {})))
  guncelle()
}

/** Yalnızca değişen bölümü yeniden çizer: odak ve kaydırma yerinde kalır. */
function bolum(id, veri, ciz) {
  const iz = JSON.stringify(veri)
  if (sonCizim[id] === iz) return
  sonCizim[id] = iz
  $(`#${id}`)?.replaceChildren(...[ciz()].flat().filter(Boolean))
}

function guncelle() {
  const { plan, surucu: s, ayar } = v
  const calisiyor = s.calisiyor
  const secili = plan.sayfalar.filter((x) => x.secili)
  // Test ortamı akışında program sürümün çıkmasını kendisi izler; lokal akışta sıra kullanıcıdadır.
  const bekliyor = s.acik && ayar.mod === "ortam"
  bolum("otoDugmeler", [calisiyor, bekliyor, secili.length, plan.sayfalar.length, Object.keys(plan.giris.test).length], () => [
    calisiyor || bekliyor
      ? el("button", { onclick: yap(() => islem("durdur")) }, "Durdur")
      : el("button", { class: "ana", disabled: !secili.length, onclick: yap(() => islem("baslat")) }, Object.keys(plan.giris.test).length ? "Devam et" : "Başlat"),
    el("button", { disabled: calisiyor, onclick: yap(() => islem("kesfet")) }, plan.sayfalar.length ? "Sayfaları yenile" : "Sayfaları bul"),
    el("button", { disabled: calisiyor, onclick: () => { formda = true; sonCizim = {}; cerceve() } }, "Ayarlar"),
  ])
  bolum("otoAkis", [ayar.mod, ayar.lokal.adres, ayar.ortam, calisiyor, ayar.ui], () => akisSecimi(ayar.mod, calisiyor, yapMod))
  bolum("otoDurum", [s, secili.length, secili.filter((x) => x.tamam).length], () => durumSeridi(secili, s))
  bolum("otoBekleyen", [plan, calisiyor, ayar.mod, s.ekle], () => bekleyenler(plan, calisiyor, ayar.mod, s.ekle))
  bolum("otoTablo", [plan.sayfalar, s.sayfa, suzgec, ayar.mod], () => tablo(plan.sayfalar, s))
  bolum("otoGunluk", s.gunluk, () => [el("summary", {}, "Neler yapıldı"),
    el("ol", {}, [...s.gunluk].reverse().map((x) => el("li", {}, el("small", {}, new Date(x.zaman).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })), " ", x.metin)))])
}

const AKIS = [
  ["lokal", "Lokal", "UI bu bilgisayarda çalışır. Test-id'ler UI klasörünüze eklenir, testler hemen koşar.", (a) => a.lokal.adres],
  ["ortam", "Test ortamı", "Test-id'ler ayrı bir dalla Bitbucket'a gider. Sürüm ortama çıkınca testler orada koşar.", (a) => a.ortam.adres],
]
const yapMod = (mod) => yap(async () => {
  const eksik = mod === "ortam" ? !v.ayar.ortam.adres : !v.ayar.lokal.adres
  if (eksik) {
    v.ayar.mod = mod
    formda = true
    sonCizim = {}
    return cerceve()
  }
  await islem("mod", { ad: mod })
})
const akisSecimi = (secili, kapali, degis) =>
  el("div", { class: "akisSecim", role: "radiogroup", "aria-label": "Çalışma akışı" }, AKIS.map(([id, ad, not, adres]) =>
    el("button", { type: "button", role: "radio", "aria-checked": String(id === secili), disabled: kapali && id !== secili, onclick: (e) => id !== secili && degis(id)(e) },
      el("strong", {}, ad), el("span", {}, not), v.kayitli && !formda ? el("small", {}, adres(v.ayar) || "Adres girilmedi") : null)))

function durumSeridi(secili, s) {
  const tamam = secili.filter((x) => x.tamam).length
  return [
    secili.length ? el("div", { class: "ilerleme" }, el("progress", { max: secili.length, value: tamam, "aria-label": "Tamamlanan sayfalar" }), el("span", {}, `${tamam} / ${secili.length} sayfa tamam`)) : null,
    s.calisiyor
      ? el("div", { class: "serit" }, el("span", { class: "calisanIs" }, s.izin ? "Ajan izin bekliyor" : s.adim || "Hazırlanıyor"), s.oturum ? el("button", { onclick: () => islev.oturumAc(s.oturum) }, "Ajanı izle") : null)
      : s.not ? el("div", { class: s.hata ? "hata-kutu" : "serit", style: "white-space:pre-wrap" }, s.not) : null,
  ]
}

const sayi = (n, ad) => `${n} ${ad}`
function bekleyenler(plan, calisiyor, mod, ekle) {
  const sirada = (ad) => ekle.includes("") || ekle.includes(ad)
  const kartlar = []
  if (mod === "lokal") {
    const moduller = new Map()
    for (const x of plan.sayfalar) if (x.secili && x.bekleyen === "id-onay") moduller.set(x.modul, [...(moduller.get(x.modul) ?? []), x])
    const toplam = [...moduller.values()].flat()
    if (toplam.length) kartlar.push(el("div", { class: "kart" }, el("h3", {}, "Test-id onayı"),
      el("p", {}, `${sayi(toplam.length, "sayfada")} ${sayi(toplam.reduce((n, x) => n + x.id.eklenebilir, 0), "eksik test-id var")}. Onaylarsanız UI klasörünüzdeki koda eklenir; commit'i siz atarsınız.`),
      el("ul", { class: "otoModul" }, [...moduller].map(([ad, sayfalar]) => el("li", {},
        el("span", {}, el("strong", {}, ad), ` ${sayfalar.length} sayfa, ${sayfalar.reduce((n, x) => n + x.id.eklenebilir, 0)} test-id`),
        el("button", { onclick: () => idGoster(ad, "lokal") }, "Göster"),
        el("button", { disabled: sirada(ad), onclick: yap(() => islem("id-ekle", { ad })) }, sirada(ad) ? "Sırada" : "Ekle")))),
      moduller.size > 1 ? el("div", { class: "dugmeler" }, el("button", { class: "ana", disabled: sirada(), onclick: yap(() => islem("id-ekle")) }, "Hepsini ekle")) : null,
      calisiyor ? el("small", {}, ekle.length ? "Şu anki sayfa bitince eklenecek." : "İş sürerken onaylarsanız şu anki sayfa bitince eklenir.") : null))
  } else {
    for (const m of plan.moduller) {
      if (m.durum === "ortamda") continue
      const hazir = m.durum === "hazir"
      kartlar.push(el("div", { class: `kart${hazir ? "" : " sakin"}` },
        el("h3", {}, `${m.ad}: ${hazir ? "göndermenizi bekliyor" : m.durum === "birlesti" ? "ortama çıkması bekleniyor" : "birleşmesi bekleniyor"}`),
        el("p", {}, `${m.sayfalar.length} sayfa, ${m.eklenen} test-id, ${m.dosyalar.length} dosya. Yalnızca test-id eklendiği doğrulandı.${m.elle ? ` ${m.elle} elemana kendiliğinden id verilemedi.` : ""}`),
        el("code", {}, m.dal), m.not ? el("p", {}, m.not) : null,
        el("div", { class: "dugmeler" },
          el("button", { onclick: () => idGoster(m.ad, "ortam") }, "Farkı gör"),
          hazir
            ? el("button", { class: "ana", onclick: yap(async () => (await onay(`${m.dal} dalı ${v.ayar.ui} deposuna gönderilsin mi?`, "Gönder")) && islem("gonder", { ad: m.ad })) }, "Bitbucket'a gönder")
            : [m.pr ? el("a", { href: m.pr, target: "_blank", rel: "noreferrer" }, "Pull request aç") : null,
              el("button", { onclick: yap(() => islem("yokla")) }, "Ortama çıktı mı bak"),
              el("button", { onclick: yap(async () => (await onay("Bu modülün test-id'leri test ortamına çıktı mı?", "Evet, çıktı")) && islem("ortamda", { ad: m.ad })) }, "Ortama çıktı")])))
    }
  }
  for (const x of plan.sayfalar) if (x.secili && x.engel?.mod === mod) kartlar.push(el("div", { class: "kart" },
    el("h3", {}, `${x.ad}: ${x.engel.tur}`), el("p", { style: "white-space:pre-wrap" }, x.engel.neden),
    el("div", { class: "dugmeler" },
      el("button", { onclick: yap(() => islem("yeniden", { ad: x.ad })) }, "Yeniden dene"),
      x.oturum ? el("button", { onclick: () => islev.oturumAc(x.oturum) }, "Sohbeti aç") : null)))
  return kartlar
}

const idGoster = dene(async (ad, mod) => {
  const c = await islem("id-goster", { ad })
  const kutu = $("#klasor")
  kutu.replaceChildren(el("h2", {}, `${ad}: eklenecek test-id'ler`),
    mod === "ortam" ? el("div", { class: "arac" }, islev.farkGorunumu(c.fark))
      : el("div", { class: "kaydir" }, el("table", { class: "kayit duz" }, el("thead", {}, el("tr", {}, ["Dosya", "Eleman", "Test-id"].map((x) => el("th", {}, x)))),
        el("tbody", {}, c.idler.map((x) => el("tr", {}, el("td", {}, `${x.dosya}:${x.satir}`), el("td", {}, `<${x.eleman}>`), el("td", {}, el("code", {}, x.id))))))),
    el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }), el("button", { onclick: () => kutu.close() }, "Kapat")))
  kutu.showModal()
})

const BEKLEYEN = { "id-onay": "Test-id onayı bekliyor", "id-hazirla": "Test-id eksik", gonder: "Göndermeniz bekleniyor", ortam: "Ortama çıkması bekleniyor" }
function sayfaDurumu(x, s) {
  if (s.calisiyor && s.sayfa === x.ad) return ["calisanIs", "Çalışıyor"]
  if (!x.secili) return ["soluk", "Seçilmedi"]
  if (x.engel?.mod === v.ayar.mod) return ["yok", x.engel.tur]
  if (x.tamam) return ["tamam", `Tamam, ${x.test[v.ayar.mod].senaryo} senaryo`]
  if (x.bekleyen) return ["", BEKLEYEN[x.bekleyen] + (x.yazilan ? ", test yazıldı" : "")]
  if (x.kismi) return ["", "Açılış testi geçti"]
  return ["soluk", x.yazilan ? "Koşulacak" : "Sırada"]
}

function tablo(sayfalar, s) {
  if (!sayfalar.length) return el("p", { class: "aciklama" }, s.calisiyor ? "Sayfalar koddan okunuyor." : "Henüz sayfa yok. \"Sayfaları bul\" ile UI kodundan çıkarın.")
  const ara = suzgec.trim().toLocaleLowerCase("tr")
  const gorunen = sayfalar.filter((x) => !ara || `${x.ad} ${x.modul} ${x.rota}`.toLocaleLowerCase("tr").includes(ara))
  const hepsi = gorunen.length > 0 && gorunen.every((x) => x.secili)
  const sec = (liste, secili) => yap(() => islem("sec", { sayfalar: liste.map((x) => x.ad), secili }))
  return el("table", { class: "kayit duz otoTablo" },
    el("thead", {}, el("tr", {}, el("th", {}, el("input", { type: "checkbox", checked: hepsi, "aria-label": "Görünen sayfaların hepsini seç", onchange: (e) => sec(gorunen, e.target.checked)() })),
      ["Sayfa", "Modül", "Tür", "Test-id", "Durum"].map((ad) => el("th", {}, ad)))),
    el("tbody", {}, gorunen.map((x) => {
      const [sinif, yazi] = sayfaDurumu(x, s)
      return el("tr", {},
        el("td", {}, el("input", { type: "checkbox", checked: x.secili, "aria-label": `${x.ad} sayfasını otomatize et`, onchange: (e) => sec([x], e.target.checked)() })),
        el("td", { title: x.dosya }, el("strong", {}, x.ad), el("small", {}, x.rota || x.dosya)),
        el("td", {}, x.modul), el("td", {}, [x.tur, x.zorluk].filter(Boolean).join(", ")),
        el("td", {}, `${x.id.var} / ${x.id.toplam}`),
        el("td", { class: sinif }, yazi, x.oturum ? el("button", { class: "bag", onclick: () => islev.oturumAc(x.oturum) }, "Sohbet") : null,
          x.secili && !x.tamam && !x.engel && x !== sayfalar[0] ? el("button", { class: "bag", title: "Bu sayfa önce yapılsın", "aria-label": `${x.ad} sayfasını öne al`, onclick: yap(() => islem("one-al", { ad: x.ad })) }, "Öne al") : null))
    })))
}

// ---- ayar formu ----
function form() {
  const a = structuredClone(v.ayar)
  const alan = (etiket, deger, yaz, not, ek = {}) => el("label", {}, etiket, el("input", { value: deger ?? "", oninput: (e) => yaz(e.target.value.trim()), ...ek }), not ? el("small", {}, not) : null)
  const secim = (etiket, deger, yaz, secenekler, not) => el("label", {}, etiket,
    el("select", { onchange: (e) => yaz(e.target.value) }, secenekler.map(([id, ad]) => el("option", { value: id, selected: id === deger }, ad))), not ? el("small", {}, not) : null)
  let parola = ""
  const akis = el("div", {})
  const modAlanlari = el("div", { class: "alanlar tek" })
  const ciz = () => {
    akis.replaceChildren(akisSecimi(a.mod, false, (id) => () => { a.mod = id; ciz() }))
    modAlanlari.replaceChildren(...(a.mod === "lokal"
      ? [
        alan("UI projesinin klasörü", a.ui, (x) => (a.ui = x), "Bu bilgisayardaki React projesi.", { placeholder: "C:\\projeler\\uygulama-ui", required: true }),
        alan("Uygulamanın adresi", a.lokal.adres, (x) => (a.lokal.adres = x), "", { placeholder: "http://localhost:3000/", required: true }),
        alan("Başlatma komutu (isteğe bağlı)", a.lokal.baslat, (x) => (a.lokal.baslat = x), "Uygulama açık değilse bununla başlatılır, iş bitince kapatılır.", { placeholder: "npm start" }),
      ]
      : [
        alan("UI projesi", a.ui, (x) => (a.ui = x), "Bitbucket adresi ya da bu bilgisayardaki klasörü. Kod ayrı bir kopyaya alınır, klasörünüze dokunulmaz.", { placeholder: "https://bitbucket.kurum/scm/proje/uygulama-ui.git", required: true }),
        alan("Test ortamının adresi", a.ortam.adres, (x) => (a.ortam.adres = x), "", { placeholder: "https://uygulama.test.kurum/", required: true }),
        alan("Test ortamına çıkan dal", a.ortam.dal, (x) => (a.ortam.dal = x), "Test-id'ler bu dalın üstüne hazırlanır ve pull request ile buraya birleşir.", { placeholder: "develop", required: true }),
      ]))
  }
  ciz()
  const f = el("form", { class: "otoForm", autocomplete: "off", onsubmit: dene(async (e) => {
    e.preventDefault()
    const dugme = f.querySelector("button.ana")
    dugme.disabled = true
    try {
      await api("PUT", "/api/kurum/otomasyon", { ayar: a, ...(parola ? { parola } : {}) })
      const ayni = a.test.replace(/[\\/]+$/, "").toLowerCase() === d.klasor.replace(/[\\/]+$/, "").toLowerCase()
      // Testler ayrı klasördeyse o klasör açılır: ajanın sohbetleri ve dosyaları oradadır.
      if (!ayni) await islev.klasorSec(a.test, true)
      formda = false
      d.sayfa = "otomasyon"
      sonCizim = {}
      await yukle()
      cerceve()
      izle()
    } finally {
      dugme.disabled = false
    }
  }) },
    el("h2", {}, "Nerede çalışalım?"), akis, modAlanlari,
    el("h2", {}, "Test kullanıcısı"), el("p", { class: "aciklama" }, "Uygulama giriş istiyorsa doldurun. Parola şifreli saklanır; modele, koda ve loga yazılmaz."),
    el("div", { class: "alanlar tek iki" },
      alan("Kullanıcı adı", a.kullanici, (x) => (a.kullanici = x)),
      el("label", {}, "Parola", el("input", { type: "password", autocomplete: "new-password", placeholder: v.parola ? "Kayıtlı; değiştirmek için yazın" : "", oninput: (e) => (parola = e.target.value) }))),
    el("h2", {}, "Kapsam"),
    el("div", { class: "alanlar tek" }, secim("Ne kadar derin?", a.derinlik, (x) => (a.derinlik = x), [["ana", "Açılış testi, sonra ana akış ve alan doğrulamaları"], ["acilis", "Yalnızca açılış testi"]], "Önce bütün sayfaların açılış testi yazılır, ana akışlar ondan sonra başlar.")),
    el("details", {}, el("summary", {}, "Gelişmiş"), el("div", { class: "alanlar tek" },
      alan("Test projesinin klasörü", a.test, (x) => (a.test = x), "Boşsa kurulur; var olan Selenide + Cucumber projesi de olur.", { required: true }),
      alan("Java paketi", a.paket, (x) => (a.paket = x), "Yalnızca yeni kurulan projede kullanılır."),
      secim("Tarayıcı", a.tarayici, (x) => (a.tarayici = x), [["edge", "Edge"], ["chrome", "Chrome"]], "Yalnızca yeni kurulan projede kullanılır."),
      alan("Tarayıcı sürücüsü", a.surucu, (x) => (a.surucu = x), "Tarayıcınızla aynı ana sürümde olmalı.", { placeholder: "C:\\araclar\\msedgedriver.exe" }),
      alan("Java 17+ klasörü", a.java, (x) => (a.java = x), v.bulunan.java ? `Boş bırakılırsa: ${v.bulunan.java}` : "Bu bilgisayarda bulunamadı; yolunu yazın."),
      alan("Maven (mvn.cmd)", a.maven, (x) => (a.maven = x), v.bulunan.maven ? `Boş bırakılırsa: ${v.bulunan.maven}` : "Bu bilgisayarda bulunamadı; projede mvnw.cmd yoksa yolunu yazın."),
      alan("Maven settings.xml", a.mavenAyar, (x) => (a.mavenAyar = x), "Boş bırakılırsa kullanıcı klasörünüzdeki .m2\\settings.xml kullanılır."))),
    el("div", { class: "dugmeler" }, el("button", { class: "ana", type: "submit" }, v.kayitli ? "Kaydet" : "Kaydet ve sayfaları bul"),
      v.kayitli ? el("button", { type: "button", onclick: () => otomasyonAc() }, "Vazgeç") : null))
  return f
}
