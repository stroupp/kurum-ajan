import { $, api, bildir, d, dene, doldur, el, giris, girisVar, konum, markdown, metinSor, onay, seciliModel } from "./ortak.js"
import { ayarAc, bagla, durumYukle } from "./ayar.js"
import { otomasyonAc, otomasyonKur } from "./otomasyon.js"
import { ac, cikabilir, hepsiniKaydet, kirliler, kur, panelAc, projeDegisti, yenile } from "./ide.js"
import { javaBirak, javaKur } from "./java.js"
import { terminalBirak, terminalHatirla, terminalKur } from "./terminal.js"
import { coz, komutlariYukle, menuGuncelle, menuTusu } from "./girdi.js"
import { aktarAc, aktarKur } from "./aktar.js"
import { haberKur, haberOlay, haberSorusu } from "./haber.js"

// ---- araç kartları ----
const ARAC = {
  read: "Dosya okuma", edit: "Dosya düzenleme", write: "Dosya yazma", patch: "Yama", shell: "Komut",
  glob: "Dosya arama", grep: "İçerik arama", subagent: "Alt ajan", skill: "Beceri", question: "Soru", execute: "Betik", todowrite: "Yapılacaklar", veritabani: "Veritabanı", test_kiti: "Test kiti", test_otomasyonu: "Test otomasyonu", browser: "Edge", desktop: "Masaüstü", remember: "Hafıza", gorsel_incele: "Görsel inceleme",
}
const EYLEM = {
  edit: "Dosya değiştirmek istiyor", shell: "Komut çalıştırmak istiyor", read: "Dosya okumak istiyor",
  external_directory: "Proje dışındaki bir klasöre erişmek istiyor", subagent: "Alt ajan başlatmak istiyor",
  browser: "Edge'de bu adreste çalışmak istiyor", browser_critical: "Edge'de geri alınması zor olabilecek bir işlem yapmak istiyor",
  desktop: "Bu uygulamayı kullanmak istiyor", desktop_critical: "Uygulamada geri alınması zor olabilecek bir işlem yapmak istiyor",
  mcp: "Bağlı bir sistemde (MCP) işlem yapmak istiyor", veritabani: "Bu test veritabanından okumak istiyor", remember: "Hafızaya not eklemek istiyor", skill: "Beceri yüklemek istiyor",
}
const OTOMASYON = { status: "durum", setup: "kurulum", pages: "sayfalar", start: "başlat", stop: "durdur", run_all: "hepsini koş", retry: "yeniden dene", schedule: "saat", database: "veritabanı", report: "rapor" }
const OTOIZIN = {
  setup: "Test otomasyonunun ayarlarını kaydetmek istiyor", pages: "Otomatize edilecek sayfaları değiştirmek istiyor", start: "Test otomasyonunu başlatmak istiyor", stop: "Test otomasyonunu durdurmak istiyor",
  run_all: "Biten testlerin hepsini koşmak istiyor", retry: "Takılan sayfayı yeniden denemek istiyor", schedule: "Kendiliğinden başlama saatini değiştirmek istiyor", database: "Test veritabanını kaydetmek istiyor",
}
const KITIZIN = { run: "Arayüz testlerini koşmak istiyor", compile: "Testleri derlemek istiyor", prepare: "Test projesine kitin yardımcı sınıflarını eklemek istiyor" }
const OZELKOMUT = "Arayüz testlerini projenin kendi komutuyla koşmak istiyor"
/** Sormadan çalışan bir komutun ayrıca sorulan biçimleri (core/src/kurum/git-komut.ts): neden sorulduğu ve "hep izin ver"in kapsamı. */
const EK = {
  "[dal değişikliği]": ["Bu komut dal açar, siler, taşır ya da adını değiştirir.", "dal açma, silme ve adını değiştirme"],
  "[dosyaya yazma]": ["Bu komut çıktısını bir dosyaya yazar; dosya varsa üstüne yazılır.", "bu tür komutların çıktısını dosyaya yazma"],
  "[proje dışı]": ["Bu komut proje klasörünün dışına bakıyor.", "bu tür komutlarla proje dışına bakma"],
}
const ekTuru = (kaynak) => EK[/^\[[^\]]+\]/.exec(kaynak)?.[0]]
const DURUM = { streaming: "hazırlanıyor", running: "çalışıyor", completed: "bitti", error: "hata" }
const ozet = (g = {}) => String((typeof g.action === "string" && `${g.action} ${g.url ?? g.window ?? g.text ?? g.key ?? g.ref ?? ""}`) || (g.todos && `${g.todos.filter((t) => t.status === "completed").length}/${g.todos.length} tamamlandı`) || (g.note ?? g.command ?? g.path ?? g.filePath ?? g.file ?? g.pattern ?? g.description ?? g.prompt ?? g.name ?? ""))
const KIT = { run: "koş", compile: "derle", steps: "var olan adımlar", source: "sayfanın kodu", ids: "test-id'ler", screen: "ekran", services: "servisler", check: "denetim", prepare: "hazırlık", rule: "iş kuralı", problem: "sorun bildirimi" }
const aracOzeti = (ad, g) => {
  const is = { test_otomasyonu: OTOMASYON, test_kiti: KIT }[ad]
  return is ? [is[g.action] ?? "", g.page ?? g.tags ?? g.first ?? g.name ?? ""].filter(Boolean).join(": ") : ozet(g)
}
const satirTuru = (s) => (s[0] === "+" && !s.startsWith("+++") ? "ekle" : s[0] === "-" && !s.startsWith("---") ? "sil" : "")
const fark = (yama) => el("pre", { class: "fark" }, yama.split("\n").map((s) => el("span", { class: satirTuru(s) }, s)))
/** Geri alınmış parçalar ve ajana bir sonraki mesajda söylenecekler. */
const geriAlinan = new Set()
const geriNotu = new Map()
/**
 * Bir dosyadaki değişikliği parçalara ayırarak gösterir; her parça tek başına geri alınabilir. `bitince` verilirse liste
 * sunucudan yeniden okunur, verilmezse geri alınan parça yerinde durur ve yeniden uygulanabilir.
 */
function parcaliFark(f, anahtar, bitince) {
  if (!f.patch) return el("p", { class: "aciklama" }, "Bu dosyanın içeriği gösterilemiyor.")
  const parcalar = f.kilitli ? [] : f.patch.split(/^(?=@@ )/m).slice(1)
  if (!parcalar.length) return fark(f.patch)
  const uygula = (yama, kimlikler, geri, yer) => dene(async (e) => {
    const dugme = e.currentTarget
    dugme.disabled = true
    try {
      await api("POST", "/api/kurum/parca", { klasor: d.klasor, dosya: f.file, yama, durum: f.status ?? "modified", yon: geri ? "geri" : "ileri" })
    } finally {
      dugme.disabled = false
    }
    // Liste sunucudan yeniden okunuyorsa geri alınan parça zaten düşer; sırası değişen ötekiler işaretlenmemeli.
    if (!bitince) for (const k of kimlikler) geri ? geriAlinan.add(k) : geriAlinan.delete(k)
    if (d.secili) geriNotu.set(d.secili, new Map(geriNotu.get(d.secili)).set(`${f.file}, ${yer}`, geri))
    bildir(geri ? (f.status === "added" ? "Dosya veri\\cop klasörüne taşındı." : "Geri alındı. Ajana bir sonraki mesajınızda söylenecek.") : "Yeniden uygulandı.")
    await yenile()
    if (bitince) await bitince()
    else ciz()
  })
  const kimlik = (i) => `${anahtar}:${f.file}:${i}`
  return el("div", { class: "parcalar" }, parcalar.map((p, i) => {
    const [ust, ...satirlar] = p.replace(/\n$/, "").split("\n")
    const bas = Number(/\+(\d+)/.exec(ust)?.[1] ?? 1) + Math.max(0, satirlar.findIndex((s) => s[0] !== " "))
    const alindi = !bitince && geriAlinan.has(kimlik(i))
    return el("div", { class: alindi ? "parca alindi" : "parca" },
      el("header", {}, el("small", {}, f.status === "added" ? "Yeni dosya" : f.status === "deleted" ? "Silinen dosya" : `${bas}. satır`),
        el("button", { onclick: uygula(p, [kimlik(i)], !alindi, `${bas}. satır çevresi`) }, alindi ? "Yeniden uygula" : f.status === "added" ? "Dosyayı kaldır" : f.status === "deleted" ? "Dosyayı geri getir" : "Bu parçayı geri al")),
      fark(satirlar.join("\n")))
  }), parcalar.length > 1 && bitince ? el("button", { onclick: uygula(f.patch, [], true, "bütün değişiklikler") }, "Dosyadaki hepsini geri al") : null)
}
const acKapa = (anahtar) => ({
  open: d.acik.has(anahtar),
  ontoggle: (e) => (e.target.open ? d.acik.add(anahtar) : d.acik.delete(anahtar)),
})
const ISDURUM = { completed: "✓", in_progress: "▸", cancelled: "–", pending: "○" }
const yapilacaklar = (liste) => el("ul", { class: "isler" }, (liste ?? []).map((t) => el("li", { class: t.status }, el("b", {}, ISDURUM[t.status] ?? "○"), t.content)))
/** Ekran görüntüsü kimlik doğrulama istediği için blob olarak yüklenir. */
const resimler = new Map()
function ekranGoruntusu(ad, yol = "ekran", aciklama = "Ajanın aldığı ekran görüntüsü") {
  // Görüntü sonradan yüklenince sayfa uzar; alttaysak altta kalınır.
  const resim = el("img", { class: "ekran", alt: aciklama, onload: () => altta && altaIn() })
  if (!resimler.has(ad)) resimler.set(ad, api("GET", `/api/kurum/${yol}?ad=${encodeURIComponent(ad)}`, undefined, true).then((c) => (c.ok ? c.blob() : Promise.reject())).then((b) => URL.createObjectURL(b)))
  resimler.get(ad).then((u) => (resim.src = u), () => resim.replaceWith(el("small", {}, "Görüntü artık yok.")))
  return resim
}
function girdiGorunumu(ad, girdi) {
  const eski = girdi.oldString ?? girdi.old
  if (ad === "edit" && eski !== undefined)
    return fark([...String(eski).split("\n").map((x) => "-" + x), ...String(girdi.newString ?? girdi.new ?? "").split("\n").map((x) => "+" + x)].join("\n"))
  if (ad === "patch") return fark(String(girdi.patch ?? girdi.patchText ?? ""))
  if (ad === "todowrite") return yapilacaklar(girdi.todos)
  if (ad === "shell") return el("pre", {}, String(girdi.command ?? ""))
  // Ne istendiği başlıkta, ne kaydedildiği sonuçta yazar.
  if (ad === "test_otomasyonu") return
  if (ad === "gorsel_incele") {
    const g = String(girdi.gorsel ?? "")
    return el("div", { class: "gorsel-soru" }, girdi.soru ? el("p", {}, `Soru: ${girdi.soru}`) : null, /^ek-[\w-]+\.\w+$/.test(g) ? ekranGoruntusu(g, "ek", "İncelenen görüntü") : /^(masaustu|tarayici)-\d+\.png$/.test(g) ? ekranGoruntusu(g) : el("code", {}, g))
  }
  if (ad === "write") return fark(String(girdi.content ?? "").split("\n").map((x) => "+" + x).join("\n"))
  if (Object.keys(girdi).length && ad !== "read") return el("pre", {}, JSON.stringify(girdi, null, 2))
}
const dosyaAraci = (ad, g) => ["read", "edit", "write"].includes(ad) && (g.path ?? g.filePath)
function aracKarti(p, anahtar) {
  const s = p.state
  const girdi = typeof s.input === "object" && s.input ? s.input : {}
  const metin = (s.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n")
  const kutu = el("details", { class: `arac ${s.status === "error" ? "hata" : ""}`, ...acKapa(anahtar) },
    el("summary", {},
      el("b", {}, ARAC[p.name] ?? p.name),
      el("span", { title: aracOzeti(p.name, girdi) }, aracOzeti(p.name, girdi).split("\n")[0]),
      dosyaAraci(p.name, girdi) ? el("button", { class: "acdugme", title: "Düzenleyicide aç", onclick: (e) => {
        e.preventDefault()
        ac(girdi.path ?? girdi.filePath, girdi.newString ? { metin: String(girdi.newString) } : girdi.offset ? { satir: girdi.offset } : undefined)
      } }, "Aç") : null,
      el("i", {}, DURUM[s.status])))
  // Değişiklik uygulandıysa istenen metin değil, dosyada gerçekten değişen satırlar gösterilir.
  const degisen = s.status === "completed" && ["edit", "write", "patch"].includes(p.name) ? (s.metadata?.files ?? []).filter((f) => f.patch) : []
  const icerik = degisen.length ? degisen.map((f) => el("div", {}, degisen.length > 1 ? el("p", { class: "dosyaAdi" }, f.file) : null, parcaliFark(f, anahtar))) : [girdiGorunumu(p.name, girdi)].filter(Boolean)
  kutu.append(...icerik)
  if (s.error) kutu.append(el("pre", {}, s.error.message ?? JSON.stringify(s.error)))
  if (metin) kutu.append(el("pre", {}, metin.length > 20000 ? metin.slice(0, 20000) + "\n… (kısaltıldı)" : metin))
  const parolalar = s.status === "completed" ? (s.metadata?.parola ?? []) : []
  if (parolalar.length) return el("div", { class: "aracGrubu" }, kutu, parolalar.map((x) => parolaAlani(x, anahtar)))
  return s.metadata?.ekran ? el("div", {}, kutu, ekranGoruntusu(s.metadata.ekran)) : kutu
}
/**
 * Ajanın istediği parola: modele gitmez, doğrudan şifreli kasaya yazılır. Alan sohbet yeniden çizilirken de aynı öğedir;
 * yazarken ajan yanıt verse de yazılan silinmez. Aynı parola ikinci kez istenirse alan yalnızca son istekte durur.
 */
const parolaAlanlari = new Map()
function parolaAlani(p, istek) {
  const kimlik = JSON.stringify([d.secili, p])
  if (!parolaAlanlari.has(kimlik)) parolaAlanlari.set(kimlik, yeniParolaAlani(p))
  const alan = parolaAlanlari.get(kimlik)
  // Ajan aynı parolayı yeniden istediyse arada silinmiş olabilir; kayıtlı mı diye her istekte yeniden bakılır.
  if (!alan.istekler.has(istek)) {
    alan.istekler.add(istek)
    alan.bak()
  }
  return alan.kutu
}
function yeniParolaAlani(p) {
  const oturum = d.secili
  let sira = 0
  const girdi = el("input", { type: "password", autocomplete: "new-password", required: true, "aria-label": `${p.ad} parolası` })
  const kutu = el("form", { autocomplete: "off", onsubmit: dene(async (e) => {
    e.preventDefault()
    const dugme = kutu.querySelector("button")
    dugme.disabled = true
    try {
      await api("PUT", "/api/kurum/parola", { ...p, parola: girdi.value })
    } finally {
      dugme.disabled = false
    }
    sira++
    girdi.value = ""
    serit(`${p.ad} parolası şifreli kaydedildi. Modele gönderilmedi.`)
    await api("POST", `/api/session/${oturum}/prompt`, { text: "Parolayı korumalı alana yazdım, kaldığın yerden devam et." })
    tazele()
  }) })
  const serit = (not, degisir = true) => {
    kutu.className = "serit"
    kutu.replaceChildren(el("span", {}, not), ...(degisir ? [el("button", { type: "button", onclick: () => sor(not) }, "Değiştir")] : []))
  }
  /** `not`: "Değiştir" ile açıldıysa vazgeçince dönülecek yazı. */
  const sor = (not) => {
    kutu.className = "kart parola"
    kutu.replaceChildren(
      el("h3", {}, p.tur === "veritabani" ? `"${p.ad}" test veritabanının parolası` : `Test kullanıcısının parolası: ${p.ad}`),
      ...(p.hesap ? [el("p", {}, p.hesap)] : []),
      el("p", {}, "Buraya yazılan parola modele, sohbete ve dosyalara girmez; bu bilgisayarda şifreli saklanır."),
      el("div", { class: "dugmeler" }, girdi, el("button", { class: "ana", type: "submit" }, "Kaydet ve devam et"),
        ...(not ? [el("button", { type: "button", onclick: () => { girdi.value = ""; serit(not) } }, "Vazgeç")] : [])))
  }
  /** Eski bir sohbette parola çoktan girilmiş ya da istek geçersiz kalmış olabilir. */
  const bak = async () => {
    const no = ++sira
    const c = await api("GET", `/api/kurum/parola?${new URLSearchParams({ tur: p.tur, ad: p.ad, klasor: p.klasor ?? "", hesap: p.hesap ?? "" })}`).catch(() => undefined)
    if (!c || no !== sira || girdi.value) return
    if (!c.gecerli) serit(`${p.ad} için istenen parola artık gerekmiyor: ayar sonradan değişti.`, false)
    else if (c.kayitli) serit(`${p.ad} parolası kayıtlı.`)
    else if (kutu.className === "serit") sor()
  }
  sor()
  return { kutu, bak, istekler: new Set() }
}
/** Kullanıcının eklediği görüntüler mesajda [Görsel: ad] olarak durur; balonda küçük resim olarak gösterilir. */
const GORSEL = /\[Görsel: (ek-[\w-]+\.(?:png|jpe?g|webp|gif|bmp))\]/g
const kullaniciMetni = (metin) => {
  const parcalar = []
  let son = 0
  for (const e of metin.matchAll(GORSEL)) {
    parcalar.push(metin.slice(son, e.index).replace(/\n+$/, ""), ekranGoruntusu(e[1], "ek", "Eklediğiniz görüntü"))
    son = e.index + e[0].length
  }
  parcalar.push(metin.slice(son).replace(/^\n+/, ""))
  return parcalar.filter((p) => p !== "")
}

// ---- görüntü ekleme: yapıştır, sürükle ya da 📎 ----
const EN_FAZLA_EK = 6
const ekleriCiz = () => {
  const kutu = $("#ekler")
  if (!kutu) return
  kutu.hidden = !d.ekler.length
  kutu.replaceChildren(...d.ekler.map((e, i) => el("div", { class: "ek" }, el("img", { src: e, alt: `Eklenecek görüntü ${i + 1}` }),
    el("button", { type: "button", "aria-label": "Görüntüyü çıkar", title: "Çıkar", onclick: () => { d.ekler.splice(i, 1); ekleriCiz() } }, "×"))))
}
const gorselEkle = dene(async (dosyalar) => {
  const resimler = [...dosyalar].filter((f) => /^image\/(png|jpeg|webp|gif|bmp)$/.test(f.type))
  if (!resimler.length) return false
  if (!d.durum?.goz) {
    await durumYukle()
    if (!d.durum.goz) throw new Error(d.durum.gozArama.durum === "araniyor" ? "Görsel model aranıyor; birazdan yeniden deneyin." : "Görselleri incelemek için Ayarlar → Modeller sayfasından görsel modeli bağlayın.")
  }
  for (const f of resimler) {
    if (d.ekler.length >= EN_FAZLA_EK) throw new Error(`Bir mesaja en fazla ${EN_FAZLA_EK} görüntü eklenebilir.`)
    if (f.size > 15 * 1024 * 1024) throw new Error("Görüntü 15 MB'tan büyük.")
    d.ekler.push(await new Promise((coz, red) => { const o = new FileReader(); o.onload = () => coz(o.result); o.onerror = red; o.readAsDataURL(f) }))
  }
  ekleriCiz()
  return true
})

function mesaj(m) {
  if (m.type === "user")
    return [el("div", { class: "kullanici" }, ...kullaniciMetni(m.text ?? ""), m.files?.length ? el("small", {}, m.files.map((f) => `📎 ${f.name ?? "dosya"}`).join("  ")) : null,
      el("button", { class: "gerial", title: "Bu mesajdan sonraki konuşmayı ve dosya değişikliklerini geri al", onclick: () => geriAl(m) }, "Buraya geri al"))]
  if (m.type === "compaction")
    return [el("p", { class: "dusunce" }, m.status === "completed" ? "Konuşma uzadığı için önceki bölüm özetlendi." : "Konuşma özetleniyor…")]
  if (m.type !== "assistant") return []
  const parcalar = m.content.map((p, i) => {
    if (p.type === "text") return p.text.trim() && el("div", { class: "metin", html: markdown(p.text) })
    if (p.type === "reasoning")
      return p.text.trim() && el("details", { class: "dusunce", ...acKapa(`${m.id}:${i}`) },
        el("summary", {}, "Düşünme"), el("div", { class: "metin", html: markdown(p.text) }))
    return aracKarti(p, `${m.id}:${p.id}`)
  })
  if (m.retry && !m.error && /\(429\)/.test(m.retry.error?.message ?? ""))
    parcalar.push(el("div", { class: "kart" }, el("strong", {}, "İstek sınırı doldu"), el("p", {}, `Sunucu kuralı gereği bekleniyor; saat ${new Date(m.retry.at).toLocaleTimeString("tr", { hour: "2-digit", minute: "2-digit" })} olunca kendiliğinden sürer. Bir şey yapmanız gerekmez.`)))
  else if (m.retry && !m.error) parcalar.push(el("p", { class: "dusunce" }, `LLM yanıt vermedi, yeniden deneniyor (${m.retry.attempt}. deneme): ${m.retry.error?.message ?? ""}`))
  if (m.error) parcalar.push(el("div", { class: "hata-kutu" }, m.error.message ?? "Model yanıt veremedi."))
  if (m.finish === "length")
    parcalar.push(el("div", { class: "hata-kutu" }, "Yanıt en fazla çıktı sınırına takıldı. LLM ayarlarından sınırı yükseltin veya düşünme düzeyini düşürün."))
  return parcalar.filter(Boolean)
}

// ---- onay ve soru kartları ----
function izinKarti(p) {
  const yanit = (decision) => dene(async () => {
    await api("POST", `/api/session/${p.sessionID}/permission/${p.id}/reply`, { decision })
    d.izinler = d.izinler.filter((x) => x.id !== p.id)
    ciz()
  })
  // İzin, onu isteyen araç çağrısının tam girdisiyle birlikte gösterilir.
  const cagri = p.source?.callID ?? p.source?.id ?? p.source?.toolCallID
  const parca = d.mesajlar.flatMap((m) => m.content ?? []).find((x) => x.type === "tool" && x.id === cagri)
  const girdi = parca && typeof parca.state.input === "object" ? parca.state.input : undefined
  const ayrinti = Array.isArray(p.metadata?.ayar) && p.metadata.ayar.length
    ? el("table", { class: "kayit duz" }, el("tbody", {}, p.metadata.ayar.map(([ad, deger]) => el("tr", {}, el("th", { scope: "row" }, ad), el("td", {}, deger)))))
    : girdi ? girdiGorunumu(parca.name, girdi) : typeof p.metadata?.diff === "string" ? fark(p.metadata.diff) : null
  const [is] = p.resources[0]?.split(" ") ?? []
  const notlar = p.action === "shell" ? p.resources.flatMap((x) => ekTuru(x)?.[0] ?? []) : []
  const kaynaklar = notlar.length ? p.resources.filter((x) => !ekTuru(x)) : p.resources
  const ayni = ["test_otomasyonu", "test_kiti", "test_kiti_ozel"].includes(p.action) || parca?.name === "shell" && kaynaklar.length === 1 && kaynaklar[0] === girdi?.command
  return el("div", { class: "kart", role: "group" },
    el("h3", {}, (p.action === "test_otomasyonu" && OTOIZIN[is]) || (p.action === "test_kiti" && KITIZIN[is]) || (p.action === "test_kiti_ozel" && (KITIZIN[p.resources[0]] ?? OZELKOMUT)) || EYLEM[p.action] || `${p.action} için izin istiyor`),
    ayni ? null : el("pre", {}, kaynaklar.join("\n")),
    ayrinti,
    ...[...new Set(notlar)].map((x) => el("p", { class: "izinNotu" }, x)),
    el("div", { class: "dugmeler" },
      el("button", { class: "ana", onclick: yanit("once") }, "İzin ver"),
      p.save?.length ? el("button", { onclick: yanit("always") }, "Bu tür için hep izin ver") : null,
      el("button", { class: "tehlike", onclick: yanit("reject") }, "Reddet")),
    p.save?.length ? el("small", {}, `“Hep izin ver” şunu kapsar: ${p.action === "test_otomasyonu" ? `${OTOMASYON[is] ?? is} (yalnızca bu test projesinde)` : p.action === "test_kiti" ? "bu projenin testlerini derlemek ve koşmak; test kodu ve derleme dosyaları bilgisayarınızda çalışır" : p.action === "test_kiti_ozel" ? "yalnızca yukarıda yazan komut" : p.save.map((x) => ekTuru(x)?.[1] ?? x).join(", ")}`) : null)
}
function formKarti(f) {
  const kart = el("form", { class: "kart" }, el("h3", {}, f.title))
  for (const a of f.fields.filter((x) => !x.hidden)) {
    const blok = el("div", {}, el("p", {}, a.title ?? a.key), a.description ? el("small", {}, a.description) : null)
    const tur = a.type === "multiselect" ? "checkbox" : "radio"
    for (const s of a.options ?? [])
      blok.append(el("label", { class: "secim" },
        el("input", { type: tur, name: a.key, value: s.value }),
        el("span", {}, s.label ?? s.value, s.description ? el("small", {}, s.description) : null)))
    if (a.type === "boolean")
      blok.append(el("label", { class: "secim" }, el("input", { type: "checkbox", name: a.key, value: "evet" }), el("span", {}, "Evet")))
    else if (!a.options || a.custom)
      blok.append(el("input", { name: `${a.key}__yazi`, "aria-label": a.title ?? a.key, placeholder: a.options ? "Başka bir yanıt yazın" : (a.placeholder ?? "") }))
    kart.append(blok)
  }
  const bitir = () => {
    d.formlar = d.formlar.filter((x) => x.id !== f.id)
    ciz()
  }
  const gec = dene(async () => {
    await api("DELETE", `/api/session/${f.sessionID}/form/${f.id}`)
    bitir()
  })
  kart.append(el("div", { class: "dugmeler" },
    el("button", { class: "ana", type: "submit" }, "Yanıtla"),
    el("button", { type: "button", onclick: gec }, "Geç")))
  kart.addEventListener("submit", (e) => {
    e.preventDefault()
    dene(async () => {
      const veri = new FormData(kart)
      const answer = {}
      for (const a of f.fields) {
        const yazi = String(veri.get(`${a.key}__yazi`) ?? "").trim()
        const secilen = veri.getAll(a.key)
        if (a.type === "multiselect") answer[a.key] = yazi ? [...secilen, yazi] : secilen
        else if (a.type === "boolean") answer[a.key] = secilen.length > 0
        else if (a.type === "number" || a.type === "integer") {
          if (yazi) answer[a.key] = Number(yazi)
        } else if (yazi || secilen[0]) answer[a.key] = yazi || secilen[0]
      }
      await api("POST", `/api/session/${f.sessionID}/form/${f.id}/reply`, { answer })
      bitir()
    })()
  })
  return kart
}

// ---- veri ----
async function oturumlariYukle() {
  if (!d.klasor) return
  const [liste, etkin] = await Promise.all([
    api("GET", `/api/session?limit=60&order=desc&directory=${encodeURIComponent(d.klasor)}${d.arama ? `&search=${encodeURIComponent(d.arama)}` : ""}`),
    api("GET", "/api/session/active"),
  ])
  d.oturumlar = liste.data.filter((o) => !o.parentID && !o.time.archived)
  d.calisan = new Set(Object.keys(etkin.data))
}
async function ajanlariYukle() {
  if (!d.klasor) return
  const cevap = await api("GET", `/api/agent?${konum()}`)
  d.ajanlar = cevap.data.filter((a) => !a.hidden && a.mode !== "subagent")
  ciz()
}
async function mesajlariYukle() {
  const id = d.secili
  if (!id) return
  const [m, i, f, b] = await Promise.all([
    api("GET", `/api/session/${id}/message?limit=200&order=desc`),
    api("GET", `/api/session/${id}/permission`),
    api("GET", `/api/session/${id}/form`),
    api("GET", `/api/session/${id}/inbox`),
  ])
  if (id !== d.secili) return
  d.mesajlar = m.data.reverse()
  d.sirada = b.data.filter((x) => x.type === "user")
  d.izinler = [...i.data, ...d.izinler.filter((p) => p.sessionID !== id)]
  d.formlar = [...f.data, ...d.formlar.filter((p) => p.sessionID !== id)]
}
/** Bağlam doluluğu ve arka plan komutları; yalnızca bir adım bitince okunur. */
async function ozetYukle() {
  const id = d.secili
  const [k, s] = await Promise.all([
    id ? api("GET", `/api/experimental/session/${id}/context/usage?topItems=1`).then((c) => c.data.window, () => null) : null,
    d.klasor ? api("GET", `/api/shell?${konum()}`).then((c) => c.data.filter((x) => x.status === "running"), () => []) : [],
  ])
  if (id !== d.secili) return
  d.kullanim = k
  d.kabuklar = s
  ciz()
}
let bekleyen = false
let tekrar = false
async function tazele() {
  if (bekleyen) {
    tekrar = true
    return
  }
  bekleyen = true
  try {
    await mesajlariYukle()
    ciz()
  } catch {
    // Sunucu kapanmış olabilir; olay akışı yeniden bağlanınca tazelenir.
  }
  setTimeout(() => {
    bekleyen = false
    if (tekrar) {
      tekrar = false
      tazele()
    }
  }, 120)
}

// Sunucu olayları: metin parçaları doğrudan eklenir, gerisi sunucudan tazelenir.
async function olaylariDinle() {
  for (;;) {
    try {
      const cevap = await api("GET", "/api/event", undefined, true)
      if (cevap.status === 401) return oturumYok()
      const okuyucu = cevap.body.pipeThrough(new TextDecoderStream()).getReader()
      if (d.secili) tazele()
      let tampon = ""
      for (;;) {
        const { value, done } = await okuyucu.read()
        if (done) break
        tampon += value
        const bloklar = tampon.split(/\r?\n\r?\n/)
        tampon = bloklar.pop()
        for (const b of bloklar) {
          const veri = b.split(/\r?\n/).filter((s) => s.startsWith("data:")).map((s) => s.slice(5)).join("\n")
          if (veri) olay(JSON.parse(veri))
        }
      }
    } catch (hata) {
      console.warn("olay akışı koptu", hata)
    }
    await new Promise((r) => setTimeout(r, 1500))
  }
}
let listeSayaci
let ajanSayaci
let ozetSayaci
function olay({ type = "", data }) {
  data ??= {}
  dispatchEvent(new CustomEvent("kurum-olay", { detail: { type, data } }))
  haberOlay(type, data)
  // Klasör ilk açıldığında ajanlar sonradan yüklenir.
  if (type === "agent.updated" || type === "config.updated" || type === "server.connected") {
    clearTimeout(ajanSayaci)
    ajanSayaci = setTimeout(() => Promise.all([ajanlariYukle(), komutlariYukle()]).catch(() => {}), 200)
    return
  }
  if (type === "permission.asked") {
    if (!d.izinler.some((p) => p.id === data.id)) d.izinler.push(data)
    return ciz()
  }
  if (type === "permission.replied") {
    d.izinler = d.izinler.filter((p) => p.id !== data.requestID)
    return ciz()
  }
  if (type === "form.created") {
    if (!d.formlar.some((f) => f.id === data.form.id)) d.formlar.push(data.form)
    return ciz()
  }
  if (type === "form.replied" || type === "form.cancelled") {
    d.formlar = d.formlar.filter((f) => f.id !== data.id)
    return ciz()
  }
  if (type === "session.execution.started") {
    d.calisan.add(data.sessionID)
    if (data.sessionID === d.secili) d.hata = null
    ciz()
  }
  if (/^session\.execution\.(succeeded|failed|interrupted)$/.test(type)) {
    d.calisan.delete(data.sessionID)
    if (type.endsWith("failed") && data.sessionID === d.secili) d.hata = data.error?.message ?? "İşlem başarısız oldu."
    ciz()
  }
  if (/^session\.(step\.ended|execution\.\w+|compaction\.ended|revert\.\w+)$/.test(type) || type.startsWith("shell.")) {
    clearTimeout(ozetSayaci)
    ozetSayaci = setTimeout(ozetYukle, 300)
  }
  if (["session.created", "session.renamed", "session.deleted", "session.archived", "session.revert.staged", "session.revert.cleared", "session.revert.committed", "session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"].includes(type)) {
    clearTimeout(listeSayaci)
    listeSayaci = setTimeout(() => oturumlariYukle().then(ciz, () => {}), 200)
  }
  if (data.sessionID !== d.secili) return
  if (type === "session.text.delta" || type === "session.reasoning.delta") {
    const m = d.mesajlar.find((x) => x.id === data.assistantMessageID)
    const tur = type.includes("reasoning") ? "reasoning" : "text"
    const parca = m?.content.filter((p) => p.type === tur)[data.ordinal]
    if (parca) {
      parca.text += data.delta
      ciz()
    }
    return
  }
  if (type.startsWith("session.") && !type.endsWith(".delta")) tazele()
}

// ---- çizim ----
function yanCiz() {
  $("#proje span").textContent = d.klasor.split(/[\\/]/).filter(Boolean).at(-1) ?? "Klasör seçin"
  $("#proje").title = d.klasor || "Proje klasörünü seçin"
  $("#yeni").disabled = !d.klasor
  // Ayarlar sayfası geniş alan ister; düzenleyici o sırada gizlenir.
  document.body.classList.toggle("ayarda", d.sayfa !== "sohbet")
  $("#otomasyon").setAttribute("aria-pressed", String(d.sayfa === "otomasyon"))
  $("#oturumlar").replaceChildren(...(d.oturumlar.length
    ? d.oturumlar.map((o) => el("button", {
        class: d.calisan.has(o.id) ? "calisan" : "",
        "aria-current": String(o.id === d.secili && d.sayfa === "sohbet"),
        title: o.title ?? "",
        onclick: () => oturumAc(o.id),
      }, o.title || "Yeni sohbet"))
    : [el("p", {}, d.klasor ? "Bu projede sohbet yok." : "")]))
}
let cizim = 0
const ciz = () => {
  // Pencere arka plandayken requestAnimationFrame durur; zamanlayıcı durmaz.
  cizim ||= setTimeout(() => {
    cizim = 0
    yanCiz()
    if (d.sayfa === "sohbet") sohbetCiz()
  }, 16)
}

function sohbetIskelet() {
  const alan = el("textarea", {
    id: "girdi", rows: 2, placeholder: "Ne yapılsın?  / komutlar · @ dosya ekle · Shift+Enter yeni satır", "aria-label": "Mesaj", value: d.taslak,
    onpaste: (e) => {
      if ([...(e.clipboardData?.files ?? [])].some((f) => f.type.startsWith("image/"))) {
        e.preventDefault()
        gorselEkle(e.clipboardData.files)
      }
    },
    oninput: (e) => {
      d.taslak = e.target.value
      e.target.style.height = "auto"
      e.target.style.height = e.target.scrollHeight + "px"
      ciz()
      menuGuncelle(e.target)
    },
    onkeydown: (e) => {
      if (menuTusu(e)) return
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return
      e.preventDefault()
      gonder()
    },
  })
  const ajanDegis = dene(async (e) => {
    d.ajan = e.target.value
    localStorage.setItem("kurum-ajan", d.ajan)
    if (!d.secili) return
    await api("POST", `/api/session/${d.secili}/agent`, { agent: d.ajan })
    await oturumlariYukle()
  })
  const modelDegis = dene(async (e) => {
    d.model = e.target.value
    const m = seciliModel()
    if (!d.secili) return
    await api("POST", `/api/session/${d.secili}/model`, { model: { providerID: m.id, id: m.model } })
    await oturumlariYukle()
  })
  $("#ekran").replaceChildren(
    el("div", { class: "ust" }, el("h1", { title: "Adını değiştirmek için çift tıklayın", ondblclick: dene(adDegistir) }),
      el("button", { id: "kabukDugme", onclick: dene(kabuklarAc) }),
      el("button", { id: "farkDugme", onclick: dene(farkAc) }, "Değişiklikler"),
      el("button", { id: "aktarDugme", onclick: aktarAc }, "Dışa aktar"),
      el("button", { id: "silDugme", class: "tehlike", onclick: dene(oturumSil) }, "Sil")),
    el("div", { class: "akis" }, el("div", { class: "ic", id: "akis" })),
    el("div", { class: "alt" }, el("div", { id: "ustbilgi" }), el("div", { class: "yazma",
      ondragover: (e) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); e.currentTarget.classList.add("birak") } },
      ondragleave: (e) => e.currentTarget.classList.remove("birak"),
      ondrop: (e) => { e.currentTarget.classList.remove("birak"); if (e.dataTransfer?.files.length) { e.preventDefault(); gorselEkle(e.dataTransfer.files) } },
    }, el("div", { id: "menu", role: "listbox" }), el("div", { id: "ekler", hidden: true }), alan,
      el("div", { class: "dugmeler" },
        el("select", { id: "ajanSec", "aria-label": "Ajan", onchange: ajanDegis }),
        el("select", { id: "modelSec", "aria-label": "Model", onchange: modelDegis }),
        el("button", { id: "ekDugme", class: "simge", type: "button", title: "Görüntü ekle (yapıştırabilir ya da sürükleyebilirsiniz)", "aria-label": "Görüntü ekle", onclick: () => $("#ekSec").click(), html: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5l-8.6 8.6a5 5 0 01-7.1-7.1l8.6-8.6a3.3 3.3 0 014.7 4.7l-8.6 8.6a1.7 1.7 0 01-2.4-2.4l8-8"/></svg>' }),
        el("input", { id: "ekSec", type: "file", accept: "image/png,image/jpeg,image/webp,image/gif,image/bmp", multiple: true, hidden: true, onchange: (e) => { gorselEkle(e.target.files); e.target.value = "" } }),
        el("span", { class: "bosluk" }),
        el("button", { id: "baglam", title: "Konuşmanın bağlamda kapladığı yer. Basınca özetleyip yer açar.", onclick: dene(ozetle) }),
        el("button", { id: "gonder", class: "ana", onclick: () => (d.calisan.has(d.secili) && !d.taslak.trim() ? durdur() : gonder()) }, "Gönder")))))
  ekleriCiz()
  alan.focus()
}
const AJANAD = { build: "Geliştir", plan: "Planla (değiştirmez)", "kod-inceleme": "Kod incele", "test-yazari": "Test yaz" }
let sonIcerik = ""
let sonBekleyen = ""
let altta = true
const altaIn = () => {
  const k = $(".akis")
  if (k) k.scrollTop = k.scrollHeight
}
function sohbetCiz() {
  if (!$("#girdi")) {
    sohbetIskelet()
    sonIcerik = ""
  }
  const oturum = d.oturumlar.find((o) => o.id === d.secili)
  const calisiyor = d.calisan.has(d.secili)
  $(".ust h1").textContent = (d.secili && oturum?.title) || "Yeni sohbet"
  $("#farkDugme").hidden = $("#aktarDugme").hidden = $("#silDugme").hidden = !d.secili
  const secenek = (kutu, liste, deger) => {
    const imza = JSON.stringify([liste, deger])
    if (kutu.dataset.imza === imza) return
    kutu.dataset.imza = imza
    kutu.replaceChildren(...liste.map(([v, t]) => el("option", { value: v, selected: v === deger }, t)))
  }
  secenek($("#ajanSec"), d.ajanlar.map((a) => [a.id, AJANAD[a.id] ?? a.name]), oturum?.agent ?? d.ajan)
  const m = seciliModel()
  secenek($("#modelSec"), (d.durum?.llm ?? []).map((x) => [`${x.id}/${x.model}`, x.modelName]),
    oturum?.model ? `${oturum.model.providerID}/${oturum.model.id}` : m && `${m.id}/${m.model}`)
  const dugme = $("#gonder")
  dugme.textContent = calisiyor && !d.taslak.trim() ? "Durdur" : "Gönder"
  dugme.disabled = !d.klasor || !m
  dugme.textContent = calisiyor && !d.taslak.trim() && !d.ekler.length ? "Durdur" : "Gönder"
  const oran = d.secili && d.kullanim?.limit ? Math.min(100, Math.round((d.kullanim.measured / d.kullanim.limit) * 100)) : 0
  $("#baglam").hidden = !oran
  $("#baglam").textContent = `Bağlam %${oran}`
  $("#kabukDugme").hidden = !d.kabuklar.length
  $("#kabukDugme").textContent = `Arka planda ${d.kabuklar.length} komut`
  ustBilgi(oturum, calisiyor)
  // İçerik değişmediyse DOM'a dokunma: metin seçimi ve form girdileri korunur.
  // Alt ajanların izin istekleri de üst sohbette gösterilir.
  const izinler = d.izinler.filter((p) => p.sessionID === d.secili || (d.secili && !d.oturumlar.some((o) => o.id === p.sessionID)))
  const formlar = d.formlar.filter((f) => f.sessionID === d.secili)
  const imza = JSON.stringify([d.secili, d.mesajlar, d.sirada, oturum?.revert?.messageID, izinler, formlar, calisiyor, d.hata, !!m, d.klasor, geriAlinan.size])
  if (imza === sonIcerik) return
  sonIcerik = imza
  const kaydir = $(".akis")
  const dipte = kaydir.scrollHeight - kaydir.scrollTop - kaydir.clientHeight < 90
  const kesim = oturum?.revert ? d.mesajlar.findIndex((m) => m.id === oturum.revert.messageID) : -1
  const icerik = d.secili ? (kesim < 0 ? d.mesajlar : d.mesajlar.slice(0, kesim)).flatMap(mesaj) : []
  if (!d.secili) {
    const adim = !m
      ? ["Önce bir LLM ekleyin", "Banka içi modelin adresini girin; bağlantıyı ve araç çağırmayı burada test edebilirsiniz.", el("button", { class: "ana", onclick: ayarAc }, "LLM ekle")]
      : !d.klasor
        ? ["Proje klasörünü seçin", "Ajan yalnızca seçtiğiniz klasörde çalışır, dışına çıkmak için izin ister.", el("button", { class: "ana", onclick: () => klasorAc() }, "Klasör seç")]
        : ["Ne üzerinde çalışalım?", "Örneğin: “Bu projenin yapısını açıkla”, “Şu hatayı bul ve düzelt” ya da “Test otomasyonunu kur”."]
    icerik.push(el("div", { class: "bos" }, el("h2", {}, adim[0]), el("p", {}, adim[1]), adim[2]))
  }
  icerik.push(...izinler.map(izinKarti), ...formlar.map(formKarti))
  if (d.hata && !d.mesajlar.at(-1)?.error) icerik.push(el("div", { class: "hata-kutu" }, d.hata))
  for (const b of d.sirada)
    icerik.push(el("div", { class: "kullanici bekleyen" }, b.payload.text, el("small", {}, "Sırada; ajan bir sonraki adımda okuyacak"),
      el("button", { class: "gerial", onclick: dene(async () => { await api("DELETE", `/api/session/${b.sessionID}/inbox/${b.id}`); tazele() }) }, "Vazgeç")))
  if (calisiyor && !izinler.length && !formlar.length) icerik.push(el("p", { class: "dusunce" }, "Çalışıyor…"))
  // Yazılmakta olan korumalı alan yeni çizimde de durur; odağı da geri verilir.
  const odak = document.activeElement?.closest?.("form.parola") ? document.activeElement : null
  $("#akis").replaceChildren(...icerik)
  if (odak?.isConnected) odak.focus()
  // Yeni bir onay veya soru beklerken kullanıcı yukarıda olsa da kart gösterilir.
  const bekleyenler = [...izinler, ...formlar].map((x) => x.id).join()
  altta = dipte || (bekleyenler !== "" && bekleyenler !== sonBekleyen)
  sonBekleyen = bekleyenler
  if (altta) altaIn()
}

/** Projenin kendi eklentisi, MCP'si ve izinleri çalıştırılmaz; ekip nedenini bilsin diye bir kez söylenir. */
let yokSayilan = []
const uyariAnahtari = () => `kurum-proje-ayari:${d.klasor}`
async function projeAyari() {
  yokSayilan = d.klasor ? await api("GET", `/api/kurum/proje-ayari?klasor=${encodeURIComponent(d.klasor)}`).then((c) => c.yoksayilan, () => []) : []
  if (localStorage.getItem(uyariAnahtari()) === yokSayilan.join()) yokSayilan = []
  ciz()
}

/** Mesaj kutusunun üstü: proje uyarısı, yapılacaklar, geri alma ve yarım kalan iş. */
let sonBilgi = ""
function ustBilgi(oturum, calisiyor) {
  const sonIs = d.secili ? d.mesajlar.flatMap((m) => m.content ?? []).filter((p) => p.type === "tool" && p.name === "todowrite").at(-1)?.state.input?.todos : undefined
  const acikIs = sonIs?.some((t) => t.status === "pending" || t.status === "in_progress") ? sonIs : undefined
  const son = d.mesajlar.at(-1)
  const yarim = d.secili && !calisiyor && !oturum?.revert && (oturum?.outcome === "interrupted" || oturum?.outcome === "failed" || son?.error)
  const haber = haberSorusu()
  const imza = JSON.stringify([acikIs, oturum?.revert, yarim, d.secili, yokSayilan, Boolean(haber)])
  if (imza === sonBilgi && $("#ustbilgi").childNodes.length) return
  sonBilgi = imza
  $("#ustbilgi").replaceChildren(...[
    haber,
    yokSayilan.length > 0 && el("div", { class: "serit" }, el("span", {}, `Güvenlik için bu projenin kendi ayarları kullanılmıyor: ${yokSayilan.join(", ")}. Gerekenleri Ayarlar'dan siz ekleyin.`),
      el("button", { onclick: () => { localStorage.setItem(uyariAnahtari(), yokSayilan.join()); yokSayilan = []; ciz() } }, "Tamam")),
    acikIs && el("details", { class: "isler-kutu", ...acKapa("isler") }, el("summary", {}, `Yapılacaklar ${acikIs.filter((t) => t.status === "completed").length}/${acikIs.length} · ${acikIs.find((t) => t.status === "in_progress")?.content ?? ""}`), yapilacaklar(acikIs)),
    oturum?.revert && el("div", { class: "serit" }, `Konuşma geri alındı${oturum.revert.files?.length ? `, ${oturum.revert.files.length} dosya eski haline döndü` : ""}. Yeni mesaj gönderince kalıcı olur.`,
      el("button", { onclick: dene(async () => { await api("DELETE", `/api/session/${d.secili}/revert`); await oturumlariYukle(); await mesajlariYukle(); ciz() }) }, "Geri almaktan vazgeç")),
    yarim && el("div", { class: "serit" }, "İş yarım kaldı.", el("button", { class: "ana", onclick: devamEt }, "Kaldığı yerden devam et")),
  ].filter(Boolean))
}

// ---- işlemler ----
const devamEt = dene(async () => {
  await api("POST", `/api/session/${d.secili}/prompt`, { text: "Kaldığın yerden devam et. Önce dosyaların şu anki durumuna bak; tamamlanmış adımları yineleme." })
  tazele()
})
const geriAl = dene(async (m) => {
  if (d.calisan.has(d.secili)) throw new Error("Önce çalışan işi durdurun.")
  const cevap = await api("POST", `/api/session/${d.secili}/revert/stage`, { messageID: m.id, files: true })
  await oturumlariYukle()
  const oturum = d.oturumlar.find((o) => o.id === d.secili)
  if (oturum) oturum.revert = cevap.data
  d.taslak = m.text
  $("#girdi").value = m.text
  ciz()
})
async function ozetle() {
  if (!d.secili) return
  await api("POST", `/api/session/${d.secili}/compact`, {})
  bildir("Konuşma özetleniyor.")
}
async function adDegistir() {
  if (!d.secili) return
  const ad = (await metinSor("Sohbetin adı", d.oturumlar.find((o) => o.id === d.secili)?.title ?? ""))?.trim()
  if (!ad) return
  await api("PATCH", `/api/session/${d.secili}`, { title: ad })
  await oturumlariYukle()
  ciz()
}
async function kabuklarAc() {
  const kutu = $("#klasor")
  kutu.replaceChildren(el("h2", {}, "Arka planda çalışan komutlar"),
    ...d.kabuklar.map((k) => el("div", { class: "llm" }, el("div", {}, el("code", {}, k.command), el("small", {}, k.cwd)),
      el("button", { class: "tehlike", onclick: dene(async (e) => { await api("DELETE", `/api/shell/${k.id}?${konum()}`); e.target.closest(".llm").remove(); await ozetYukle() }) }, "Durdur"))),
    el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }), el("button", { onclick: () => kutu.close() }, "Kapat")))
  kutu.showModal()
}
const hatirla = (son) => api("PUT", "/api/kurum/ayar", { son }).catch(() => {})

const oturumAc = dene(async (id) => {
  Object.assign(d, { sayfa: "sohbet", secili: id, mesajlar: [], sirada: [], kullanim: null, hata: null })
  hatirla({ oturum: id })
  ozetYukle()
  await mesajlariYukle()
  yanCiz()
  sohbetCiz()
  $(".akis").scrollTop = $(".akis").scrollHeight
})
/** Ayarlardan, açık olan sohbete döner. */
function sohbeteDon() {
  if (d.secili) return oturumAc(d.secili)
  yeniSohbet()
}
function yeniSohbet() {
  Object.assign(d, { sayfa: "sohbet", secili: null, mesajlar: [], sirada: [], kullanim: null, hata: null })
  yanCiz()
  sohbetCiz()
  $("#girdi").focus()
}
const gonder = dene(async () => {
  let metin = d.taslak.trim()
  const m = seciliModel()
  if ((!metin && !d.ekler.length) || !m || !d.klasor) return
  if (metin === "/yeni") {
    d.taslak = ""
    $("#girdi").value = ""
    return yeniSohbet()
  }
  if (kirliler().length && (await onay(`Kaydedilmemiş ${kirliler().length} dosya var. Ajan yalnızca kaydedilmiş hali görür. Kaydedip göndereyim mi?`)) && !(await hepsiniKaydet())) return
  // Görüntüler önce sunucuya kaydedilir; mesajda adlarıyla anılır, ajan gorsel_incele aracıyla göz modeline sorar.
  if (d.ekler.length) {
    const adlar = []
    for (const veri of d.ekler) adlar.push((await api("POST", "/api/kurum/ek", { veri })).ad)
    metin = [metin || "Bu görseli incele.", ...adlar.map((a) => `[Görsel: ${a}]`)].join("\n")
  }
  const alinan = [...(geriNotu.get(d.secili) ?? [])].filter(([, geri]) => geri).map(([yer]) => `- ${yer}`)
  const notlu = alinan.length > 0 && !metin.startsWith("/")
  if (notlu) metin += `\n\n(Şu değişikliklerinizi elle geri aldım; ben istemeden yeniden yapmayın, dosyaların güncel halini okuyun:\n${alinan.join("\n")})`
  const istek = coz(metin)
  if (istek.komut === "ozetle") {
    d.taslak = ""
    $("#girdi").value = ""
    return ozetle()
  }
  if (!d.secili) {
    const cevap = await api("POST", "/api/session", {
      agent: d.ajan,
      model: { providerID: m.id, id: m.model },
      location: { directory: d.klasor },
    })
    d.secili = cevap.data.id
    if (!d.oturumlar.some((o) => o.id === d.secili)) d.oturumlar.unshift(cevap.data)
    hatirla({ oturum: d.secili })
  }
  if (istek.komut) await api("POST", `/api/session/${d.secili}/command`, { name: istek.komut, text: istek.text, files: istek.files })
  else await api("POST", `/api/session/${d.secili}/prompt`, { text: istek.text, files: istek.files })
  if (notlu) geriNotu.delete(d.secili)
  d.taslak = ""
  d.ekler = []
  ekleriCiz()
  d.hata = null
  const alan = $("#girdi")
  alan.value = ""
  alan.style.height = "auto"
  $(".akis").scrollTop = $(".akis").scrollHeight
  tazele()
})
const durdur = dene(async () => {
  await api("POST", `/api/session/${d.secili}/interrupt`)
  tazele()
})
async function oturumSil() {
  if (!(await onay("Bu sohbet kalıcı olarak silinsin mi? Dosya değişiklikleri geri alınmaz.", "Sil"))) return
  await api("DELETE", `/api/session/${d.secili}`)
  d.oturumlar = d.oturumlar.filter((o) => o.id !== d.secili)
  yeniSohbet()
}
async function farkAc() {
  const kutu = $("#klasor")
  const goster = async () => {
    const acik = new Set([...kutu.querySelectorAll("details[open] b")].map((b) => b.textContent))
    const liste = await api("GET", `/api/kurum/degisiklikler?klasor=${encodeURIComponent(d.klasor)}&oturum=${d.secili}`)
    const dosyalar = liste.map((f) => el("details", { class: "arac", open: acik.has(f.file) || liste.length === 1 },
      el("summary", {}, el("b", {}, f.file), el("span", {}), el("i", {}, `+${f.additions} −${f.deletions}`)), parcaliFark(f, "sohbet", goster)))
    doldur(kutu, el("h2", {}, "Bu sohbetteki değişiklikler"),
      dosyalar.length ? el("p", { class: "aciklama" }, "Sohbetin başından bugünkü dosyaya kadar olan fark; aynı dosyada sizin yaptığınız düzenlemeler de görünür.") : null,
      el("div", { class: "kaydir" }, dosyalar.length ? dosyalar : el("p", {}, "Değişen dosya yok. Değişiklik takibi yalnızca Git deposu olan projelerde çalışır.")),
      el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }), el("button", { onclick: () => kutu.close() }, "Kapat")))
  }
  await goster()
  kutu.classList.add("genisPencere")
  kutu.addEventListener("close", () => kutu.classList.remove("genisPencere"), { once: true })
  kutu.showModal()
}
/** Proje klasörünü değiştirir. `yerinde`: açık sayfa (örneğin test otomasyonu) kalsın. */
async function klasorSec(yol, yerinde = false) {
  if (yol !== d.klasor && !(await cikabilir())) return false
  const farkli = yol !== d.klasor
  if (farkli) {
    terminalBirak()
    javaBirak()
  }
  d.klasor = yol
  localStorage.setItem("kurum-klasor", yol)
  hatirla({ klasor: yol, oturum: "" })
  d.oturumlar = []
  await Promise.all([oturumlariYukle(), ajanlariYukle(), komutlariYukle()])
  const sayfa = d.sayfa
  if (yerinde) {
    d.secili = null
    d.sayfa = sayfa
    ciz()
  } else yeniSohbet()
  if (farkli) await projeDegisti()
  await projeAyari()
  return true
}
const klasorAc = dene(async (yol = d.klasor) => {
  const kutu = $("#klasor")
  let v
  try {
    v = await api("GET", `/api/kurum/klasor?yol=${encodeURIComponent(yol)}`)
  } catch {
    if (yol) bildir("Klasör açılamadı.")
    v = await api("GET", "/api/kurum/klasor")
  }
  const sec = dene(async () => {
    if (await klasorSec(v.path)) kutu.close()
  })
  const yolGirdi = el("input", {
    value: v.path, "aria-label": "Klasör yolu", placeholder: "C:\\projeler\\uygulama",
    onkeydown: (e) => e.key === "Enter" && klasorAc(e.target.value.trim()),
  })
  kutu.replaceChildren(el("h2", {}, "Proje klasörü"), yolGirdi,
    el("ul", {},
      v.parent !== null ? el("li", {}, el("button", { onclick: () => klasorAc(v.parent) }, "↑ Üst klasör")) : null,
      v.folders.map((f) => el("li", {}, el("button", { onclick: () => klasorAc(f.path) }, f.name)))),
    el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }),
      el("button", { onclick: () => kutu.close() }, "Vazgeç"),
      el("button", { class: "ana", disabled: !v.path, onclick: sec }, "Bu klasörü kullan")))
  if (!kutu.open) kutu.showModal()
})

const haberdenAc = dene(async (hedef) => {
  if (!hedef.startsWith("otomasyon:")) {
    // Alt ajanın isteği, onu başlatan sohbette görünür.
    if (d.oturumlar.some((o) => o.id === hedef)) await oturumAc(hedef)
    else if (d.sayfa !== "sohbet") sohbeteDon()
    return
  }
  const klasor = hedef.slice(10)
  if ((await api("GET", `/api/kurum/otomasyon?klasor=${encodeURIComponent(d.klasor)}`)).ayar.test !== klasor) await klasorSec(klasor)
  if (d.klasor === klasor || d.sayfa !== "otomasyon") await otomasyonAc()
})

// ---- başlangıç ----
function oturumYok() {
  document.body.replaceChildren(el("div", { class: "bos", style: "grid-column:1/-1" },
    el("h2", {}, "Oturum kapalı"),
    el("p", {}, "Kurum Ajan'ın siyah penceresine geçip Enter'a basın; arayüz yeniden açılır.")))
}
async function baslat() {
  $("#proje").onclick = () => klasorAc()
  $("#yeni").onclick = yeniSohbet
  $("#ayarlar").onclick = () => (d.sayfa === "ayar" ? sohbeteDon() : ayarAc())
  $("#otomasyon").onclick = () => (d.sayfa === "otomasyon" ? sohbeteDon() : otomasyonAc())
  otomasyonKur({
    donus: sohbeteDon, oturumAc, klasorSec, farkGorunumu: fark,
    sohbettenKur: () => {
      if (!seciliModel()) return bildir("Önce Ayarlar'dan bir LLM ekleyin.")
      yeniSohbet()
      d.taslak = $("#girdi").value = "/test-kur"
      gonder()
    },
  })
  aktarKur({ aracAdi: (ad) => ARAC[ad] ?? ad, ozet })
  kur()
  terminalKur()
  javaKur()
  $("#ara").oninput = (e) => {
    d.arama = e.target.value.trim()
    clearTimeout(listeSayaci)
    listeSayaci = setTimeout(() => oturumlariYukle().then(ciz, () => {}), 250)
  }
  bagla({ donus: sohbeteDon, degisti: async () => { if (d.klasor) await ajanlariYukle() } })
  await giris()
  try {
    if (!girisVar()) return oturumYok()
    await durumYukle()
  } catch {
    return oturumYok()
  }
  document.title = $(".marka strong").textContent = d.durum.ad
  haberKur({ ac: haberdenAc, ciz })
  $("#terminalDugme").hidden = d.durum.terminal === false
  // Bağlantı noktası değişse de son klasör ve sohbet sunucuda durur.
  d.klasor ||= d.durum.ayar.son.klasor ?? ""
  try {
    await Promise.all([oturumlariYukle(), ajanlariYukle(), komutlariYukle()])
  } catch {
    d.klasor = ""
  }
  const son = d.durum.ayar.son.oturum
  if (!d.durum.llm.length) ayarAc("model")
  else if (d.durum.adimlar.some((a) => a.durum === "hata")) ayarAc("durum")
  else if (son && d.oturumlar.some((o) => o.id === son)) await oturumAc(son)
  else ciz()
  olaylariDinle()
  if (!d.klasor) panelAc("sohbetler")
  await projeDegisti()
  await projeAyari()
  await terminalHatirla()
}
baslat()
