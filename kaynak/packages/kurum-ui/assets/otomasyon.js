// Test otomasyonu sayfası: projeyi seçilen akışta (lokal ya da test ortamı) sayfa sayfa otomatize eder.
import { $, api, bildir, d, dene, doldur, el, metinSor, onay } from "./ortak.js"

let islev = {}
/** app.js verir: donus (sohbete dön), oturumAc, klasorSec, farkGorunumu. */
export const otomasyonKur = (v) => (islev = v)

let v = null
let formda = false
let suzgec = ""
let sayac = 0
let sonCizim = {}

/** `taze`: tarayıcı sürücüsü yeniden aranır; form açılırken istenir. */
const yukle = async (taze) => (v = await api("GET", `/api/kurum/otomasyon?klasor=${encodeURIComponent(d.klasor)}${taze ? "&taze=1" : ""}`))
const islem = (ad, ek = {}) => api("POST", "/api/kurum/otomasyon", { klasor: d.klasor, islem: ad, ...ek })

export const otomasyonAc = dene(async () => {
  if (!d.klasor) return bildir("Önce proje klasörünü seçin.")
  d.sayfa = "otomasyon"
  document.body.classList.add("ayarda")
  $("#otomasyon").setAttribute("aria-pressed", "true")
  await yukle(true)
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
    el("div", { id: "otoAkis" }), el("div", { id: "otoDurum" }), el("div", { id: "otoGece" }), el("div", { id: "otoBekleyen" }),
    el("div", { class: "otoListe" },
      el("div", { class: "dugmeler" },
        el("input", { type: "search", placeholder: "Sayfalarda ara", "aria-label": "Sayfalarda ara", value: suzgec, oninput: (e) => { suzgec = e.target.value; guncelle() } }),
        el("button", { onclick: sayfaEkle }, "Sayfa ekle")),
      el("div", { id: "otoTablo" })),
    el("details", { id: "otoGunluk" }, el("summary", {}, "Neler yapıldı"), el("ol", {})))
  guncelle()
}

/** Yalnızca değişen bölümü yeniden çizer: odak ve kaydırma yerinde kalır. */
function bolum(id, veri, ciz) {
  const iz = JSON.stringify(veri)
  if (sonCizim[id] === iz) return
  sonCizim[id] = iz
  if ($(`#${id}`)) doldur($(`#${id}`), ciz())
}

function guncelle() {
  const { plan, surucu: s, ayar } = v
  const calisiyor = s.calisiyor
  const secili = plan.sayfalar.filter((x) => x.secili)
  // Test ortamı akışında program sürümün çıkmasını kendisi izler; lokal akışta sıra kullanıcıdadır.
  const bekliyor = s.acik && ayar.mod === "ortam"
  const gecen = Object.keys(plan.giris.test).length
  bolum("otoDugmeler", [calisiyor, bekliyor, secili.length, plan.sayfalar.length, gecen, Boolean(plan.giris.test[ayar.mod])], () => [
    calisiyor || bekliyor
      ? el("button", { onclick: yap(() => islem("durdur")) }, "Durdur")
      : el("button", { class: "ana", disabled: !secili.length, onclick: yap(() => islem("baslat")) }, gecen ? "Devam et" : "Başlat"),
    plan.giris.test[ayar.mod] ? el("button", { disabled: calisiyor, title: "Biten bütün testleri birlikte koşar", onclick: yap(() => islem("hepsini-kos")) }, "Hepsini koş") : null,
    gecen ? el("button", { onclick: raporAc }, "Rapor") : null,
    el("button", { disabled: calisiyor, onclick: yap(() => islem("kesfet")) }, plan.sayfalar.length ? "Sayfaları yenile" : "Sayfaları bul"),
    el("button", { disabled: calisiyor, onclick: dene(async () => { await yukle(true); formda = true; sonCizim = {}; cerceve() }) }, "Ayarlar"),
  ])
  bolum("otoAkis", [ayar.mod, ayar.lokal.adres, ayar.ortam, calisiyor, ayar.ui], () => akisSecimi(ayar.mod, calisiyor, yapMod))
  bolum("otoDurum", [s, secili.length, secili.filter((x) => x.tamam).length], () => durumSeridi(secili, s))
  bolum("otoGece", [ayar.zaman, v.sonraki, plan.gece, s.gece], () => geceSeridi(ayar.zaman, plan.gece, s))
  bolum("otoBekleyen", [plan, calisiyor, ayar.mod, ayar.derinlik, s.ekle], () => bekleyenler(plan, calisiyor, ayar.mod, s.ekle))
  bolum("otoTablo", [plan.sayfalar, s.sayfa, s.oku, suzgec, ayar.mod], () => tablo(plan.sayfalar, s))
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
    s.bekleme
      ? el("div", { class: "serit" }, el("span", {}, `${s.bekleme.neden} Saat ${saat(s.bekleme.bitis)} olunca yeniden denenecek.`), el("button", { onclick: yap(() => islem("simdi-dene")) }, "Şimdi dene"))
      : s.calisiyor
      ? el("div", { class: "serit" }, el("span", { class: "calisanIs" }, s.izin ? "Ajan izin bekliyor" : s.adim || "Hazırlanıyor"), s.oturum ? el("button", { onclick: () => islev.oturumAc(s.oturum) }, "Ajanı izle") : null)
      : s.not ? el("div", { class: s.hata ? "hata-kutu" : "serit", style: "white-space:pre-wrap" }, s.not) : null,
    s.komut && !s.calisiyor ? el("div", { class: "kart" }, el("h3", {}, "Projenin kendi test komutu"),
      el("table", { class: "kayit duz" }, el("tbody", {}, s.komut.satirlar.map(([ad, deger]) => el("tr", {}, el("th", { scope: "row" }, ad), el("td", {}, deger))))),
      el("p", {}, "Testler bununla, bilgisayarınızda ve sizin yetkinizle koşulur. Onayınız yalnızca bu hali için geçerlidir; dosya değişirse yeniden sorulur."),
      el("div", { class: "dugmeler" }, el("button", { class: "ana", onclick: yap(() => islem("komut-onay", { iz: s.komut.iz })) }, "Komutu onayla"))) : null,
  ]
}

const saat = (zaman) => new Date(zaman).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })
const GUNLER = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"]
const gunSaat = (zaman) => `${new Date(zaman).toLocaleDateString("tr-TR", { weekday: "long" })} ${saat(zaman)}`
/** Kendiliğinden başlama saati ve son gecenin özeti. */
function geceSeridi(z, son, s) {
  const ayarla = el("button", { onclick: () => geceAyari(z) }, z.acik ? "Değiştir" : "Saat ver")
  const ozet = son?.bitir ? ` Son çalışma ${gunSaat(son.basla)} ile ${saat(son.bitir)} arası: ${son.gecen.length} sayfa geçti${son.takilan.length ? `, ${son.takilan.length} sayfa takıldı` : ""}.` : ""
  return el("div", { class: "serit" }, el("span", {}, s.gece
    ? `Gece çalışması sürüyor; saat ${saat(s.gece.bitir)} olunca yeni sayfaya başlanmaz.`
    : `${z.acik ? `Kendiliğinden başlayacak: ${v.sonraki ? gunSaat(v.sonraki) : z.basla}, bitiş ${z.bitir}.` : "Kendiliğinden başlama kapalı. Mesai dışında çalışması için saat verebilirsiniz."}${ozet}`), ayarla)
}
function geceAyari(z) {
  const kutu = $("#klasor")
  const acik = el("input", { type: "checkbox", checked: z.acik })
  const basla = el("input", { type: "time", required: true, value: z.basla })
  const bitir = el("input", { type: "time", required: true, value: z.bitir })
  const gunler = GUNLER.map((ad, i) => el("input", { type: "checkbox", value: String(i + 1), checked: z.gunler.includes(i + 1) }))
  doldur(kutu, el("h2", {}, "Kendiliğinden başlasın"),
    el("form", { class: "otoForm", onsubmit: dene(async (e) => {
      e.preventDefault()
      await islem("zaman", { zaman: { acik: acik.checked, basla: basla.value, bitir: bitir.value, gunler: gunler.filter((x) => x.checked).map((x) => Number(x.value)) } })
      kutu.close()
      await yukle()
      guncelle()
    }) },
      el("label", { class: "secim" }, acik, el("span", {}, "Seçtiğim günlerde kendiliğinden başlasın")),
      el("div", { class: "alanlar tek iki" }, el("label", {}, "Başlama", basla), el("label", {}, "Bitiş", bitir, el("small", {}, "Bu saatte yeni sayfaya başlanmaz; süren sayfa bitirilir."))),
      el("fieldset", { class: "gunler" }, el("legend", {}, "Başladığı günler"), GUNLER.map((ad, i) => el("label", {}, gunler[i], ad))),
      el("p", { class: "aciklama" }, "Bilgisayar açık ve uyanık, Kurum Ajan da açık kalmalı; ekranı kilitleyebilirsiniz. Test ortamı ya da model yanıt vermezse program bekleyip yeniden dener. İş bitince bütün testler bir kez birlikte koşulur."),
      el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }), el("button", { type: "button", onclick: () => kutu.close() }, "Vazgeç"), el("button", { class: "ana", type: "submit" }, "Kaydet"))))
  kutu.showModal()
}

const raporAc = dene(async () => {
  const c = await islem("rapor")
  const kutu = $("#klasor")
  // Rapor kendi başına bir sayfadır; içindeki metin arayüzde betik çalıştıramasın diye kapalı çerçevede açılır.
  const cerceve = el("iframe", { class: "rapor", title: "Durum raporu", srcdoc: c.html })
  cerceve.setAttribute("sandbox", "allow-same-origin allow-modals")
  kutu.classList.add("genisPencere")
  kutu.addEventListener("close", () => kutu.classList.remove("genisPencere"), { once: true })
  doldur(kutu, el("h2", {}, "Durum raporu"), cerceve, el("small", {}, `Kaydedildi: ${c.dosya}`),
    el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }),
      el("button", { onclick: dene(async () => { await navigator.clipboard.writeText(c.metin); bildir("Özet kopyalandı.") }) }, "Özeti kopyala"),
      d.durum.eklenti ? null : el("button", { onclick: () => cerceve.contentWindow.print() }, "Yazdır ya da PDF"),
      el("button", { class: "ana", onclick: () => kutu.close() }, "Kapat")))
  kutu.showModal()
})

/** Koddan çıkarılan kuralların onayı: işaretli olanlar için test yazılır, ötekiler bir daha önerilmez. */
const kurallarAc = dene(async (ad) => {
  const c = await islem("kural-goster", { ad })
  const kutu = $("#klasor")
  const satirlar = []
  const govde = el("div", { class: "kurallar" })
  const satir = (k) => {
    const not = c.notlar[k.no]
    const alan = (etiket, deger, ek = {}) => el("label", {}, etiket, el("textarea", { rows: 2, value: deger, ...ek }))
    const sec = el("input", { type: "checkbox", checked: k.durum !== "red", "aria-label": `${k.no || "Yeni kural"} için test yazılsın` })
    const kural = alan("Kural", k.kural, { required: true })
    const kosul = alan("Koşul", k.kosul)
    const sonuc = alan("Beklenen sonuç", k.sonuc)
    const kutucuk = el("section", { class: "kuralKarti" },
      el("header", {}, el("label", { class: "secim" }, sec, el("strong", {}, k.no || "Yeni kural")),
        k.durum === "red" ? el("span", { class: "etiket" }, "reddedildi") : k.durum === "taslak" && k.no ? el("span", { class: "etiket" }, k.guven === "düşük" ? "taslak, düşük güven" : "taslak") : c.testli.includes(k.no) ? el("span", { class: "tamam" }, "Testi geçiyor") : null,
        k.kaynak ? el("small", {}, `${k.katman} ${k.kaynak}`) : null),
      kural, el("div", { class: "ikili" }, kosul, sonuc),
      c.kod[k.kaynak] ? el("details", {}, el("summary", {}, "Dayandığı kod"), el("pre", {}, c.kod[k.kaynak])) : null,
      not ? el("div", { class: not.tur === "product-bug" ? "hata-kutu" : "serit" }, el("span", {}, `${not.tur === "product-bug" ? "Uygulama bu kurala uymuyor" : "Test edilemedi"}: ${not.neden}`),
        el("button", { type: "button", onclick: dene(async () => { await islem("kural-not-sil", { ad, no: k.no }); kutu.close(); await kurallarAc(ad) }) }, "Yeniden dene")) : null)
    const deger = (label) => label.querySelector("textarea").value.trim()
    satirlar.push(() => ({ no: k.no, kural: deger(kural), kosul: deger(kosul), sonuc: deger(sonuc), durum: sec.checked ? "onayli" : "red" }))
    govde.append(kutucuk)
  }
  c.kurallar.forEach(satir)
  const taslak = c.kurallar.filter((k) => k.durum === "taslak").length
  kutu.classList.add("genisPencere")
  kutu.addEventListener("close", () => kutu.classList.remove("genisPencere"), { once: true })
  doldur(kutu, el("h2", {}, `${ad}: iş kuralları`),
    el("p", { class: "aciklama" }, taslak ? "Model bu kuralları koddan çıkardı. Kod ne yapıyorsa onu söyler, ne yapması gerektiğini siz bilirsiniz: yanlış olanın işaretini kaldırın, eksiğini düzeltin. İşaretli olanlar için test yazılır." : "İşaretli kurallar için test yazılır. Metnini değiştirdiğiniz kuralın testi yeniden yazılır."),
    c.okuma?.hata ? el("div", { class: "hata-kutu" }, c.okuma.hata) : null,
    c.okuma && !c.okuma.hata && !c.okuma.sunucu ? el("p", { class: "aciklama" }, "Yalnızca ekranın kodu okundu. Sunucudaki kurallar için Ayarlar'dan sunucu kodunu gösterin.") : null,
    el("form", { onsubmit: dene(async (e) => {
      e.preventDefault()
      await islem("kural-karar", { ad, kurallar: satirlar.map((f) => f()) })
      kutu.close()
      bildir("Kurallar kaydedildi.")
      await yukle()
      guncelle()
    }) }, govde, c.kurallar.length ? null : el("p", {}, "Henüz kural yok."),
      el("small", {}, c.dosya),
      el("div", { class: "dugmeler" },
        el("button", { type: "button", onclick: () => { satir({ no: "", kural: "", kosul: "", sonuc: "", durum: "onayli" }); govde.lastChild.scrollIntoView({ block: "nearest" }); govde.lastChild.querySelector("textarea").focus() } }, "Kural ekle"),
        el("button", { type: "button", onclick: dene(async () => { const y = await islem("kural-oku", { ad }); kutu.close(); bildir(y.sirada ? "Sıraya alındı; şu anki iş bitince okunacak." : "Kod okunuyor."); await yukle(); guncelle(); izle() }) }, c.okuma ? "Koddan yeniden oku" : "Koddan oku"),
        el("span", { class: "bosluk" }), el("button", { type: "button", onclick: () => kutu.close() }, "Vazgeç"), el("button", { class: "ana", type: "submit" }, "Onayla"))))
  kutu.showModal()
})

/** Sayfanın testi koşarken yaptığı servis çağrıları. */
const servislerAc = dene(async (ad) => {
  const { uclar } = await islem("servisler", { ad })
  const kutu = $("#klasor")
  kutu.classList.add("genisPencere")
  kutu.addEventListener("close", () => kutu.classList.remove("genisPencere"), { once: true })
  doldur(kutu, el("h2", {}, `${ad}: servis çağrıları`),
    el("p", { class: "aciklama" }, "Testin son koşusunda sayfanın çağırdığı servisler. Yanıtlar bu bilgisayarda durur; test projesine ve Git'e girmez."),
    el("div", { class: "kaydir" }, uclar.map((u) => el("details", { class: "arac" },
      el("summary", {}, el("b", {}, u.yontem), el("span", {}, u.adres), el("i", { class: u.durumlar.some((x) => x >= 400 || x === 0) ? "yok" : "" }, `${u.durumlar.join(", ")} · ${u.sayi} kez · ${u.ms} ms`)),
      u.alanlar.length ? el("table", { class: "kayit duz" }, el("tbody", {}, u.alanlar.map((a) => el("tr", {}, el("td", {}, el("code", {}, a.ad)), el("td", {}, a.tur), el("td", {}, a.ornek))))) : null,
      u.yanit ? el("details", {}, el("summary", {}, "Son yanıt"), el("pre", {}, u.yanit)) : null)),
      uclar.length ? null : el("p", {}, "Kayıtlı çağrı yok.")),
    el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }), el("button", { onclick: () => kutu.close() }, "Kapat")))
  kutu.showModal()
})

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
  if (v.ayar.derinlik === "kural") {
    const taslak = plan.sayfalar.filter((x) => x.secili && x.kural.taslak)
    if (taslak.length) kartlar.push(el("div", { class: "kart" }, el("h3", {}, "İş kuralı onayı"),
      el("p", {}, `${sayi(taslak.length, "sayfada")} ${sayi(taslak.reduce((n, x) => n + x.kural.taslak, 0), "kural koddan çıkarıldı")}. Onayladıklarınız için test yazılır.`),
      el("ul", { class: "otoModul" }, taslak.map((x) => el("li", {}, el("span", {}, el("strong", {}, x.ad), ` ${x.kural.taslak} kural`), el("button", { class: "ana", onclick: () => kurallarAc(x.ad) }, "İncele"))))))
    const uymayan = plan.sayfalar.flatMap((x) => Object.entries(x.secili ? x.kuralNot ?? {} : {}).filter(([, n]) => n.tur === "product-bug").map(([no, n]) => ({ x, no, n })))
    if (uymayan.length) kartlar.push(el("div", { class: "kart" }, el("h3", {}, "Uygulama iş kuralına uymuyor olabilir"),
      el("ul", { class: "otoModul" }, uymayan.map(({ x, no, n }) => el("li", {}, el("span", {}, el("strong", {}, `${x.ad} ${no}`), ` ${n.neden}`), el("button", { onclick: () => kurallarAc(x.ad) }, "Kuralı aç"))))))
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
  doldur(kutu, el("h2", {}, `${ad}: eklenecek test-id'ler`),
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
  if (s.oku.includes(x.ad)) return ["", "Kuralları okunacak"]
  if (x.kural.okunamadi) return ["yok", "Kuralları okunamadı"]
  if (x.kismi && v.ayar.derinlik === "kural" && x.kural.taslak) return ["", "Kural onayı bekliyor"]
  if (x.kismi) return ["", x.test[v.ayar.mod].seviye === "acilis" ? "Açılış testi geçti" : "Ana akış geçti"]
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
        el("td", { title: x.dosya }, el("strong", {}, x.ad), el("small", {}, x.rota || "Adres bilinmiyor",
          el("button", { class: "bag", "aria-label": `${x.ad} sayfasının adresini düzelt`, onclick: () => adresDuzelt(x) }, "Düzelt"),
          x.elle ? el("button", { class: "bag", "aria-label": `${x.ad} sayfasını listeden kaldır`, onclick: yap(() => islem("sayfa-sil", { ad: x.ad })) }, "Kaldır") : null)),
        el("td", {}, x.modul), el("td", {}, [x.tur, x.zorluk].filter(Boolean).join(", ")),
        el("td", {}, `${x.id.var} / ${x.id.toplam}`),
        el("td", { class: sinif }, yazi,
          x.kural.onayli + x.kural.taslak + x.kural.red || v.ayar.derinlik === "kural" ? el("button", { class: "bag", onclick: () => kurallarAc(x.ad) }, x.kural.onayli ? `Kurallar ${x.kural.testli}/${x.kural.onayli}` : "Kurallar") : null,
          x.servis ? el("button", { class: "bag", onclick: () => servislerAc(x.ad) }, "Servisler") : null,
          x.oturum ? el("button", { class: "bag", onclick: () => islev.oturumAc(x.oturum) }, "Sohbet") : null,
          x.secili && !x.tamam && !x.engel && x !== sayfalar[0] ? el("button", { class: "bag", title: "Bu sayfa önce yapılsın", "aria-label": `${x.ad} sayfasını öne al`, onclick: yap(() => islem("one-al", { ad: x.ad })) }, "Öne al") : null))
    })))
}

const adresDuzelt = dene(async (x) => {
  const rota = (await metinSor(`${x.ad} sayfasının adresi${x.yazilan ? " (testi yeni adresle yeniden yazılır)" : ""}`, x.rota || "/"))?.trim()
  if (!rota || rota === x.rota) return
  await yap(() => islem("adres", { ad: x.ad, rota }))()
})

/** Koddan bulunamayan sayfa: dosyası ve adresi elle verilir. */
function sayfaEkle() {
  const kutu = $("#klasor")
  const dosya = el("input", { required: true, placeholder: "src/pages/LimitPage.tsx" })
  const rota = el("input", { required: true, placeholder: "/limitler" })
  doldur(kutu, el("h2", {}, "Sayfa ekle"),
    el("form", { class: "otoForm", autocomplete: "off", onsubmit: dene(async (e) => {
      e.preventDefault()
      await islem("sayfa-ekle", { dosya: dosya.value, rota: rota.value })
      kutu.close()
      await yukle()
      guncelle()
    }) },
      el("div", { class: "alanlar tek" },
        el("label", {}, "Sayfanın dosyası", dosya, el("small", {}, "UI projesinin kök klasörüne göre.")),
        el("label", {}, "Adresi", rota, el("small", {}, "Tarayıcıda uygulama adresinden sonra gelen bölüm."))),
      el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }), el("button", { type: "button", onclick: () => kutu.close() }, "Vazgeç"), el("button", { class: "ana", type: "submit" }, "Ekle"))))
  kutu.showModal()
}

// ---- ayar formu ----
function form() {
  const a = structuredClone(v.ayar)
  const alan = (etiket, deger, yaz, not, ek = {}) => el("label", {}, etiket, el("input", { value: deger ?? "", oninput: (e) => yaz(e.target.value.trim()), ...ek }), not ? el("small", {}, not) : null)
  const secim = (etiket, deger, yaz, secenekler, not) => el("label", {}, etiket,
    el("select", { onchange: (e) => yaz(e.target.value) }, secenekler.map(([id, ad]) => el("option", { value: id, selected: id === deger }, ad))), not ? el("small", {}, not) : null)
  let parola = ""
  const parolaGirdisi = el("input", { type: "password", autocomplete: "new-password", oninput: (e) => (parola = e.target.value) })
  // Parola kullanıcıya aittir: ad değişince eskisi silinir.
  const parolaNotu = () => (parolaGirdisi.placeholder = !v.parola ? "" : a.kullanici.toLowerCase() === v.ayar.kullanici.toLowerCase() ? "Kayıtlı; değiştirmek için yazın" : "Kullanıcı değişti; onun parolasını yazın")
  parolaNotu()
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
    v.kayitli ? null : el("div", { class: "serit" }, el("span", {}, "Test kiti programın içindedir, ayrıca bir şey kurulmaz. Bu formu doldurabilir ya da kurulumu ajana yaptırabilirsiniz."), el("button", { type: "button", onclick: () => islev.sohbettenKur() }, "Sohbetten kur")),
    el("h2", {}, "Nerede çalışalım?"), akis, modAlanlari,
    el("h2", {}, "Test kullanıcısı"), el("p", { class: "aciklama" }, "Uygulama giriş istiyorsa doldurun. Parola şifreli saklanır; modele, koda ve loga yazılmaz."),
    el("div", { class: "alanlar tek iki" },
      alan("Kullanıcı adı", a.kullanici, (x) => { a.kullanici = x; parolaNotu() }),
      el("label", {}, "Parola", parolaGirdisi)),
    el("h2", {}, "Kapsam"),
    el("div", { class: "alanlar tek" }, secim("Ne kadar derin?", a.derinlik, (x) => (a.derinlik = x), [["ana", "Açılış testi, sonra ana akış ve alan doğrulamaları"], ["kural", "Bunlara ek olarak onayladığım iş kuralları"], ["acilis", "Yalnızca açılış testi"]], "Önce bütün sayfaların açılış testi yazılır, ana akışlar ondan sonra başlar. İş kurallarını model koddan çıkarır, siz onaylamadan test yazılmaz.")),
    v.veritabanlari.length
      ? el("fieldset", { class: "gunler" }, el("legend", {}, "Okunabilecek test veritabanları"), v.veritabanlari.map((k) => el("label", {}, el("input", { type: "checkbox", checked: a.kaynaklar.includes(k.ad), onchange: (e) => (a.kaynaklar = e.target.checked ? [...a.kaynaklar, k.ad] : a.kaynaklar.filter((x) => x !== k.ad)) }), `${k.ad} (${k.sema})`)),
          el("small", {}, "Ajan tabloları okur, testler kaydın yazıldığını SELECT ile doğrular. Hiçbir şey değiştirilmez."))
      : el("p", { class: "aciklama" }, "Testlerin kaydı veritabanında da doğrulaması için önce Ayarlar, Veritabanı sayfasından test veritabanını ekleyin."),
    el("details", {}, el("summary", {}, "Gelişmiş"), el("div", { class: "alanlar tek" },
      alan("Test projesinin klasörü", a.test, (x) => (a.test = x), "Boşsa kurulur; var olan Selenide + Cucumber projesi de olur.", { required: true }),
      alan("Java paketi", a.paket, (x) => (a.paket = x), "Yalnızca yeni kurulan projede kullanılır."),
      secim("Tarayıcı", a.tarayici, (x) => (a.tarayici = x), [["edge", "Edge"], ["chrome", "Chrome"]], "Yalnızca yeni kurulan projede kullanılır."),
      alan("Tarayıcı sürücüsü", a.surucu, (x) => (a.surucu = x), v.surucuBilgi ? `Tarayıcınızla aynı ana sürümde olmalı. ${v.surucuBilgi[a.tarayici]}.` : "Tarayıcınızla aynı ana sürümde olmalı.", { placeholder: "C:\\araclar\\msedgedriver.exe" }),
      alan("Java 17+ klasörü", a.java, (x) => (a.java = x), v.bulunan.java ? `Boş bırakılırsa: ${v.bulunan.java}` : "Bu bilgisayarda bulunamadı; yolunu yazın."),
      alan("Maven (mvn.cmd)", a.maven, (x) => (a.maven = x), v.bulunan.maven ? `Boş bırakılırsa: ${v.bulunan.maven}` : "Bu bilgisayarda bulunamadı; projede mvnw.cmd yoksa yolunu yazın."),
      alan("Sunucu kodu: BFF (isteğe bağlı)", a.sunucu.bff, (x) => (a.sunucu.bff = x), "İş kuralları buradan da okunur. Klasör ya da Bitbucket adresi; dal için sonuna #develop ekleyin.", { placeholder: "C:\\projeler\\limit-bff" }),
      alan("Sunucu kodu: BE (isteğe bağlı)", a.sunucu.be, (x) => (a.sunucu.be = x), "", { placeholder: "https://bitbucket.kurum/scm/proje/limit-servis.git#develop" }),
      alan("Maven settings.xml", a.mavenAyar, (x) => (a.mavenAyar = x), "Boş bırakılırsa kullanıcı klasörünüzdeki .m2\\settings.xml kullanılır."))),
    el("div", { class: "dugmeler" }, el("button", { class: "ana", type: "submit" }, v.kayitli ? "Kaydet" : "Kaydet ve sayfaları bul"),
      v.kayitli ? el("button", { type: "button", onclick: () => otomasyonAc() }, "Vazgeç") : null))
  return f
}
