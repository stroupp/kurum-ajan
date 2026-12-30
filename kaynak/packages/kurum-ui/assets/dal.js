// Git panelinin dal bölümü: bulunulan dal, çekme ve gönderme, yarıda duran birleştirme, kenardaki değişiklikler, dal penceresi ve geçmiş.
import { $, api, bildir, d, dene, el, onay, secimSor } from "./ortak.js"
import { acCommitFarki, hepsiniKaydet, kaybolanlariKapat, kirliler, yenileTaze } from "./ide.js"
import { sohbeteEkle } from "./girdi.js"

const adresi = (yol, nesne = {}) => `/api/kurum/${yol}?${new URLSearchParams({ klasor: d.klasor, ...nesne })}`
/** Süren işlemin projesi: işlem sürerken başka proje açılırsa sonraki adımları yine kendi deposunda yapılır. */
let isKlasoru = null
const dalIs = (is, ek = {}) => api("POST", "/api/kurum/dal", { klasor: isKlasoru ?? d.klasor, is, ...ek })
const say = (dosyalar, sinir = 5) => dosyalar.slice(0, sinir).join(", ") + (dosyalar.length > sinir ? ` ve ${dosyalar.length - sinir} dosya daha` : "")
const BIRIM = [["year", 31536e6], ["month", 2592e6], ["week", 6048e5], ["day", 864e5], ["hour", 36e5], ["minute", 6e4]]
const zamanYaz = new Intl.RelativeTimeFormat("tr", { numeric: "auto" })
const once = (zaman) => {
  const fark = Date.now() - new Date(zaman).getTime()
  const [birim, sure] = BIRIM.find(([, ms]) => fark >= ms) ?? []
  return birim ? zamanYaz.format(-Math.floor(fark / sure), birim) : "az önce"
}

let git = { depo: false, dosyalar: [] }
/** Süren işlemin adı; doluyken düğmeler kapalıdır. */
let suren = ""
/** Son işlemin sonucu; yalnızca ait olduğu projede gösterilir. */
let bilgi = null
const bildirimi = (tur, metin, ek = {}) => (bilgi = { tur, metin, klasor: isKlasoru ?? d.klasor, yeni: true, ...ek })

/** İşlemi çalıştırır, sonucunu panelde gösterir. `yaz` süren işlemin adını değiştirir. */
const yap = (ad, is) => async () => {
  if (suren) return
  const yaz = (metin) => {
    suren = metin
    ciz()
  }
  bilgi = null
  isKlasoru = d.klasor
  yaz(ad)
  try {
    await is(yaz)
  } catch (hata) {
    bildirimi("hata", hata.message)
  }
  suren = ""
  isKlasoru = null
  await yenileTaze()
  if (bilgi) bilgi.yeni = false
  kaybolanlariKapat()
  ciz()
}

/** Sorulan iş açık olandan başka bir projeye aitse adı da yazılır: işlem sürerken proje değiştirilmiş olabilir. */
const projeAdi = () => (isKlasoru && isKlasoru !== d.klasor ? [`Proje: ${isKlasoru.split(/[\\/]/).filter(Boolean).at(-1)}`] : [])
const sorOnay = (metin, tamam) => onay([...projeAdi(), ...[metin].flat()], tamam)
const sorSecim = (metin, secenekler) => secimSor([...projeAdi(), ...metin], secenekler)

/** Dosyaları değiştiren işlemden önce düzenleyicideki kaydedilmemişler diske yazılır; istemezse işlem başlamaz. */
async function kayitli() {
  const n = kirliler().length
  // Düzenleyicide artık başka bir proje açıksa oradakiler bu işlemi etkilemez.
  if (!n || isKlasoru !== d.klasor) return true
  if (!(await sorOnay(`Kaydedilmemiş ${n} dosya var. Kaydedilip devam edilsin mi?`, "Kaydet ve devam et"))) return false
  if (!(await hepsiniKaydet())) throw new Error("Dosyalar kaydedilemedi; işlem yapılmadı.")
  return true
}

async function gecis(is, ek) {
  if (!(await kayitli())) return
  let r = await dalIs(is, ek)
  if (r.sahipsiz) {
    if (!(await sorOnay([`Bir dalda değilsiniz ve yalnızca burada duran ${r.sahipsiz.sayi} commit var. Geçerseniz hiçbir listede görünmezler.`, "Korumak için vazgeçip dal penceresinden yeni dal açın."], "Yine de geç"))) return
    ek = { ...ek, sahipsiz: r.sahipsiz.no }
    r = await dalIs(is, ek)
  }
  if (r.sor) {
    const secim = await sorSecim(
      [`Commit edilmemiş ${r.sor.sayi} değişikliğiniz var: ${say(r.sor.dosyalar, 3)}${r.sor.sayi > r.sor.dosyalar.length && r.sor.dosyalar.length <= 3 ? " …" : ""}`, "Yanınızda götürebilir ya da bu dalda bırakabilirsiniz. Bıraktıklarınızı bu dala dönünce geri getirirsiniz."],
      [["birak", "Bu dalda bırak"], ["gotur", "Yanımda götür"]],
    )
    if (!secim) return
    r = await dalIs(is, { ...ek, degisiklik: secim })
  }
  if (r.engel) {
    if (!(await sorOnay(`Şu dosyalar iki dalda farklı, değişiklikleriniz yanınızda götürülemez: ${say(r.engel)}. Bu dalda bırakılıp geçilsin mi? Bu dala dönünce geri getirebilirsiniz.`, "Bırak ve geç"))) return
    r = await dalIs(is, { ...ek, degisiklik: "birak" })
  }
  bildirimi("iyi", `${r.dal} dalındasınız.${r.kenara ? " Değişiklikleriniz önceki dalda bırakıldı." : ""}${ek.sahipsiz ? ` Dalsız commit'lerin sonuncusu: ${ek.sahipsiz.slice(0, 8)}.` : ""}`)
}

/** Birleştirme ve çekmenin ortak sonucu. */
function gelenler(r, bos) {
  // Çakışmayı panelin "Birleştirme yarıda" bölümü anlatır.
  if (r.catisma) return
  bildirimi(r.kenarda ? "hata" : "iyi", (r.gelen ? `${r.gelen} commit alındı.` : bos) + geriKonamayan(r))
}
/** Commit edilmemiş değişiklikler birleştirmeden sonra yerine konurken çakıştıysa. */
const geriKonamayan = (r) => (r.kenarda ? ` Commit edilmemiş değişiklikleriniz yeni halle çakıştı: ${say(r.kenarda)}. <<<<<<< işaretli yerleri düzeltin; birleştirmeden önceki kopyası kenarda duruyor.` : "")

const cek = yap("Çekiliyor…", async () => {
  if (await kayitli()) gelenler(await dalIs("cek"), "Uzak depoda yeni commit yok.")
})

const gonder = yap("Gönderilecekler hazırlanıyor…", async (yaz) => {
  const { onizleme: o } = await dalIs("gonder")
  if (!o.sayi && !o.yeni) return bildirimi("iyi", "Gönderilecek yeni commit yok.")
  const tamam = await sorOnay([
    el("p", {}, `${o.yer} deposundaki `, el("b", {}, o.dal), ` dalına ${o.sayi} commit gönderilecek.${o.yeni ? " Dal orada yeni açılacak." : ""}`),
    o.commitler.length ? el("ul", { class: "gidecek" }, o.commitler.map(([no, mesaj]) => el("li", {}, el("code", {}, no), " ", mesaj)), o.sayi > o.commitler.length ? el("li", {}, `ve ${o.sayi - o.commitler.length} commit daha`) : null) : null,
    o.degisen ? el("p", { class: "soluk" }, `Commit edilmemiş ${o.degisen} değişiklik gönderilmez.`) : null,
  ].filter(Boolean), "Gönder")
  if (!tamam) return
  yaz("Gönderiliyor…")
  const r = await dalIs("gonder", { no: o.no })
  bildirimi("iyi", `${r.gonderildi} gönderildi${r.sayi ? ` (${r.sayi} commit)` : ""}.`, { baglanti: r.pr })
})

const birlestir = (dal) => yap("Birleştiriliyor…", async () => {
  let kaynak = { ad: dal.ad, uzak: dal.uzakta }
  if (dal.geride && dal.uzak) {
    // Bilgisayardaki dal eskiyse yanlışlıkla eski hali birleştirilmesin.
    const secim = await sorSecim([`Bu bilgisayardaki ${dal.ad} ${dal.geride} commit geride; güncel hali uzak depodaki ${dal.uzak}.`, `${git.dal} dalına hangisi alınsın?`], [["yerel", "Buradaki hali"], ["uzak", "Uzaktaki hali"]])
    if (!secim) return
    if (secim === "uzak") kaynak = { ad: dal.uzak, uzak: true }
  } else if (!(await sorOnay(`${dal.ad} dalındaki değişiklikler, bulunduğunuz ${git.dal} dalına alınsın mı?`, "Birleştir"))) return
  if (await kayitli()) gelenler(await dalIs("birlestir", kaynak), `Alınacak yeni commit yok; ${git.dal} bu dalı zaten içeriyor.`)
})()

const sil = (dal) => yap("Siliniyor…", async () => {
  const { onizleme: o } = await dalIs("sil", { ad: dal.ad })
  const uyari = [o.birlesmemis && `Bu dalda başka hiçbir dalda olmayan ${o.birlesmemis} commit var.`, o.kenarda && "Bu dalda bıraktığınız değişiklikler silinmez, panelde görünmeye devam eder."].filter(Boolean)
  if (!(await sorOnay([`${dal.ad} dalı bu bilgisayardan silinsin mi? Uzak depodaki karşılığına dokunulmaz.`, ...uyari], o.birlesmemis ? "Yine de sil" : "Dalı sil"))) return
  const r = await dalIs("sil", { ad: dal.ad, no: o.no })
  bildirimi("iyi", `${r.silindi} silindi (son commit ${r.no.slice(0, 8)}).`, { dugme: ["Geri getir", yap("Geri getiriliyor…", async () => {
    await dalIs("ac", { ad: r.silindi, nereden: r.no, gec: false })
    bildirimi("iyi", `${r.silindi} geri geldi.`)
  })] })
})()

const bitir = yap("Bitiriliyor…", async () => {
  if (!(await kayitli())) return
  let r = await dalIs("bitir")
  if (r.sor) {
    const liste = r.sor.dosyalar.map((x) => `${x.dosya} (${x.var ? "klasördeki hali alınır" : "silinir"})`)
    if (!(await sorOnay(`Şu dosyalarda çakışma işareti olmaz, çözdüğünüzü Git bilemez: ${say(liste)}. Böyle bitirilsin mi?`, "Böyle bitir"))) return
    r = await dalIs("bitir", { onay: true })
  }
  if (r.catisma) return bildirimi("hata", `Sıradaki commit'te ${r.catisma.length} dosyada çakışma var.`)
  bildirimi(r.kenarda ? "hata" : "iyi", `Tamamlandı.${geriKonamayan(r)}`)
})

const vazgec = yap("Vazgeçiliyor…", async () => {
  if (!(await sorOnay([`${TUR[git.suren.tur]} yarıda bırakılsın mı? Dal, başlamadan önceki haline döner.`, "Bu sırada elle değiştirdiğiniz dosyaların kopyası veri\\cop klasörüne alınır."], "Yarıda bırak"))) return
  // Düzenleyicide kaydedilmemiş bir çözüm varsa silinmez; dosyanın üstünde hangisinin kalacağı sorulur.
  const r = await dalIs("vazgec")
  bildirimi("iyi", `Vazgeçildi.${r.yedek ? ` Elle değiştirdiğiniz ${r.yedek.sayi} dosyanın kopyası: ${r.yedek.klasor}` : ""}`)
})

const geriGetir = (kayit) => yap("Geri getiriliyor…", async () => {
  if (!(await kayitli())) return
  const r = await dalIs("geriyukle", { no: kayit.no })
  if (r.catisma) return bildirimi("hata", `${r.catisma.length} dosyada çakışma var. Kenardaki kopya duruyor; çakışmaları çözünce silebilirsiniz.`)
  bildirimi("iyi", "Değişiklikleriniz geri geldi.")
})
const kenarSil = (kayit) => yap("Siliniyor…", async () => {
  if (await sorOnay("Kenardaki bu değişiklikler kalıcı olarak silinsin mi?", "Kalıcı olarak sil")) await dalIs("kenarSil", { no: kayit.no })
})

/** Çakışan dosyaları sohbete ekler; mesajı kullanıcı gönderir. */
function ajanaCozdur() {
  const alan = $("#girdi")
  if (!alan) return bildir("Önce bir sohbet açın.")
  // Kutuda yazılmış bir mesaj varsa altına eklenir.
  alan.value = `${alan.value.trim() ? `${alan.value.trimEnd()}\n\n` : ""}Bu dosyalardaki birleştirme çakışmalarını çöz. İki taraftaki değişikliği de koru, <<<<<<< işaretlerini kaldır, emin olmadığın yeri bana sor. Commit atma. `
  for (const yol of git.suren.catisan.slice(0, 20)) sohbeteEkle(yol)
  if (!git.suren.disarida.length) return
  alan.value += `Proje klasörünün dışındakiler: ${git.suren.disarida.slice(0, 20).join(", ")}`
  alan.dispatchEvent(new Event("input"))
}

const TUR = { merge: "Birleştirme", rebase: "Rebase", am: "Yama uygulama (git am)", "cherry-pick": "Cherry-pick", revert: "Revert" }
const dugme = (ad, is, ek = {}) => el("button", { onclick: is, disabled: Boolean(suren), ...ek }, ad)
const IKON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="7" cy="5" r="2"/><circle cx="7" cy="19" r="2"/><circle cx="17" cy="9" r="2"/><path d="M7 7v10M17 11c0 4-10 2-10 6"/></svg>'

const kenarAdi = (k) => k.mesaj === "autostash" ? "Değişikliklerinizin birleştirmeden önceki kopyası duruyor"
  : k.sahip ? `Silinmiş ${k.sahip} dalında bıraktığınız değişiklikler var`
  : k.sahip === "" ? "Bir dalda değilken bıraktığınız değişiklikler var"
  : "Bu dalda bıraktığınız değişiklikler var"

function uzakBolumu() {
  if (!git.uzakVar || !git.dal || git.suren) return []
  const bagli = git.uzak && !git.kopuk
  const yer = bagli
    ? [git.onde && `${git.onde} commit gönderilmedi`, git.geride && `${git.geride} commit çekilmedi`].filter(Boolean).join(", ") || "Uzak depoyla aynı"
    : git.kopuk ? "Uzak depodaki karşılığı silinmiş" : git.ana ? "Uzak depoda karşılığı yok" : "Henüz gönderilmedi"
  return [
    el("small", { title: bagli ? `${git.uzak} ile karşılaştırma; son çekme ya da yenilemeye göre` : null }, yer),
    el("div", { class: "dalDugme" },
      dugme("Çek", cek, { class: git.geride ? "ana" : "", title: "Uzak depodaki yeni commit'leri bu dala al (git pull)" }),
      git.ana ? null : dugme("Gönder", gonder, { class: !git.geride && (git.onde || !bagli) ? "ana" : "", disabled: Boolean(suren) || Boolean(bagli && !git.onde), title: "Bu daldaki commit'leri uzak depoya gönder (git push)" })),
  ]
}

function ciz() {
  const kutu = $("#dalKutu")
  kutu.hidden = !git.depo
  $("#gecmis").hidden = !git.depo
  if (!git.depo) return
  const gosterilen = bilgi?.klasor === d.klasor ? bilgi : null
  const catisan = git.suren ? git.suren.catisan.length + git.suren.disarida.length : 0
  const anaUyarisi = git.ana && git.uzakVar && !git.suren && (git.dosyalar.length > 0 || git.onde > 0)
  const odak = document.activeElement?.closest?.("#dalKutu") ? document.activeElement.textContent : null
  kutu.replaceChildren(...[
    el("button", { class: "dal", disabled: Boolean(suren), title: git.dal ? `Dal: ${git.dal}` : "Bir dalda değilsiniz", "aria-haspopup": "dialog", onclick: () => dalPenceresi() },
      el("i", { html: IKON }), el("span", {}, git.dal || `${git.ayrik} (dal yok)`), el("i", { "aria-hidden": "true" }, "▾")),
    ...uzakBolumu(),
    suren ? el("p", { class: "calisanIs", role: "status" }, suren) : null,
    gosterilen ? el("div", { class: `dalBilgi ${gosterilen.tur}`, role: gosterilen.tur === "hata" ? "alert" : "status" },
      el("span", {}, gosterilen.metin),
      gosterilen.baglanti ? el("a", { href: gosterilen.baglanti, target: "_blank", rel: "noreferrer" }, "Pull request aç") : null,
      gosterilen.dugme ? dugme(...gosterilen.dugme) : null) : null,
    git.suren ? el("div", { class: "dalKart" }, el("strong", {}, `${TUR[git.suren.tur]} yarıda`),
      el("p", {}, catisan ? `${catisan} dosyada çakışma var. Dosyaları açıp <<<<<<< işaretli yerleri düzeltin ve kaydedin, sonra bitirin.` : git.suren.tur === "am" ? "Bu işlemi terminalde sürdürün ya da vazgeçin." : "Çakışma yok; bitirebilirsiniz."),
      git.suren.disarida.length ? el("p", {}, `Proje klasörünün dışında olanları başka bir düzenleyicide açın: ${say(git.suren.disarida)}`) : null,
      git.suren.saklanan ? el("p", { class: "soluk" }, "Commit edilmemiş değişiklikleriniz saklandı; bitirince ya da vazgeçince geri gelir.") : null,
      el("div", { class: "dalDugme" }, git.suren.tur === "am" ? null : dugme("Bitir", bitir, { class: "ana" }), catisan ? dugme("Ajana çözdür", ajanaCozdur) : null, dugme("Vazgeç", vazgec, { class: "tehlike" }))) : null,
    ...(git.kenar ?? []).map((k) => el("div", { class: "dalKart" }, el("p", {}, `${kenarAdi(k)} (${once(k.zaman)}).`),
      el("div", { class: "dalDugme" }, dugme("Geri getir", () => geriGetir(k)(), { class: "ana", disabled: Boolean(suren || git.suren) }), dugme("Sil", () => kenarSil(k)(), { class: "tehlike" })))),
    anaUyarisi ? el("div", { class: "dalKart" }, el("p", {}, git.dosyalar.length ? "Ana daldasınız; buradan gönderilmez. Commit etmeden önce yeni dal açın." : "Ana daldaki commit'ler buradan gönderilmez. Yeni dal açıp onu gönderin."),
      el("div", { class: "dalDugme" }, dugme("Yeni dal aç", () => dalPenceresi()))) : null,
  ].filter(Boolean))
  // Düğmeler yeniden çizilince klavye odağı kaybolmasın.
  if (odak) [...kutu.querySelectorAll("button")].find((b) => b.textContent === odak)?.focus()
}

/** Panel yenilenince çağrılır (ide.js). */
export function dalCiz(yeni) {
  const baska = git.klasor !== d.klasor || git.dal !== yeni.dal
  // Dalı ajan ya da başka bir program değiştirdiyse önceki işlemin sonucu artık yanıltır.
  if (bilgi && !bilgi.yeni && baska && bilgi.klasor === d.klasor) bilgi = null
  git = { kenar: [], ...yeni, klasor: d.klasor }
  if (baska) Object.assign(gecmis, { commitler: [], dahasi: false, acik: new Map() })
  ciz()
  if ($("#gecmis").open && git.depo && gecmis.iz !== gecmisIzi()) gecmisYukle()
}
/** Geçmiş listesini değiştiren her şey: commit, dal ve uzak depoya göre yer. */
const gecmisIzi = () => [d.klasor, git.dal, git.bas, git.uzak, git.onde, git.geride].join("|")

// ---- dal penceresi ----
const SINIR = 100
/** Aramada büyük küçük harf ve I/İ/ı/i ayrımı yoktur: "limit", "LIMIT-12" dalını bulur. */
const duz = (metin) => metin.toLocaleLowerCase("tr").replaceAll("ı", "i")
const dalPenceresi = dene(async () => {
  const kutu = $("#klasor")
  let liste = await api("GET", adresi("dallar"))
  const kapatIs = (is) => () => {
    kutu.close()
    is()
  }
  const gec = (dal) => kapatIs(yap("Dal değiştiriliyor…", () => gecis("gec", { ad: dal.ad, uzak: dal.uzakta })))
  const satir = (dal) => {
    const yer = dal.uzakta ? "" : [dal.onde && `${dal.onde} gönderilmedi`, dal.geride && `${dal.geride} çekilmedi`, dal.kopuk && "uzaktaki silinmiş"].filter(Boolean).join(", ")
    return el("div", { class: "dalOge" },
      el("button", { class: "ad", title: dal.simdi ? "Bulunduğunuz dal" : `${dal.ad} dalına geç`, disabled: dal.simdi, onclick: gec(dal) },
        el("b", {}, dal.ad), el("small", {}, [dal.simdi && "bulunduğunuz dal", dal.birakilan && "bıraktığınız değişiklik var", yer, once(dal.zaman), dal.mesaj].filter(Boolean).join(" · "))),
      dal.simdi || !git.dal ? null : el("button", { title: `${dal.ad} dalını ${git.dal} dalına al`, onclick: kapatIs(() => birlestir(dal)) }, "Birleştir"),
      dal.simdi || dal.uzakta || dal.ana ? null : el("button", { class: "tehlike", title: `${dal.ad} dalını bu bilgisayardan sil`, onclick: kapatIs(() => sil(dal)) }, "Sil"))
  }
  const grup = (baslik, dallar) => dallar.length ? [el("h3", {}, baslik), ...dallar.slice(0, SINIR).map(satir), dallar.length > SINIR ? el("p", { class: "soluk" }, `${dallar.length - SINIR} dal daha var; adını yazarak bulun.`) : null] : []
  // Boşluk dal adında kullanılamaz.
  const yeniAd = () => girdi.value.trim().replace(/\s+/g, "-")
  const ac = () => {
    const ad = yeniAd()
    const nereden = taban.value
    kapatIs(yap("Dal açılıyor…", () => gecis("ac", { ad, nereden })))()
  }
  const yeniKutu = el("div", { class: "yeniDal" })
  const taban = el("select", { "aria-label": "Yeni dalın başlangıcı" })
  const govde = el("div", { class: "dalListe" })
  const uyanlar = () => {
    const aranan = duz(girdi.value.trim())
    const uyar = (dal) => duz(dal.ad).includes(aranan)
    return [liste.yerel.filter(uyar), liste.uzak.filter(uyar).map((dal) => ({ ...dal, uzakta: true }))]
  }
  const guncelle = () => {
    const [yerel, uzak] = uyanlar()
    const ad = yeniAd()
    const varOlan = liste.yerel.some((dal) => dal.ad.toLowerCase() === ad.toLowerCase())
    yeniKutu.replaceChildren(...(!ad ? [el("p", { class: "soluk" }, "Yeni dal açmak için adını yazın.")]
      : varOlan ? [] : [el("button", { class: "ana", onclick: ac }, `Yeni dal aç: ${ad}`), el("label", {}, "Başlangıç ", taban)]))
    govde.hidden = !yerel.length && !uzak.length && !varOlan
    govde.replaceChildren(...[...grup("Bu bilgisayardaki dallar", yerel), ...grup("Uzak depodaki dallar", uzak), !yerel.length && !uzak.length && varOlan ? el("p", {}, "Bu adda dal yok.") : null].filter(Boolean))
  }
  const girdi = el("input", {
    type: "search", placeholder: "Dal ara ya da yeni dal adı yazın", "aria-label": "Dal ara ya da yeni dal adı yazın", oninput: guncelle,
    onkeydown: (e) => {
      if (e.key === "ArrowDown") return e.preventDefault(), govde.querySelector(".ad:not(:disabled)")?.focus()
      if (e.key !== "Enter" || !girdi.value.trim()) return
      e.preventDefault()
      const [yerel, uzak] = uyanlar()
      const tam = [...yerel, ...uzak].find((dal) => dal.ad === girdi.value.trim())
      if (tam) tam.simdi || gec(tam)()
      else if (!yerel.length && !uzak.length) ac()
    },
  })
  govde.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
    e.preventDefault()
    const hepsi = [...govde.querySelectorAll(".ad:not(:disabled)")]
    const yer = hepsi.indexOf(e.target.closest(".dalOge")?.querySelector(".ad")) + (e.key === "ArrowDown" ? 1 : -1)
    ;(hepsi[yer] ?? (yer < 0 ? girdi : hepsi.at(-1)))?.focus()
  })
  const tabanCiz = () => {
    // Ana dalın uzaktaki hali önerilir; bilgisayardaki eski kalmış olabilir.
    const onerilen = new Set([liste.varsayilan, ...liste.yerel.filter((dal) => dal.ana).map((dal) => (dal.uzak && !dal.kopuk ? dal.uzak : dal.simdi ? null : dal.ad))].filter(Boolean))
    taban.replaceChildren(el("option", { value: "" }, `şu anki yer (${git.dal || git.ayrik})`), ...[...onerilen].map((ad) => el("option", { value: ad }, ad)))
  }
  const yenile = dene(async (e) => {
    e.target.disabled = true
    e.target.textContent = "Yenileniyor…"
    try {
      await dalIs("getir")
      liste = await api("GET", adresi("dallar"))
      tabanCiz()
      guncelle()
    } finally {
      e.target.disabled = false
      e.target.textContent = "Uzak depoyu yenile"
    }
    yenileTaze()
  })
  tabanCiz()
  guncelle()
  kutu.replaceChildren(el("h2", {}, "Dallar"), girdi, yeniKutu, govde,
    el("div", { class: "dugmeler" }, git.uzakVar ? el("button", { title: "Uzak depodaki dalları ve commit'leri öğrenir; dosyalarınıza dokunmaz", onclick: yenile }, "Uzak depoyu yenile") : null, el("span", { class: "bosluk" }), el("button", { onclick: () => kutu.close() }, "Kapat")))
  if (!kutu.open) kutu.showModal()
  girdi.focus()
})

// ---- geçmiş ----
const gecmis = { commitler: [], dahasi: false, acik: new Map() }
const HARF = { yeni: "Y", degisti: "D", silindi: "S", tasindi: "T" }
const HARFAD = { yeni: "Yeni", degisti: "Değişti", silindi: "Silindi", tasindi: "Taşındı" }

async function gecmisYukle(atla = 0) {
  const klasor = d.klasor
  gecmis.iz = gecmisIzi()
  const r = await api("GET", adresi("gecmis", { atla })).catch((hata) => ({ hata: hata.message, commitler: [] }))
  if (klasor !== d.klasor) return
  // Yenilemede açılmış eski sayfalar yerinde kalır; ilk sayfa değişmediyse liste olduğu gibi durur.
  if (atla) gecmis.commitler.push(...r.commitler)
  else if (gecmis.commitler.length > r.commitler.length && gecmis.commitler[0]?.no === r.commitler[0]?.no) gecmis.commitler.splice(0, r.commitler.length, ...r.commitler)
  else gecmis.commitler = r.commitler
  if (atla || gecmis.commitler.length === r.commitler.length) gecmis.dahasi = r.dahasi
  gecmis.hata = r.hata
  gecmisCiz()
}

const commitAc = dene(async (c) => {
  if (!gecmis.acik.delete(c.no)) gecmis.acik.set(c.no, await api("GET", adresi("commit", { no: c.no })))
  gecmisCiz()
})

function gecmisCiz() {
  const kutu = $("#gecmisListe")
  const odak = document.activeElement?.closest?.(".commitOge")?.dataset.no
  const dosyaSatiri = (c, ayrinti, f) => {
    const i = f.dosya.lastIndexOf("/")
    return el("button", { class: "dosya", disabled: f.disarida, title: f.disarida ? `${f.dosya} (proje klasörünün dışında)` : f.eski ? `${f.eski} → ${f.dosya}` : f.dosya, onclick: () => acCommitFarki(c.no, ayrinti.onceki, c.kisa, f) },
      el("b", { class: f.durum, title: HARFAD[f.durum] }, HARF[f.durum]), " ", f.dosya.slice(i + 1), el("small", {}, ` ${f.dosya.slice(0, Math.max(0, i))}`))
  }
  kutu.replaceChildren(
    ...(gecmis.hata ? [el("p", { class: "yok" }, gecmis.hata)] : gecmis.commitler.length ? [] : [el("p", { class: "aciklama" }, "Henüz commit yok.")]),
    ...gecmis.commitler.map((c) => {
      const ayrinti = gecmis.acik.get(c.no)
      const aciklama = ayrinti?.mesaj.split("\n").slice(1).join("\n").trim()
      return el("div", { class: "commitOge", "data-no": c.no },
        el("button", { class: "ad", "aria-expanded": String(Boolean(ayrinti)), title: `${c.mesaj}\n${c.yazar}, ${new Date(c.zaman).toLocaleString("tr")}\n${c.kisa}`, onclick: () => commitAc(c) },
          el("span", {}, c.mesaj), el("small", {}, [c.gonderilmedi && "gönderilmedi", ...c.isaret, c.yazar, once(c.zaman)].filter(Boolean).join(" · "))),
        ayrinti ? el("div", { class: "commitIci" }, aciklama ? el("p", {}, aciklama) : null, ...ayrinti.dosyalar.map((f) => dosyaSatiri(c, ayrinti, f)),
          ayrinti.toplam > ayrinti.dosyalar.length ? el("p", { class: "soluk" }, `${ayrinti.toplam - ayrinti.dosyalar.length} dosya daha`) : ayrinti.toplam ? null : el("p", { class: "soluk" }, "Bu commit dosya değiştirmiyor.")) : null)
    }),
    ...(gecmis.dahasi ? [el("button", { class: "dahasi", onclick: dene(() => gecmisYukle(gecmis.commitler.length)) }, "Daha eski")] : []))
  if (odak) kutu.querySelector(`[data-no="${odak}"] .ad`)?.focus()
}

export function dalKur() {
  $("#gecmis").addEventListener("toggle", (e) => e.target.open && gecmisYukle())
}
