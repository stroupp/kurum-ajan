// Java kod zekâsı: dil sunucusunun yanıtlarını düzenleyiciye (Monaco) çevirir.
import { $, api, bildir, d, dene, el } from "./ortak.js"
import { ac, acikMi, acSanal, adres, icDosya, kanca, metinUygula, modelHazirla, monacoAl, yenile } from "./ide.js"

let monaco
let kok = ""
let durum = { durum: "kapali", mesaj: "" }
let projeSorunu = null
let sonOlay = -1
let tur = 0
/** yol -> dil sunucusunun ham sorun listesi */
const sorunlar = new Map()
/** Düzenleyicideki jdt: adresi -> sunucunun özgün adresi */
const kitaplik = new Map()

const acikMiJava = () => d.durum?.ayar.java && d.durum.java
const hazir = () => durum.durum === "hazir"
const gonder = (govde) => api("POST", "/api/kurum/java", { klasor: d.klasor, ...govde })
const istek = (method, params) => gonder({ islem: "istek", method, params }).then((c) => c.sonuc)

// ---- adres ve konum çevirisi ----
const kucuk = (s) => {
  try {
    return decodeURIComponent(s).toLowerCase()
  } catch {
    return s.toLowerCase()
  }
}
const yolaCevir = (uri) => (kucuk(uri).startsWith(`${kucuk(kok)}/`) ? decodeURIComponent(uri).slice(decodeURIComponent(kok).length + 1) : undefined)
const uriYap = (yol) => `${kok}/${yol.split("/").map(encodeURIComponent).join("/")}`
const modelUri = (model) => (model.uri.scheme === "proje" ? uriYap(model.uri.path.slice(1)) : kitaplik.get(model.uri.toString()))
const konumu = (p) => ({ line: p.lineNumber - 1, character: p.column - 1 })
const aralik = (r) => new monaco.Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1)
const aralikDis = (r) => ({ start: { line: r.startLineNumber - 1, character: r.startColumn - 1 }, end: { line: r.endLineNumber - 1, character: r.endColumn - 1 } })
const belge = (model) => ({ textDocument: { uri: modelUri(model) } })
const metin = (x) => (x == null ? "" : typeof x === "string" ? x : x.language ? `\`\`\`${x.language}\n${x.value}\n\`\`\`` : x.value)

// ---- belge eşitleme: sıra bozulmasın diye tek zincir ----
let zincir = Promise.resolve()
const gonderilen = new Map()
function esitle(model) {
  const yol = icDosya(model.uri)
  if (!yol || !kok) return zincir
  const surum = model.getVersionId()
  if (gonderilen.get(yol) !== surum) {
    gonderilen.set(yol, surum)
    const icerik = model.getValue()
    zincir = zincir.then(() => gonder({ islem: "belge", uri: uriYap(yol), metin: icerik })).catch(() => gonderilen.delete(yol))
  }
  return zincir
}

// ---- başlatma ve olaylar ----
export const javaBaslat = dene(async () => {
  if (!acikMiJava() || kok || !d.klasor) return
  const bu = ++tur
  kok = "?"
  const c = await gonder({ islem: "baslat" }).catch((hata) => {
    kok = ""
    throw hata
  })
  if (bu !== tur) return
  kok = c.kok
  monaco = await monacoAl()
  saglayicilar()
  sonOlay = -1
  dinle(bu)
  for (const m of monaco.editor.getModels()) if (m.getLanguageId() === "java" && icDosya(m.uri) && acikMi(icDosya(m.uri))) esitle(m)
})

async function dinle(bu) {
  while (bu === tur) {
    try {
      const { son, olaylar } = await api("GET", `/api/kurum/java/olaylar?${new URLSearchParams({ klasor: d.klasor, son: sonOlay })}`)
      if (bu !== tur) return
      sonOlay = son
      olaylar.forEach(olay)
    } catch {
      await new Promise((r) => setTimeout(r, 2000))
      sonOlay = -1
    }
  }
}

function olay(o) {
  if (o.tur === "durum") {
    const onceki = durum.durum
    durum = o
    kanca.javaHazir = hazir()
    // Sunucu yeniden başladıysa açık belgeleri yeniden bildir.
    if (o.durum === "yukleniyor" && onceki !== "yukleniyor") {
      gonderilen.clear()
      for (const m of monaco.editor.getModels()) if (m.getLanguageId() === "java" && icDosya(m.uri) && acikMi(icDosya(m.uri))) esitle(m)
    }
  }
  if (o.tur === "proje") projeSorunu = o.neden
  if (o.tur === "bilgi") bildir(o.mesaj)
  if (o.tur === "duzenle") uygula(o.edit, true).catch((h) => bildir(h.message))
  if (o.tur === "sorunlar") {
    const yol = yolaCevir(o.uri)
    if (yol !== undefined) {
      if (o.liste.length) sorunlar.set(yol, o.liste)
      else sorunlar.delete(yol)
      isaretle(yol)
    }
  }
  durumCiz()
}

function isaretle(yol) {
  const model = monaco.editor.getModel(adres(yol))
  if (!model) return
  const duzey = [0, 8, 4, 2, 1]
  monaco.editor.setModelMarkers(model, "java", (sorunlar.get(yol) ?? []).map((s) => {
    const r = aralik(s.range)
    return { startLineNumber: r.startLineNumber, startColumn: r.startColumn, endLineNumber: r.endLineNumber, endColumn: r.endColumn, message: s.message, severity: duzey[s.severity ?? 1], code: String(s.code ?? ""), tags: s.tags }
  }))
}

const say = (duzey) => [...sorunlar.values()].flat().filter((s) => s.severity === duzey).length
function durumCiz() {
  const dugme = $("#javaDurum")
  dugme.hidden = !kok || durum.durum === "kapali"
  const [h, u] = [say(1), say(2)]
  dugme.className = durum.durum === "hata" || projeSorunu || h ? "yok" : ""
  dugme.textContent =
    durum.durum === "basliyor" || durum.durum === "yukleniyor" ? `Java: ${durum.mesaj || "başlıyor"}…`
    : durum.durum === "hata" ? "Java çalışmıyor"
    : projeSorunu ? "Java: proje eksik yüklendi"
    : `Java${h ? ` · ${h} hata` : ""}${u ? ` · ${u} uyarı` : ""}${!h && !u ? " ✓" : ""}`
}

export const javaYenidenYukle = dene(async () => {
  if (durum.durum === "hata") {
    javaBirak()
    return javaBaslat()
  }
  await gonder({ islem: "yukle" })
})

function sorunPenceresi() {
  const kutu = $("#klasor")
  const satirlar = [...sorunlar].sort(([a], [b]) => a.localeCompare(b, "tr")).flatMap(([yol, liste]) =>
    [...liste].sort((a, b) => a.severity - b.severity || a.range.start.line - b.range.start.line).slice(0, 100).map((s) =>
      el("button", { class: "sorun", onclick: () => { kutu.close(); ac(yol, { satir: s.range.start.line + 1, sutun: s.range.start.character + 1 }) } },
        el("b", { class: s.severity === 1 ? "yok" : "uyari" }, s.severity === 1 ? "✕" : "!"), el("span", {}, s.message.split("\n")[0], el("small", {}, `${yol}:${s.range.start.line + 1}`)))))
  kutu.replaceChildren(el("h2", {}, "Java sorunları"),
    durum.durum === "hata" ? el("div", { class: "hata-kutu" }, durum.mesaj) : null,
    projeSorunu ? el("div", { class: "kart" }, el("h3", {}, "Proje eksik yüklendi"), el("p", {}, projeSorunu),
      el("p", {}, "Çözüm: terminalde projeyi bir kez derleyin (", el("code", {}, "mvn test-compile"), "); eksik kitaplıklar yerel depoya iner. Sonra “Projeyi yeniden yükle”ye basın. İsterseniz Ayarlar → Araçlar'dan Maven'in iç depoya bağlanmasına izin verebilirsiniz.")) : null,
    satirlar.length ? el("div", { class: "sorunlar" }, satirlar) : durum.durum === "hazir" && !projeSorunu ? el("p", {}, "Açık dosyalarda sorun yok.") : "",
    el("div", { class: "dugmeler" }, el("button", { onclick: () => { kutu.close(); javaYenidenYukle() } }, durum.durum === "hata" ? "Yeniden başlat" : "Projeyi yeniden yükle"), el("span", { class: "bosluk" }), el("button", { class: "ana", onclick: () => kutu.close() }, "Kapat")))
  kutu.showModal()
}

/** Proje değişince ya da özellik kapanınca bağlantıyı bırakır; sunucu arka planda hazır kalır. */
export function javaBirak() {
  tur++
  kok = ""
  durum = { durum: "kapali", mesaj: "" }
  projeSorunu = null
  kanca.javaHazir = false
  sorunlar.clear()
  gonderilen.clear()
  if (monaco) for (const m of monaco.editor.getModels()) monaco.editor.setModelMarkers(m, "java", [])
  $("#javaDurum").hidden = true
}

// ---- düzenlemeleri uygulama ----
/** WorkspaceEdit: metin değişiklikleri, dosya taşıma ve oluşturma. Açık olmayan dosyalar doğrudan kaydedilir. */
async function uygula(edit, kaydet) {
  const adimlar = edit.documentChanges ?? Object.entries(edit.changes ?? {}).map(([uri, edits]) => ({ textDocument: { uri }, edits }))
  let sayi = 0
  for (const a of adimlar) {
    if (a.kind === "rename") {
      const [eski, yeni] = [yolaCevir(a.oldUri), yolaCevir(a.newUri)]
      if (!eski || !yeni) throw new Error("Proje dışındaki dosya yeniden adlandırılamaz.")
      await kanca.tasi(eski, yeni)
    } else if (a.kind === "create") {
      const yol = yolaCevir(a.uri)
      if (yol) await api("PUT", "/api/kurum/kaydet", { klasor: d.klasor, yol, metin: "", kodlama: "utf-8", ozet: null })
    } else if (a.kind === "delete") throw new Error("Bu işlem dosya siliyor; elle yapın.")
    else {
      const yol = yolaCevir(a.textDocument.uri)
      if (!yol) throw new Error("Bu değişiklik proje dışındaki bir dosyayı etkiliyor; uygulanmadı.")
      await metinUygula(yol, a.edits.map((e) => ({ range: aralik(e.range), text: e.newText })), kaydet)
      sayi++
    }
  }
  if (kaydet) yenile()
  return sayi
}

const kodEylemi = dene(async (eylem) => {
  let e = eylem
  if (!e.edit && e.data) e = await istek("codeAction/resolve", e)
  const edit = e.edit ?? (e.command?.command === "java.apply.workspaceEdit" ? e.command.arguments?.[0] : undefined)
  if (!edit) throw new Error("Bu düzeltme burada desteklenmiyor.")
  await uygula(edit, false)
})

// ---- sağlayıcılar ----
const TURLER = ["", "Text", "Method", "Function", "Constructor", "Field", "Variable", "Class", "Interface", "Module", "Property", "Unit", "Value", "Enum", "Keyword", "Snippet", "Color", "File", "Reference", "Folder", "EnumMember", "Constant", "Struct", "Event", "Operator", "TypeParameter"]
let kuruldu = false
function saglayicilar() {
  if (kuruldu) return
  kuruldu = true
  const L = monaco.languages
  /** Sunucu hazırsa ve belge onun bildiği bir dosyaysa çalışır; hata düzenleyiciyi durdurmaz. */
  const ile = (is) => async (model, ...a) => {
    if (!hazir() || !modelUri(model)) return null
    await esitle(model)
    try {
      return await is(model, ...a)
    } catch (hata) {
      console.warn("java", hata.message)
      return null
    }
  }
  const yerler = async (sonuc) => {
    const liste = [].concat(sonuc ?? []).map((s) => ({ uri: s.uri ?? s.targetUri, range: s.range ?? s.targetSelectionRange }))
    const icler = liste.filter((s) => yolaCevir(s.uri) !== undefined)
    await modelHazirla([...new Set(icler.map((s) => yolaCevir(s.uri)))].slice(0, 40))
    const cikan = icler.filter((s) => monaco.editor.getModel(adres(yolaCevir(s.uri)))).map((s) => ({ uri: adres(yolaCevir(s.uri)), range: aralik(s.range) }))
    for (const s of liste.filter((x) => x.uri.startsWith("jdt:")).slice(0, 5)) {
      const uri = monaco.Uri.parse(s.uri)
      kitaplik.set(uri.toString(), s.uri)
      if (!monaco.editor.getModel(uri)) monaco.editor.createModel((await istek("java/classFileContents", { uri: s.uri })) || "// Kaynak kodu yok", "java", uri)
      cikan.push({ uri, range: aralik(s.range) })
    }
    return cikan
  }
  const git = (method, ek = {}) => ile(async (m, p) => yerler(await istek(method, { ...belge(m), position: konumu(p), ...ek })))
  L.registerDefinitionProvider("java", { provideDefinition: git("textDocument/definition") })
  L.registerTypeDefinitionProvider("java", { provideTypeDefinition: git("textDocument/typeDefinition") })
  L.registerImplementationProvider("java", { provideImplementation: git("textDocument/implementation") })
  L.registerReferenceProvider("java", { provideReferences: git("textDocument/references", { context: { includeDeclaration: false } }) })
  L.registerHoverProvider("java", { provideHover: ile(async (m, p) => {
    const h = await istek("textDocument/hover", { ...belge(m), position: konumu(p) })
    return h && { contents: [].concat(h.contents).map((c) => ({ value: metin(c) })).filter((c) => c.value), range: h.range && aralik(h.range) }
  }) })
  L.registerSignatureHelpProvider("java", { signatureHelpTriggerCharacters: ["(", ","], provideSignatureHelp: ile(async (m, p) => {
    const s = await istek("textDocument/signatureHelp", { ...belge(m), position: konumu(p) })
    if (!s?.signatures?.length) return null
    return { value: { activeSignature: s.activeSignature ?? 0, activeParameter: s.activeParameter ?? 0, signatures: s.signatures.map((x) => ({ label: x.label, documentation: { value: metin(x.documentation) }, parameters: (x.parameters ?? []).map((y) => ({ label: y.label, documentation: { value: metin(y.documentation) } })) })) }, dispose() {} }
  }) })
  L.registerCompletionItemProvider("java", {
    triggerCharacters: [".", "@", "#"],
    provideCompletionItems: ile(async (m, p, baglam) => {
      const c = await istek("textDocument/completion", { ...belge(m), position: konumu(p), context: baglam.triggerCharacter ? { triggerKind: 2, triggerCharacter: baglam.triggerCharacter } : { triggerKind: baglam.triggerKind === 2 ? 3 : 1 } })
      const k = m.getWordUntilPosition(p)
      const varsayilan = new monaco.Range(p.lineNumber, k.startColumn, p.lineNumber, k.endColumn)
      return {
        incomplete: !!c?.isIncomplete,
        suggestions: (c?.items ?? c ?? []).map((o) => ({
          label: { label: o.label, detail: o.labelDetails?.detail, description: o.labelDetails?.description }, kind: L.CompletionItemKind[TURLER[o.kind]] ?? 0,
          insertText: o.textEdit?.newText ?? o.insertText ?? o.label, insertTextRules: o.insertTextFormat === 2 ? 4 : 0,
          range: o.textEdit?.range ? aralik(o.textEdit.range) : varsayilan, sortText: o.sortText, filterText: o.filterText, detail: o.detail, tags: o.deprecated || o.tags?.includes(1) ? [1] : [],
          additionalTextEdits: o.additionalTextEdits?.map((e) => ({ range: aralik(e.range), text: e.newText })), ham: o,
        })),
      }
    }),
    async resolveCompletionItem(o) {
      const c = await istek("completionItem/resolve", o.ham).catch(() => null)
      if (!c) return o
      return { ...o, detail: c.detail ?? o.detail, documentation: { value: metin(c.documentation) }, additionalTextEdits: c.additionalTextEdits?.map((e) => ({ range: aralik(e.range), text: e.newText })) ?? o.additionalTextEdits }
    },
  })
  const sembol = (s) => ({ name: s.name, detail: s.detail ?? "", kind: s.kind - 1, tags: [], range: aralik(s.range), selectionRange: aralik(s.selectionRange), children: (s.children ?? []).map(sembol) })
  L.registerDocumentSymbolProvider("java", { provideDocumentSymbols: ile(async (m) => ((await istek("textDocument/documentSymbol", belge(m))) ?? []).filter((s) => s.range).map(sembol)) })
  const bicim = (e) => (e ?? []).map((x) => ({ range: aralik(x.range), text: x.newText }))
  const ayar = (s) => ({ tabSize: s.tabSize, insertSpaces: s.insertSpaces })
  L.registerDocumentFormattingEditProvider("java", { provideDocumentFormattingEdits: ile(async (m, s) => bicim(await istek("textDocument/formatting", { ...belge(m), options: ayar(s) }))) })
  L.registerDocumentRangeFormattingEditProvider("java", { provideDocumentRangeFormattingEdits: ile(async (m, r, s) => bicim(await istek("textDocument/rangeFormatting", { ...belge(m), range: aralikDis(r), options: ayar(s) }))) })
  L.registerRenameProvider("java", {
    async resolveRenameLocation(m, p) {
      const k = m.getWordAtPosition(p)
      const olmaz = (neden) => ({ range: new monaco.Range(p.lineNumber, p.column, p.lineNumber, p.column), text: "", rejectReason: neden })
      if (!hazir()) return olmaz("Java projesi henüz hazır değil.")
      if (!icDosya(m.uri)) return olmaz("Kitaplık kodu değiştirilemez.")
      await esitle(m)
      const c = await istek("textDocument/prepareRename", { ...belge(m), position: konumu(p) }).catch(() => null)
      if (!c || !k) return olmaz("Bu öğe yeniden adlandırılamaz.")
      return { range: c.range ? aralik(c.range) : new monaco.Range(p.lineNumber, k.startColumn, p.lineNumber, k.endColumn), text: c.placeholder ?? k.word }
    },
    async provideRenameEdits(m, p, yeni) {
      try {
        const c = await istek("textDocument/rename", { ...belge(m), position: konumu(p), newName: yeni })
        if (!c) return { edits: [], rejectReason: "Yeniden adlandırılamadı." }
        // Değişiklik birçok dosyaya yayılabilir; yarım kalmasın diye hepsi uygulanıp kaydedilir.
        const sayi = await uygula(c, true)
        bildir(`Yeniden adlandırıldı: ${sayi} dosya güncellendi.`)
        return { edits: [] }
      } catch (hata) {
        return { edits: [], rejectReason: hata.message }
      }
    },
  })
  monaco.editor.registerCommand("kurum.javaEylem", (_, eylem) => kodEylemi(eylem))
  L.registerCodeActionProvider("java", { provideCodeActions: ile(async (m, r, baglam) => {
    const yol = icDosya(m.uri)
    if (!yol) return null
    const ilgili = (sorunlar.get(yol) ?? []).filter((s) => monaco.Range.areIntersectingOrTouching(aralik(s.range), r))
    const c = await istek("textDocument/codeAction", { ...belge(m), range: aralikDis(r), context: { diagnostics: ilgili, ...(baglam.only ? { only: [baglam.only] } : {}) } })
    // Sunucunun, istemcide özel pencere isteyen eylemleri gösterilmez.
    const uygun = (c ?? []).filter((e) => e.edit || e.data || e.command?.command === "java.apply.workspaceEdit")
    return { actions: uygun.map((e) => ({ title: e.title, kind: e.kind, isPreferred: e.isPreferred, command: { id: "kurum.javaEylem", title: e.title, arguments: [e] } })), dispose() {} }
  }) })
}

export function javaKur() {
  $("#javaDurum").onclick = sorunPenceresi
  const zamanlayici = new Map()
  kanca.acildi.push((f) => {
    if (f.sanal || !/\.java$/i.test(f.yol)) return
    javaBaslat()
    f.model.onDidChangeContent(() => {
      clearTimeout(zamanlayici.get(f.yol))
      zamanlayici.set(f.yol, setTimeout(() => !f.model.isDisposed() && esitle(f.model), 300))
    })
    if (monaco && kok) {
      esitle(f.model)
      isaretle(f.yol)
    }
  })
  kanca.kapandi.push((f) => {
    if (!gonderilen.delete(f.yol)) return
    zincir = zincir.then(() => gonder({ islem: "kapat", uri: uriYap(f.yol) })).catch(() => {})
  })
  kanca.kaydedildi.push((f) => {
    if (!gonderilen.has(f.yol)) return
    esitle(f.model)
    zincir = zincir.then(() => gonder({ islem: "kaydedildi", uri: uriYap(f.yol) })).catch(() => {})
  })
  // Kitaplık sınıfına gidince içeriği salt okunur sekmede açılır.
  kanca.kitaplik = async (uri, yer) => {
    const asil = kitaplik.get(uri.toString())
    if (asil) acSanal(uri, decodeURIComponent(asil.split("?")[0]).split("/").at(-1).replace(/\.class$/, ""), yer)
  }
}
