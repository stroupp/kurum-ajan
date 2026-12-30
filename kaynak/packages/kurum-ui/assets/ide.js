// IDE bölümü: dosya ağacı, sekmeli düzenleyici, arama, Git ve hızlı açma. Terminal ayrı dosyadadır.
import { $, api, bildir, d, dene, el, konum, metinSor, onay } from "./ortak.js"
import { sohbeteEkle } from "./girdi.js"
import { dalCiz, dalKur } from "./dal.js"

const q = (nesne) => new URLSearchParams(nesne).toString()
const klasorAnahtari = () => d.klasor.toLowerCase()
const ad = (yol) => yol.split("/").at(-1)
const ust = (yol) => yol.split("/").slice(0, -1).join("/")

// ---- düzenleyici ----
let hazir
let monaco
let duzenleyici
let farkDuzenleyici
/** Açık sekmeler. anahtar: yol ya da "fark:yol". Aynı dosyanın iki görünümü tek modeli paylaşır. */
const sekmeler = []
let etkin = null
const dosyalar = new Map()
/** Dil desteğinin bağlandığı noktalar (java.js). */
export const kanca = { acildi: [], kapandi: [], kaydedildi: [], javaHazir: false, kitaplik: null, tasi: (eski, yeni) => tasi(eski, yeni) }
export const monacoAl = async () => (await yukle(), monaco)
const koyu = matchMedia("(prefers-color-scheme: dark)")

const GHERKIN = {
  tokenizer: {
    root: [
      [/^\s*#.*$/, "comment"],
      [/^\s*"""/, "string", "@metin"],
      [/@[^\s@]+/, "tag"],
      [/^\s*(Feature|Rule|Background|Scenario Outline|Scenario Template|Scenario|Examples|Scenarios|Example|Özellik|Kural|Geçmiş|Senaryo taslağı|Senaryo|Örnekler|Örnek)\s*:/, "keyword"],
      [/^\s*(Given|When|Then|And|But|Diyelim ki|Eğer ki|O zaman|Ve|Fakat|Ama|\*)(?=\s)/, "type"],
      [/<[^>]+>/, "variable"], [/"[^"]*"/, "string"], [/\b\d+([.,]\d+)?\b/, "number"], [/\|/, "delimiter"],
    ],
    metin: [[/^\s*"""/, "string", "@pop"], [/.*/, "string"]],
  },
}

async function yukle() {
  return (hazir ??= (async () => {
    document.head.append(el("link", { rel: "stylesheet", href: "/assets/uc/duzenleyici.css" }))
    globalThis.MonacoEnvironment = {
      getWorker: (_, dil) => {
        const tur = { json: "json", css: "css", scss: "css", less: "css", html: "html", typescript: "ts", javascript: "ts" }[dil] ?? "editor"
        return new Worker(`/assets/uc/${tur}.worker.js`)
      },
    }
    ;({ monaco } = await import("./uc/duzenleyici.js"))
    monaco.languages.register({ id: "gherkin", extensions: [".feature"] })
    monaco.languages.setMonarchTokensProvider("gherkin", GHERKIN)
    monaco.languages.setLanguageConfiguration("gherkin", { comments: { lineComment: "#" } })
    // Yalnızca açık dosyalar bilindiği için içe aktarma hataları yanıltıcı olur; söz dizimi denetimi kalır.
    for (const v of [monaco.typescript, monaco.languages.typescript].filter(Boolean))
      for (const t of [v.typescriptDefaults, v.javascriptDefaults]) t?.setDiagnosticsOptions({ noSemanticValidation: true })
    monaco.editor.defineTheme("kurum-koyu", { base: "vs-dark", inherit: true, rules: [], colors: { "editor.background": "#1a2022" } })
    const tema = () => monaco.editor.setTheme(koyu.matches ? "kurum-koyu" : "vs")
    tema()
    koyu.addEventListener("change", tema)
    const secenek = {
      automaticLayout: true, fontSize: 13, fontFamily: 'Consolas, "Cascadia Mono", monospace', minimap: { enabled: true, renderCharacters: false },
      scrollBeyondLastLine: false, links: false, wordBasedSuggestions: "allDocuments", renderWhitespace: "selection", bracketPairColorization: { enabled: true }, fixedOverflowWidgets: true, stickyScroll: { enabled: true },
    }
    duzenleyici = monaco.editor.create($("#editor"), { ...secenek, model: null })
    farkDuzenleyici = monaco.editor.createDiffEditor($("#fark"), { ...secenek, minimap: { enabled: false }, renderSideBySide: true, useInlineViewWhenSpaceIsLimited: true, renderSideBySideInlineBreakpoint: 700, originalEditable: false, /* menü yerine parçayı geri alan ok; ok kenar boşluğunda durur */ renderGutterMenu: false, renderMarginRevertIcon: true, glyphMargin: true })
    for (const e of [duzenleyici, farkDuzenleyici.getModifiedEditor()]) {
      e.addAction({ id: "kaydet", label: "Kaydet", keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS], run: () => kaydet() })
      e.addAction({ id: "sohbet", label: "Seçimi sohbete ekle", keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyL], contextMenuGroupId: "1_sohbet", contextMenuOrder: 0, run: () => secimiEkle(e) })
      e.addAction({ id: "projedeAra", label: "Projede ara", keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF], contextMenuGroupId: "1_sohbet", contextMenuOrder: 1, run: () => projedeAra(e.getModel().getValueInRange(e.getSelection())) })
      e.onDidChangeCursorPosition(durumCubugu)
    }
    // Yan yana görünümde her değişikliğin yanında ok çıkar; dar görünümde ok yoktur, menü ve kısayol iki görünümde de çalışır.
    farkDuzenleyici.getModifiedEditor().addAction({
      id: "parcaGeri", label: "Buradaki değişikliği geri al", precondition: "!editorReadonly", contextMenuGroupId: "1_sohbet", contextMenuOrder: 2,
      keybindings: [monaco.KeyMod.chord(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyK, monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyR)],
      run: (e) => {
        const yer = e.getPosition()
        const c = (farkDuzenleyici.getLineChanges() ?? []).find((x) => yer.lineNumber >= Math.max(1, x.modifiedStartLineNumber) && yer.lineNumber <= Math.max(1, x.modifiedStartLineNumber, x.modifiedEndLineNumber))
        if (!c) return bildir("İmleci geri alınacak değişikliğin üstüne getirin.")
        // Bitiş satırı 0 ise o tarafta satır yoktur: eklenmiş ya da silinmiştir.
        const eski = c.originalEndLineNumber ? farkDuzenleyici.getOriginalEditor().getModel().getLinesContent().slice(c.originalStartLineNumber - 1, c.originalEndLineNumber) : []
        const m = e.getModel()
        const satirlar = m.getLinesContent()
        satirlar.splice(c.modifiedEndLineNumber ? c.modifiedStartLineNumber - 1 : c.modifiedStartLineNumber, c.modifiedEndLineNumber ? c.modifiedEndLineNumber - c.modifiedStartLineNumber + 1 : 0, ...eski)
        e.pushUndoStop()
        e.executeEdits("parcaGeri", [{ range: m.getFullModelRange(), text: satirlar.join(m.getEOL()) }])
        e.pushUndoStop()
        e.setPosition(yer)
      },
    })
    tanimlar()
    // Başka dosyadaki bir tanıma gidince o dosyayı sekme olarak aç.
    monaco.editor.registerEditorOpener({
      openCodeEditor(_, kaynak, yer) {
        const yol = yoldan(kaynak)
        const hedef = yer && { satir: yer.startLineNumber ?? yer.lineNumber, sutun: yer.startColumn ?? yer.column }
        if (kaynak.scheme === "jdt" && kanca.kitaplik) {
          kanca.kitaplik(kaynak, hedef)
          return true
        }
        if (!yol) return false
        ac(yol, hedef)
        return true
      },
    })
  })())
}

export const adres = (yol) => monaco.Uri.from({ scheme: "proje", path: `/${yol}` })
const yoldan = (uri) => (uri.scheme === "proje" ? uri.path.slice(1) : undefined)
export const icDosya = yoldan
const kirli = (f) => !f.sanal && f.model.getAlternativeVersionId() !== f.temiz
export const kirliler = () => [...dosyalar.values()].filter(kirli)

/** Dosyayı diskten okuyup düzenleyici modeline çevirir; zaten açıksa var olanı verir. */
async function dosyaAl(yol) {
  if (dosyalar.has(yol)) return dosyalar.get(yol)
  const v = await api("GET", `/api/kurum/oku?${q({ klasor: d.klasor, yol })}`)
  if (v.durum === "ikili") throw new Error(`${ad(yol)} metin dosyası değil.`)
  if (v.durum === "buyuk") throw new Error(`${ad(yol)} düzenleyici için çok büyük (${(v.boyut / 1048576).toFixed(1)} MB).`)
  if (dosyalar.has(yol)) return dosyalar.get(yol)
  monaco.editor.getModel(adres(yol))?.dispose()
  const f = { yol, model: monaco.editor.createModel(v.metin, undefined, adres(yol)), kodlama: v.kodlama, ozet: v.ozet, uyari: null }
  f.temiz = f.model.getAlternativeVersionId()
  let once = false
  f.model.onDidChangeContent(() => {
    if (kirli(f) !== once) {
      once = !once
      sekmeCiz()
    }
  })
  dosyalar.set(yol, f)
  for (const is of kanca.acildi) is(f)
  return f
}

/** Önizleme (peek) için, sekmede açık olmayan dosyaların modelini hazırlar. */
export const modelHazirla = (yollar) => Promise.all(yollar.map(async (yol) => {
  if (monaco.editor.getModel(adres(yol))) return
  const v = await api("GET", `/api/kurum/oku?${q({ klasor: d.klasor, yol })}`).catch(() => null)
  if (v?.durum === "metin" && !monaco.editor.getModel(adres(yol))) monaco.editor.createModel(v.metin, undefined, adres(yol))
}))

/** Değişiklikleri uygular. Sekmede açık dosyada düzenleyiciye yazar; açık olmayanı doğrudan diske kaydeder. */
export async function metinUygula(yol, degisiklikler, kaydetsin) {
  const f = dosyalar.get(yol)
  if (f) {
    f.model.pushEditOperations([], degisiklikler, () => null)
    if (kaydetsin) await kaydet(f)
    return
  }
  const v = await api("GET", `/api/kurum/oku?${q({ klasor: d.klasor, yol })}`)
  const gecici = monaco.editor.createModel(v.metin, "plaintext")
  gecici.applyEdits(degisiklikler)
  const metin = gecici.getValue()
  gecici.dispose()
  await api("PUT", "/api/kurum/kaydet", { klasor: d.klasor, yol, metin, kodlama: v.kodlama, ozet: v.ozet })
  monaco.editor.getModel(adres(yol))?.dispose()
}

/** Dosyayı taşır; açık sekmesini kaydedip yeni adıyla yeniden açar. */
async function tasi(eski, yeni) {
  const ilgili = sekmeler.filter((s) => s.yol === eski)
  const f = dosyalar.get(eski)
  if (f && kirli(f)) await kaydet(f)
  await api("POST", "/api/kurum/dosya", { klasor: d.klasor, islem: "tasi", yol: eski, hedef: yeni })
  for (const s of ilgili) kapat(s, true)
  monaco.editor.getModel(adres(eski))?.dispose()
  if (ilgili.length) await ac(yeni)
}

/** Kitaplık kaynağı gibi diskte olmayan metni salt okunur sekmede açar. */
export function acSanal(uri, baslik, yer) {
  const anahtar = uri.toString()
  goster(true)
  let s = sekmeler.find((x) => x.anahtar === anahtar)
  if (!s) {
    const model = monaco.editor.getModel(uri)
    if (!model) return
    dosyalar.set(anahtar, { yol: anahtar, model, sanal: true, kodlama: "salt okunur", ozet: null, uyari: null })
    s = { anahtar, yol: anahtar, baslik, fark: false, gorunum: null }
    sekmeler.push(s)
  }
  etkinlestir(s)
  if (yer) {
    duzenleyici.setPosition({ lineNumber: yer.satir, column: yer.sutun ?? 1 })
    duzenleyici.revealLineInCenter(yer.satir)
  }
  duzenleyici.focus()
}

/** Geçmişteki bir commit'in bir dosyada yaptığı değişikliği salt okunur açar. */
export const acCommitFarki = dene(async (no, onceki, kisa, f) => {
  goster(true)
  await yukle()
  const anahtar = `commit:${no}:${f.dosya}`
  let s = sekmeler.find((x) => x.anahtar === anahtar)
  if (!s) {
    const al = async (surum, yol) => (await api("GET", `/api/kurum/commitli?${q({ klasor: d.klasor, yol, no: surum })}`)).metin
    const [eski, yeni] = await Promise.all([f.durum === "yeni" || !onceki ? "" : al(onceki, f.eski ?? f.dosya), f.durum === "silindi" ? "" : al(no, f.dosya)])
    const model = monaco.editor.createModel(yeni, undefined, monaco.Uri.from({ scheme: "commit", path: `/${no}/${f.dosya}` }))
    dosyalar.set(anahtar, { yol: anahtar, model, sanal: true, kodlama: "salt okunur", ozet: null, uyari: null })
    s = { anahtar, yol: anahtar, baslik: `${ad(f.dosya)} (${kisa})`, ipucu: `${f.dosya}, ${kisa} commit'i`, fark: true, gorunum: null, eski: monaco.editor.createModel(eski, model.getLanguageId()) }
    sekmeler.push(s)
  }
  etkinlestir(s)
  farkDuzenleyici.focus()
})

/** Dal değişince yeni dalda olmayan dosyaların sekmeleri kapanır; kaydedilmemiş olan kalır. */
export function kaybolanlariKapat() {
  for (const s of [...sekmeler]) {
    const f = dosyalar.get(s.yol)
    if (f?.uyari === "silindi" && !kirli(f)) kapat(s, true)
  }
}

export const acikMi = (yol) => sekmeler.some((s) => s.yol === yol)

/** Dosyayı sekmede açar. yer: {satir, sutun} ya da {metin}: dosyada bulunup seçilecek metin. */
export const ac = dene(async (yol, yer, { fark = false, odak = true } = {}) => {
  yol = goreli(yol)
  goster(true)
  await yukle()
  const f = await dosyaAl(yol)
  const anahtar = fark ? `fark:${yol}` : yol
  let s = sekmeler.find((x) => x.anahtar === anahtar)
  if (!s) {
    s = { anahtar, yol, fark, gorunum: null }
    if (fark) {
      const { metin } = await api("GET", `/api/kurum/commitli?${q({ klasor: d.klasor, yol })}`)
      s.eski = monaco.editor.createModel(metin, f.model.getLanguageId())
    }
    sekmeler.push(s)
  }
  etkinlestir(s)
  const e = fark ? farkDuzenleyici.getModifiedEditor() : duzenleyici
  if (yer?.metin) {
    const bulunan = f.model.findNextMatch(yer.metin, { lineNumber: 1, column: 1 }, false, true, null, false)
    if (bulunan) {
      e.setSelection(bulunan.range)
      e.revealRangeInCenter(bulunan.range)
    }
  } else if (yer?.satir) {
    const p = { lineNumber: yer.satir, column: yer.sutun ?? 1 }
    if (yer.uzunluk) e.setSelection(new monaco.Range(p.lineNumber, p.column, p.lineNumber, p.column + yer.uzunluk))
    else e.setPosition(p)
    e.revealLineInCenter(p.lineNumber)
  }
  if (odak) e.focus()
  sonHali()
})

/** Ajanın verdiği tam yolu proje köküne göre yazar. */
function goreli(yol) {
  const duz = String(yol).replace(/\\/g, "/")
  const kok = d.klasor.replace(/\\/g, "/").replace(/\/$/, "")
  if (duz.toLowerCase().startsWith(`${kok.toLowerCase()}/`)) return duz.slice(kok.length + 1)
  if (/^([a-z]:|\/)/i.test(duz)) throw new Error("Bu dosya proje klasörünün dışında; düzenleyicide açılmaz.")
  return duz.replace(/^\.\//, "")
}

function etkinlestir(s) {
  if (etkin && !etkin.fark) etkin.gorunum = duzenleyici.saveViewState()
  etkin = s
  $("#editor").hidden = !s || s.fark
  $("#fark").hidden = !s?.fark
  $("#bosEditor").hidden = !!s
  if (s?.fark) {
    const okunur = !!dosyalar.get(s.yol).sanal
    farkDuzenleyici.updateOptions({ readOnly: okunur, renderMarginRevertIcon: !okunur })
    farkDuzenleyici.setModel({ original: s.eski, modified: dosyalar.get(s.yol).model })
  } else {
    farkDuzenleyici?.setModel(null)
    duzenleyici?.setModel(s ? dosyalar.get(s.yol).model : null)
    duzenleyici?.updateOptions({ readOnly: !!s && !!dosyalar.get(s.yol).sanal })
    if (s?.gorunum) duzenleyici.restoreViewState(s.gorunum)
  }
  sekmeCiz()
  uyariCiz()
  durumCubugu()
  agacSec()
}

function kapat(s, zorla = false) {
  const f = dosyalar.get(s.yol)
  const son = sekmeler.filter((x) => x.yol === s.yol).length === 1
  if (son && !zorla && kirli(f)) {
    onay(`${ad(s.yol)} kaydedilmedi. Değişiklikler kaybolsun mu?`, "Kaydetmeden kapat").then((evet) => evet && sekmeler.includes(s) && kapat(s, true))
    return false
  }
  const i = sekmeler.indexOf(s)
  sekmeler.splice(i, 1)
  if (etkin === s) {
    etkin = null
    etkinlestir(sekmeler[Math.min(i, sekmeler.length - 1)] ?? null)
  } else sekmeCiz()
  s.eski?.dispose()
  if (son) {
    for (const is of kanca.kapandi) is(f)
    f.model.dispose()
    dosyalar.delete(s.yol)
  }
  sonHali()
  return true
}

function sekmeCiz() {
  $("#sekmeler").replaceChildren(
    ...sekmeler.map((s) => {
      const f = dosyalar.get(s.yol)
      return el("div", { class: "sekme", role: "tab", "aria-selected": String(s === etkin), title: s.ipucu ?? s.yol, onauxclick: (e) => e.button === 1 && kapat(s) },
        el("button", { class: "ac", onclick: () => { etkinlestir(s); (s.fark ? farkDuzenleyici : duzenleyici).focus() } }, s.baslik ?? (s.fark ? `${ad(s.yol)} (fark)` : ad(s.yol))),
        el("button", { class: kirli(f) ? "kapat kirli" : "kapat", "aria-label": `${ad(s.yol)} sekmesini kapat`, onclick: () => kapat(s) }, kirli(f) ? "●" : "×"))
    }),
    el("span", { class: "bosluk" }),
    el("button", { class: "simge", title: "Düzenleyiciyi gizle", "aria-label": "Düzenleyiciyi gizle", onclick: () => goster(false) }, "⟩"))
}

function uyariCiz() {
  const f = etkin && dosyalar.get(etkin.yol)
  $("#uyari").replaceChildren(...(f?.uyari === "degisti"
    ? [el("div", { class: "serit" }, "Bu dosya diskte değişti; sizin kaydedilmemiş değişiklikleriniz de var.",
        el("span", { class: "dugmeler" },
          el("button", { onclick: dene(() => diskten(f)) }, "Diskteki hali al"),
          el("button", { onclick: dene(() => kaydet(f, true)) }, "Benimkini kaydet")))]
    : f?.uyari === "silindi" ? [el("div", { class: "serit" }, "Bu dosya diskten silindi.", el("button", { onclick: dene(() => kaydet(f, true)) }, "Yeniden oluştur"))] : []))
}

function durumCubugu() {
  const f = etkin && dosyalar.get(etkin.yol)
  const p = etkin && (etkin.fark ? farkDuzenleyici.getModifiedEditor() : duzenleyici).getPosition()
  $("#durum").textContent = f ? [`Satır ${p?.lineNumber ?? 1}, Sütun ${p?.column ?? 1}`, f.model.getLanguageId(), f.model.getEOL() === "\r\n" ? "CRLF" : "LF", f.kodlama.toUpperCase()].join("   ·   ") : ""
}

const icerikKoy = (f, metin) => f.model.pushEditOperations([], [{ range: f.model.getFullModelRange(), text: metin }], () => null)

async function diskten(f) {
  const v = await api("GET", `/api/kurum/oku?${q({ klasor: d.klasor, yol: f.yol })}`)
  icerikKoy(f, v.metin)
  Object.assign(f, { kodlama: v.kodlama, ozet: v.ozet, uyari: null, temiz: f.model.getAlternativeVersionId() })
  sekmeCiz()
  uyariCiz()
}

export const kaydet = dene(async (f = etkin && dosyalar.get(etkin.yol), ezerek = false) => {
  if (!f || f.sanal || (!kirli(f) && !ezerek)) return
  const surum = f.model.getAlternativeVersionId()
  if (ezerek) {
    const v = await api("GET", `/api/kurum/oku?${q({ klasor: d.klasor, yol: f.yol })}`).catch(() => null)
    f.ozet = v?.ozet ?? null
  }
  try {
    const { ozet } = await api("PUT", "/api/kurum/kaydet", { klasor: d.klasor, yol: f.yol, metin: f.model.getValue(), kodlama: f.kodlama, ozet: f.ozet })
    Object.assign(f, { ozet, temiz: surum, uyari: null })
    for (const is of kanca.kaydedildi) is(f)
  } catch (hata) {
    if (!hata.message.includes("diskte değişti")) throw hata
    f.uyari = "degisti"
  }
  sekmeCiz()
  uyariCiz()
  yenile()
})
export const hepsiniKaydet = async () => {
  for (const f of kirliler()) await kaydet(f)
  return kirliler().length === 0
}

function secimiEkle(e) {
  const s = e.getSelection()
  const yol = yoldan(e.getModel().uri)
  if (!yol) return
  sohbeteEkle(yol, ...(s.isEmpty() ? [] : [s.startLineNumber, s.endColumn === 1 && s.endLineNumber > s.startLineNumber ? s.endLineNumber - 1 : s.endLineNumber]))
}

/** Dil sunucusu olmadan "tanıma git" ve "başvurular": proje araması üzerinden çalışır. */
function tanimlar() {
  const kac = (s) => s.replace(/[$^*+?.()|[\]{}\\]/g, "\\$&")
  const tanim = (dil, k) =>
    dil === "python" ? `^\\s*(async\\s+)?(def|class)\\s+${k}\\b|^${k}\\s*=`
    : /script/.test(dil) ? `\\b(class|interface|type|enum|function|const|let|var)\\s+${k}\\b|^\\s*(public |private |protected |static |async |get |set )*${k}\\s*\\([^)]*\\)\\s*(:[^{]+)?\\{`
    : `\\b(class|interface|enum|record|@interface|object|fun)\\s+${k}\\b|^\\s*(@\\w+(\\([^)]*\\))?\\s+)*((public|private|protected|static|final|abstract|synchronized|default|native|override|virtual|internal|async|<[^>]+>)\\s+)*[\\w.]+(<.*>)?(\\[\\])*\\s+${k}\\s*(\\(|=|;)`
  const ara = async (model, konumu, ifade, kelime) => {
    const k = model.getWordAtPosition(konumu)
    // Java'da dil sunucusu hazırsa yanıtı o verir; metin araması yalnızca yedektir.
    if (!k || !yoldan(model.uri) || (kanca.javaHazir && model.getLanguageId() === "java")) return []
    const uzanti = `*.${yoldan(model.uri).split(".").at(-1)}`
    const { sonuc } = await api("GET", `/api/kurum/ara?${q({ klasor: d.klasor, q: ifade(kac(k.word)), regex: 1, buyuk: 1, kelime: kelime ? 1 : 0, glob: uzanti })}`)
    // "return topla(" gibi kullanımlar tür adı sanılmasın.
    const temiz = kelime ? sonuc : sonuc.filter((s) => !/^\s*(return|throw|new|else|case|await|yield)\b/.test(s.metin))
    const liste = temiz.slice(0, 200)
    // Önizleme penceresi modeli açık olmayan dosyayı gösteremez.
    await Promise.all([...new Set(liste.map((s) => s.dosya))].slice(0, 25).map(async (yol) => {
      if (monaco.editor.getModel(adres(yol))) return
      const v = await api("GET", `/api/kurum/oku?${q({ klasor: d.klasor, yol })}`).catch(() => null)
      if (v?.durum === "metin" && !monaco.editor.getModel(adres(yol))) monaco.editor.createModel(v.metin, undefined, adres(yol))
    }))
    return liste.filter((s) => monaco.editor.getModel(adres(s.dosya))).map((s) => {
      const sutun = Math.max(0, s.metin.indexOf(k.word, kelime ? s.sutun - 1 : 0)) + 1
      return { uri: adres(s.dosya), range: new monaco.Range(s.satir, sutun, s.satir, sutun + k.word.length) }
    })
  }
  for (const dil of ["java", "kotlin", "csharp", "python", "javascript", "typescript"]) {
    if (!/script/.test(dil)) monaco.languages.registerReferenceProvider(dil, { provideReferences: (m, p) => ara(m, p, (k) => k, true) })
    monaco.languages.registerDefinitionProvider(dil, { provideDefinition: (m, p) => ara(m, p, (k) => tanim(dil, k), false) })
  }
}

// ---- görünüm ----
export function goster(acik) {
  document.body.classList.toggle("ide", acik)
  $("#is").hidden = !acik
  sonHali()
}
export const acik = () => document.body.classList.contains("ide")

let panel = "sohbetler"
export function panelAc(yeni, zorla = true) {
  // Etkin simgeye yeniden basmak yan paneli gizler.
  const gizle = !zorla && yeni === panel && !document.body.classList.contains("yansiz")
  document.body.classList.toggle("yansiz", gizle)
  panel = yeni
  for (const p of document.querySelectorAll("#yan .panel")) p.hidden = p.dataset.panel !== panel
  for (const b of document.querySelectorAll("#cubuk [data-panel]")) b.setAttribute("aria-pressed", String(b.dataset.panel === panel && !gizle))
  if (panel === "ara") $("#aramaGirdi").focus()
  if (panel !== "sohbetler") yenile()
  localStorage.setItem("kurum-panel", panel)
}

/** Açık sekmeler proje başına hatırlanır; uygulama kapanıp açılınca geri gelir. */
let kuruluyor = false
function sonHali() {
  if (kuruluyor || !d.klasor) return
  localStorage.setItem(`kurum-ide:${klasorAnahtari()}`, JSON.stringify({ acik: acik(), sekmeler: sekmeler.filter((s) => !s.baslik).map((s) => [s.yol, s.fark]), etkin: etkin?.anahtar ?? null }))
}

export async function projeDegisti() {
  kuruluyor = true
  for (const s of [...sekmeler]) kapat(s, true)
  acikKlasorler = new Set(JSON.parse(localStorage.getItem(`kurum-agac:${klasorAnahtari()}`) ?? "[]"))
  cocuklar.clear()
  await yenile()
  const son = JSON.parse(localStorage.getItem(`kurum-ide:${klasorAnahtari()}`) ?? "null")
  if (son?.acik) {
    goster(true)
    await yukle()
    for (const [yol, fark] of son.sekmeler) {
      // Artık olmayan dosya sessizce atlanır.
      if (await dosyaAl(yol).catch(() => null)) await ac(yol, undefined, { fark, odak: false })
    }
    const s = sekmeler.find((x) => x.anahtar === son.etkin)
    if (s) etkinlestir(s)
    else if (!sekmeler.length) goster(false)
  } else goster(false)
  kuruluyor = false
}
/** Klasör değişmeden önce sorulur. */
export const cikabilir = async () => kirliler().length === 0 || onay(`Kaydedilmemiş ${kirliler().length} dosya var. Değişiklikler kaybolsun mu?`)
addEventListener("beforeunload", (e) => kirliler().length && e.preventDefault())

// ---- dosya ağacı ----
let acikKlasorler = new Set()
const cocuklar = new Map()
const DEPOSUZ = { depo: false, dal: "", dosyalar: [] }
let git = DEPOSUZ

async function listele(yol) {
  const { data } = await api("GET", `/api/fs/list?${konum()}&path=${encodeURIComponent(yol || ".")}`)
  const liste = data.map((x) => ({ yol: x.path.replace(/\\/g, "/").replace(/\/$/, ""), klasor: x.type === "directory" })).filter((x) => ad(x.yol) !== ".git")
  liste.sort((a, b) => b.klasor - a.klasor || ad(a.yol).localeCompare(ad(b.yol), "tr", { numeric: true }))
  cocuklar.set(yol, liste)
}

const klasorCevir = dene(async (yol) => {
  if (!acikKlasorler.delete(yol)) {
    acikKlasorler.add(yol)
    await listele(yol)
  }
  localStorage.setItem(`kurum-agac:${klasorAnahtari()}`, JSON.stringify([...acikKlasorler]))
  agacCiz()
})

function agacCiz() {
  const kutu = $("#agac")
  const odak = document.activeElement?.dataset?.yol
  const durum = new Map(git.dosyalar.map((x) => [x.dosya, x.durum]))
  const degisenKlasor = new Set(git.dosyalar.flatMap((x) => x.dosya.split("/").slice(0, -1).map((_, i, p) => p.slice(0, i + 1).join("/"))))
  const satirlar = []
  const gez = (yol, derinlik) => {
    for (const o of cocuklar.get(yol) ?? []) {
      const acikMi = o.klasor && acikKlasorler.has(o.yol)
      satirlar.push(el("button", {
        class: `oge ${durum.get(o.yol) ?? (degisenKlasor.has(o.yol) ? "degisti" : "")}`, role: "treeitem", style: `padding-left:${10 + derinlik * 14}px`, title: o.yol,
        "aria-expanded": o.klasor ? String(acikMi) : null, "aria-level": derinlik + 1, "data-yol": o.yol, "data-klasor": o.klasor ? "1" : null,
        onclick: () => (o.klasor ? klasorCevir(o.yol) : ac(o.yol)),
        oncontextmenu: (e) => {
          e.preventDefault()
          menuAc(e.clientX, e.clientY, o)
        },
      }, el("i", {}, o.klasor ? (acikMi ? "▾" : "▸") : ""), ad(o.yol)))
      if (acikMi) gez(o.yol, derinlik + 1)
    }
  }
  gez("", 0)
  kutu.replaceChildren(...(satirlar.length ? satirlar : [el("p", { class: "aciklama" }, d.klasor ? "Klasör boş." : "Önce bir proje klasörü seçin.")]))
  if (odak) kutu.querySelector(`[data-yol="${CSS.escape(odak)}"]`)?.focus()
  agacSec()
}
function agacSec() {
  for (const o of document.querySelectorAll("#agac .oge")) o.setAttribute("aria-selected", String(o.dataset.yol === etkin?.yol))
}
function agacTusu(e) {
  const o = e.target.closest(".oge")
  if (!o) return
  const hepsi = [...$("#agac").children]
  const git = (n) => hepsi[Math.max(0, Math.min(hepsi.length - 1, n))]?.focus()
  const i = hepsi.indexOf(o)
  const acikMi = o.getAttribute("aria-expanded")
  if (e.key === "ArrowDown") git(i + 1)
  else if (e.key === "ArrowUp") git(i - 1)
  else if (e.key === "ArrowRight" && acikMi === "false") klasorCevir(o.dataset.yol)
  else if (e.key === "ArrowLeft" && acikMi === "true") klasorCevir(o.dataset.yol)
  else if (e.key === "ArrowLeft") $("#agac").querySelector(`[data-yol="${CSS.escape(ust(o.dataset.yol))}"]`)?.focus()
  else if (e.key === "F2") yenidenAdlandir(o.dataset.yol)
  else if (e.key === "Delete") sil(o.dataset.yol)
  else return
  e.preventDefault()
}

function menuAc(x, y, o) {
  document.querySelector(".sagmenu")?.remove()
  const kl = o.klasor ? o.yol : ust(o.yol)
  const menu = el("div", { class: "sagmenu", role: "menu", style: `left:${Math.min(x, innerWidth - 220)}px;top:${Math.min(y, innerHeight - 260)}px` },
    [["Yeni dosya", () => yeni(kl, false)], ["Yeni klasör", () => yeni(kl, true)],
      ...(o.yol ? [
        ...(o.klasor ? [] : [["Sohbete ekle", () => sohbeteEkle(o.yol)], ["Son commit ile karşılaştır", () => ac(o.yol, undefined, { fark: true })]]),
        ["Yolu kopyala", dene(async () => { await navigator.clipboard.writeText(o.yol); bildir("Kopyalandı.") })],
        ["Yeniden adlandır (F2)", () => yenidenAdlandir(o.yol)], ["Sil", () => sil(o.yol)],
      ] : [])].map(([t, is]) => el("button", { role: "menuitem", onclick: () => { menu.remove(); is() } }, t)))
  document.body.append(menu)
  menu.firstChild.focus()
  const kapatici = (e) => {
    if (e.type === "keydown" ? e.key !== "Escape" : menu.contains(e.target)) return
    menu.remove()
    removeEventListener("pointerdown", kapatici, true)
    removeEventListener("keydown", kapatici, true)
  }
  addEventListener("pointerdown", kapatici, true)
  addEventListener("keydown", kapatici, true)
}

const yeni = dene(async (kl, klasor) => {
  const isim = (await metinSor(klasor ? "Klasör adı" : "Dosya adı"))?.trim()
  if (!isim) return
  const yol = [kl, isim.replace(/\\/g, "/")].filter(Boolean).join("/")
  if (klasor) await api("POST", "/api/kurum/dosya", { klasor: d.klasor, islem: "klasor", yol })
  else await api("PUT", "/api/kurum/kaydet", { klasor: d.klasor, yol, metin: "", kodlama: "utf-8", ozet: null })
  if (kl) acikKlasorler.add(kl)
  await yenile()
  if (!klasor) ac(yol)
})
const yenidenAdlandir = dene(async (yol) => {
  const isim = (await metinSor("Yeni ad", ad(yol)))?.trim()
  if (!isim || isim === ad(yol)) return
  const ilgili = sekmeler.filter((s) => s.yol === yol || s.yol.startsWith(`${yol}/`))
  if (ilgili.some((s) => kirli(dosyalar.get(s.yol)))) throw new Error("Önce açık dosyayı kaydedin.")
  const hedef = [ust(yol), isim].filter(Boolean).join("/")
  await api("POST", "/api/kurum/dosya", { klasor: d.klasor, islem: "tasi", yol, hedef })
  const acilacak = ilgili.filter((s) => !s.fark).map((s) => hedef + s.yol.slice(yol.length))
  for (const s of ilgili) kapat(s, true)
  await yenile()
  for (const y of acilacak) await ac(y)
})
const sil = dene(async (yol) => {
  if (!(await onay(`${yol} silinsin mi? Uygulamanın veri\\cop klasörüne taşınır.`, "Sil"))) return
  await api("POST", "/api/kurum/dosya", { klasor: d.klasor, islem: "sil", yol })
  for (const s of sekmeler.filter((x) => x.yol === yol || x.yol.startsWith(`${yol}/`))) kapat(s, true)
  await yenile()
})

// ---- yenileme: ajan, terminal ya da başka bir program dosyaları değiştirebilir ----
let sayac
let surer
export const yenileSonra = (ms = 400) => {
  clearTimeout(sayac)
  sayac = setTimeout(yenile, ms)
}
export function yenile() {
  return (surer ??= (async () => {
    if (!d.klasor) return agacCiz()
    const [durum] = await Promise.all([
      api("GET", `/api/kurum/git?${q({ klasor: d.klasor })}`).catch((hata) => ({ ...DEPOSUZ, hata: hata.message })),
      ...["", ...acikKlasorler].map((yol) => listele(yol).catch(() => cocuklar.delete(yol))),
      ...[...dosyalar.values()].filter((f) => !f.sanal).map(diskDenetle),
    ])
    git = durum
    agacCiz()
    gitCiz()
  })().catch(() => {}).finally(() => (surer = undefined)))
}
/** Süren bir yenileme varsa onu bekleyip yeniden okur: az önce biten işlemin sonucu kesin görünür. */
export const yenileTaze = async () => {
  await surer
  await yenile()
}
async function diskDenetle(f) {
  const v = await api("GET", `/api/kurum/oku?${q({ klasor: d.klasor, yol: f.yol })}`).catch((e) => (e.message.includes("artık yok") ? null : undefined))
  if (v === undefined || !dosyalar.has(f.yol)) return
  if (v === null) f.uyari = "silindi"
  else if (v.ozet === f.ozet) f.uyari = null
  else if (kirli(f)) f.uyari = "degisti"
  else if (v.durum === "metin") {
    icerikKoy(f, v.metin)
    Object.assign(f, { kodlama: v.kodlama, ozet: v.ozet, uyari: null, temiz: f.model.getAlternativeVersionId() })
    sekmeCiz()
  }
  if (etkin?.yol === f.yol) uyariCiz()
}

// ---- arama ----
let aramaNo = 0
async function araCalistir() {
  const metin = $("#aramaGirdi").value
  const no = ++aramaNo
  const kutu = $("#aramaSonuc")
  if (!metin) return kutu.replaceChildren()
  try {
    const { sonuc, kesildi } = await api("GET", `/api/kurum/ara?${q({ klasor: d.klasor, q: metin, regex: +$("#aRegex").checked, buyuk: +$("#aBuyuk").checked, kelime: +$("#aKelime").checked, glob: $("#aGlob").value })}`)
    if (no !== aramaNo) return
    const gruplar = Map.groupBy(sonuc, (s) => s.dosya)
    kutu.replaceChildren(
      el("p", { class: "aciklama" }, sonuc.length ? `${gruplar.size} dosyada ${sonuc.length}${kesildi ? "+" : ""} sonuç` : "Sonuç yok."),
      ...[...gruplar].map(([dosya, liste]) => el("details", { open: gruplar.size <= 20 }, el("summary", { title: dosya }, el("b", {}, ad(dosya)), el("small", {}, ` ${ust(dosya)}`)),
        liste.map((s) => {
          const bas = Math.max(0, s.sutun - 1 - 30)
          return el("button", { class: "sonuc", onclick: () => ac(s.dosya, s) }, el("small", {}, String(s.satir)), " ", s.metin.slice(bas, s.sutun - 1).trimStart(), el("mark", {}, s.metin.slice(s.sutun - 1, s.sutun - 1 + s.uzunluk)), s.metin.slice(s.sutun - 1 + s.uzunluk, bas + 160))
        }))))
  } catch (hata) {
    if (no === aramaNo) kutu.replaceChildren(el("p", { class: "yok" }, hata.message))
  }
}
export function projedeAra(metin) {
  panelAc("ara")
  if (metin && !metin.includes("\n")) $("#aramaGirdi").value = metin
  $("#aramaGirdi").select()
  araCalistir()
}

// ---- Git ----
const HARF = { yeni: "Y", degisti: "D", silindi: "S", catisma: "!" }
const HARFAD = { yeni: "Yeni", degisti: "Değişti", silindi: "Silindi", catisma: "Çakışma" }
const disarida = new Set()
function gitCiz() {
  $("#gitSayi").textContent = git.dosyalar.length ? (git.dosyalar.length > 99 ? "99+" : String(git.dosyalar.length)) : ""
  const kutu = $("#gitListe")
  dalCiz(git)
  // Yarıda duran birleştirme tek tek commit edilmez; dal bölümündeki Bitir hepsini kaydeder.
  $("#commitKutu").hidden = !git.depo || !git.dosyalar.length || Boolean(git.suren)
  if (!git.depo) return kutu.replaceChildren(el("p", { class: "aciklama" }, !d.klasor ? "Önce bir proje klasörü seçin." : git.hata ?? "Bu klasör bir Git deposu değil."))
  kutu.replaceChildren(
    el("p", { class: "aciklama" }, git.dosyalar.length ? `${git.dosyalar.length} değişiklik` : "Commit edilmemiş değişiklik yok."),
    ...git.dosyalar.map((g) => el("div", { class: "gitoge" },
      el("input", { type: "checkbox", checked: !disarida.has(g.dosya), "aria-label": `${g.dosya} commit'e girsin`, onchange: (e) => (e.target.checked ? disarida.delete(g.dosya) : disarida.add(g.dosya)) }),
      el("button", { class: "ad", title: g.dosya, onclick: () => (g.durum === "silindi" ? bildir("Dosya silinmiş; geri getirmek için ↶ düğmesine basın.") : ac(g.dosya, undefined, { fark: g.durum !== "catisma" })) }, ad(g.dosya), el("small", {}, ` ${ust(g.dosya)}`)),
      g.durum === "catisma" ? null : el("button", { class: "simge", title: "Son commit'teki haline döndür", "aria-label": `${g.dosya} dosyasını geri döndür`, onclick: dene(async () => {
        if (!(await onay(`${g.dosya} son commit'teki haline dönsün mü? Şimdiki hali veri\\cop klasörüne yedeklenir.`))) return
        await api("POST", "/api/kurum/geridondur", { klasor: d.klasor, yol: g.dosya })
        await yenile()
      }) }, "↶"),
      el("b", { class: g.durum, title: HARFAD[g.durum] }, HARF[g.durum]))))
}
const commitEt = dene(async () => {
  if (kirliler().length && !(await onay("Kaydedilmemiş dosyalar var; commit yalnızca kaydedilmiş hali içerir. Devam edilsin mi?"))) return
  const secilen = git.dosyalar.map((g) => g.dosya).filter((x) => !disarida.has(x))
  const { commit } = await api("POST", "/api/kurum/commit", { klasor: d.klasor, dosyalar: secilen, mesaj: $("#commitMesaj").value })
  $("#commitMesaj").value = ""
  bildir(`Commit edildi: ${commit}`)
  await yenile()
})

// ---- hızlı açma (Ctrl+P) ----
function hizliAc() {
  if (!d.klasor) return
  const kutu = $("#klasor")
  const liste = el("div", { class: "hizli", role: "listbox" })
  let sonuc = []
  let secili = 0
  let no = 0
  const ciz = () => liste.replaceChildren(...sonuc.map((yol, i) => el("button", { role: "option", "aria-selected": String(i === secili), onclick: () => sec(i) }, el("b", {}, ad(yol)), el("span", {}, ust(yol)))))
  const sec = (i) => {
    if (!sonuc[i]) return
    const satir = Number(/:(\d+)$/.exec(girdi.value)?.[1] ?? 0)
    kutu.close()
    ac(sonuc[i], satir ? { satir } : undefined)
  }
  const ara = async () => {
    const bu = ++no
    const { data } = await api("GET", `/api/fs/find?${konum()}&query=${encodeURIComponent(girdi.value.replace(/:\d*$/, ""))}&type=file&limit=30`)
    if (bu !== no) return
    sonuc = data.map((x) => x.path.replace(/\\/g, "/"))
    secili = 0
    ciz()
  }
  const girdi = el("input", { placeholder: "Dosya adı (satıra gitmek için :12)", "aria-label": "Dosya aç", oninput: dene(ara), onkeydown: (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      secili = Math.max(0, Math.min(sonuc.length - 1, secili + (e.key === "ArrowDown" ? 1 : -1)))
      ciz()
      liste.children[secili]?.scrollIntoView({ block: "nearest" })
    } else if (e.key === "Enter") sec(secili)
  } })
  kutu.replaceChildren(girdi, liste)
  if (!kutu.open) kutu.showModal()
  girdi.focus()
  dene(ara)()
}

// ---- ajanla bağ ----
const cagrilar = new Map()
addEventListener("kurum-olay", ({ detail: { type = "", data = {} } }) => {
  if (type === "session.tool.input.started") cagrilar.set(data.id, { ad: data.name })
  if (type === "session.tool.called" && cagrilar.has(data.id)) cagrilar.get(data.id).girdi = data.input
  if (type === "session.tool.success" || type === "session.tool.failed") {
    const c = cagrilar.get(data.id)
    cagrilar.delete(data.id)
    const yol = c?.girdi?.path ?? c?.girdi?.filePath
    // Ajanı izle: düzenleyici açıksa ajanın değiştirdiği dosya gösterilir. Kullanıcı yazıyorsa odağı çalınmaz.
    if (type.endsWith("success") && yol && ["edit", "write"].includes(c.ad) && data.sessionID === d.secili && acik() && $("#izle").checked)
      yenile().then(() => ac(yol, c.girdi.newString ? { metin: c.girdi.newString.slice(0, 2000) } : undefined, { odak: false }))
    else yenileSonra()
  }
  if (type === "filesystem.changed" || type === "vcs.branch.updated" || type.startsWith("session.revert.") || /^session\.execution\.(succeeded|failed|interrupted)$/.test(type)) yenileSonra()
})

export function kur() {
  for (const b of document.querySelectorAll("#cubuk [data-panel]")) b.onclick = () => panelAc(b.dataset.panel, false)
  $("#agac").addEventListener("keydown", agacTusu)
  $("#agac").addEventListener("contextmenu", (e) => {
    if (e.target.closest(".oge")) return
    e.preventDefault()
    menuAc(e.clientX, e.clientY, { yol: "", klasor: true })
  })
  $("#yeniDosya").onclick = () => yeni(etkin ? ust(etkin.yol) : "", false)
  $("#yeniKlasor").onclick = () => yeni("", true)
  $("#agacYenile").onclick = () => yenile()
  $("#izle").checked = localStorage.getItem("kurum-izle") !== "0"
  $("#izle").onchange = (e) => localStorage.setItem("kurum-izle", e.target.checked ? "1" : "0")
  let bekle
  for (const g of ["#aramaGirdi", "#aGlob"]) $(g).oninput = () => {
    clearTimeout(bekle)
    bekle = setTimeout(araCalistir, 250)
  }
  for (const g of ["#aRegex", "#aBuyuk", "#aKelime"]) $(g).onchange = araCalistir
  $("#commitDugme").onclick = commitEt
  dalKur()
  addEventListener("focus", () => yenileSonra(150))
  addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    const t = e.key.toLowerCase()
    const is = e.shiftKey ? { e: () => panelAc("dosyalar"), f: () => projedeAra(getSelection().toString()), g: () => panelAc("git") }[t] : { p: hizliAc, s: () => kaydet() }[t]
    // Düzenleyici kendi kısayollarını işler; yalnızca ona ait olmayanlar burada yakalanır.
    if (!is || (e.defaultPrevented && t !== "p")) return
    e.preventDefault()
    is()
  })
  // Sürüklenebilir sınırlar; genişlik hatırlanır.
  for (const [tutamac, degisken, olc] of [["#tutamacSohbet", "--sohbet", (e) => innerWidth - e.clientX], ["#tutamacTerminal", "--terminal", (e) => innerHeight - e.clientY]]) {
    const kayit = localStorage.getItem(`kurum${degisken}`)
    if (kayit) document.body.style.setProperty(degisken, kayit)
    $(tutamac).onpointerdown = (e) => {
      e.target.setPointerCapture(e.pointerId)
      e.target.onpointermove = (h) => document.body.style.setProperty(degisken, `${Math.max(120, Math.min(olc(h), (degisken === "--sohbet" ? innerWidth : innerHeight) * 0.75))}px`)
      e.target.onpointerup = () => {
        e.target.onpointermove = null
        localStorage.setItem(`kurum${degisken}`, document.body.style.getPropertyValue(degisken))
      }
    }
  }
  panelAc(localStorage.getItem("kurum-panel") ?? "dosyalar")
}
