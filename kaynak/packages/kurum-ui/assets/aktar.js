// Sohbeti Jira'ya, maile ya da dosyaya aktarır. Parola ve anahtarlar sunucuda gizlenir; araçların çıktıları hiç eklenmez.
import { $, api, bildir, d, dene, doldur, el, markdown } from "./ortak.js"

let islev = {}
/** app.js verir: aracAdi (aracın görünen adı), ozet (çağrının tek satırlık özeti). */
export const aktarKur = (v) => (islev = v)

const KAPSAM = [["son", "Son yanıt"], ["soru", "Sorular ve yanıtlar"], ["hepsi", "Yanıtlar ve yapılan işlemler"]]
const BICIM = [["jira", "Jira"], ["zengin", "Word ve Outlook"], ["md", "Markdown"], ["duz", "Düz metin"]]
const secim = { kapsam: "son", bicim: "jira" }

// ---- sohbetten Markdown ----

async function mesajlar(id) {
  const hepsi = []
  let yol = `/api/session/${id}/message?limit=200&order=desc`
  for (let i = 0; yol && i < 50; i++) {
    const c = await api("GET", yol)
    hepsi.push(...c.data)
    yol = c.data.length && c.cursor?.next ? `/api/session/${id}/message?limit=200&cursor=${encodeURIComponent(c.cursor.next)}` : null
  }
  return hepsi.reverse()
}

/** Her soru ve ona kadarki yanıtlar bir tur sayılır. */
function turlar(liste) {
  const sonuc = []
  for (const m of liste) {
    if (m.type === "user") sonuc.push({ soru: (m.text ?? "").replace(/\[Görsel: [^\]]+\]/g, "").trim(), parcalar: [] })
    else if (m.type === "assistant") {
      if (!sonuc.length) sonuc.push({ soru: "", parcalar: [] })
      sonuc.at(-1).parcalar.push(...m.content.filter((p) => (p.type === "text" && p.text.trim()) || p.type === "tool"))
    }
  }
  return sonuc
}
const sonYazi = (t) => t.parcalar.filter((p) => p.type === "text").at(-1)?.text.trim() ?? ""

async function hazirla(kapsam) {
  const oturum = d.oturumlar.find((o) => o.id === d.secili)
  const t = turlar(await mesajlar(d.secili))
  if (kapsam === "son") return sonYazi(t.findLast((x) => sonYazi(x)) ?? { parcalar: [] })
  const bolumler = [`# ${oturum?.title || "Sohbet"}`, `${new Date().toLocaleDateString("tr-TR")}, ${d.klasor.split(/[\\/]/).filter(Boolean).at(-1)} projesi`]
  for (const x of t) {
    if (x.soru) bolumler.push("## Soru", x.soru)
    if (kapsam === "soru") {
      if (sonYazi(x)) bolumler.push("## Yanıt", sonYazi(x))
      continue
    }
    if (x.parcalar.length) bolumler.push("## Yanıt")
    let islemler = []
    const bosalt = () => { if (islemler.length) bolumler.push(islemler.join("\n")); islemler = [] }
    for (const p of x.parcalar) {
      if (p.type === "text") { bosalt(); bolumler.push(p.text.trim()); continue }
      const girdi = typeof p.state.input === "object" && p.state.input ? p.state.input : {}
      const ne = islev.ozet(girdi).split("\n")[0].replace(/`/g, "'").slice(0, 160)
      islemler.push(`- ${islev.aracAdi(p.name)}${ne ? `: \`${ne}\`` : ""}${p.state.status === "error" ? " (hata)" : ""}`)
    }
    bosalt()
  }
  if (kapsam === "hepsi") {
    const degisen = await api("GET", `/api/kurum/degisiklikler?klasor=${encodeURIComponent(d.klasor)}&oturum=${d.secili}`).catch(() => [])
    if (degisen.length) bolumler.push("## Değişen dosyalar", degisen.map((f) => `- \`${f.file}\` (+${f.additions} −${f.deletions})`).join("\n"))
  }
  return bolumler.join("\n\n")
}

// ---- Markdown'dan Jira işaretlerine ----

/** Jira'nın tanıdığı diller; tanımadığı dil adı sayfada hata gösterir. */
const DIL = { java: "java", js: "javascript", javascript: "javascript", jsx: "javascript", ts: "javascript", tsx: "javascript", typescript: "javascript", json: "javascript", sql: "sql", plsql: "sql", xml: "xml", html: "html", css: "css", sh: "bash", bash: "bash", python: "python", py: "python", groovy: "groovy", c: "c", cpp: "c++", csharp: "c#", cs: "c#" }
function jiraSatiri(s) {
  const sakli = []
  const sakla = (x) => `\u0000${sakli.push(x) - 1}\u0000`
  return s
    .replace(/`([^`]+)`/g, (_, k) => sakla(`{{${k.replace(/[{}[\]|*_]/g, "\\$&")}}}`))
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_, ad, adres) => sakla(`[${ad.replace(/[|[\]]/g, " ")}|${adres}]`))
    .replace(/[{[]/g, "\\$&")
    .replace(/\*\*([^*]+)\*\*/g, "\u0001$1\u0001")
    .replace(/(^|\s)\*([^*\s][^*]*)\*(?=\s|[.,;:!?)]|$)/g, "$1_$2_")
    .replace(/\u0001/g, "*")
    .replace(/\u0000(\d+)\u0000/g, (_, i) => sakli[i])
}
export function jira(md) {
  const satirlar = md.replace(/\r/g, "").split("\n")
  const cikti = []
  let duzeyler = []
  for (let i = 0; i < satirlar.length; i++) {
    const s = satirlar[i]
    const cit = /^\s*(```+|~~~+)\s*([\w#+-]*)/.exec(s)
    if (cit) {
      const govde = []
      while (++i < satirlar.length && !satirlar[i].trim().startsWith(cit[1])) govde.push(satirlar[i])
      const dil = DIL[cit[2].toLowerCase()]
      const ad = dil ? "code" : "noformat"
      cikti.push(dil ? `{code:${dil}}` : "{noformat}", govde.join("\n").replaceAll(`{${ad}}`, `{ ${ad}}`), `{${ad}}`)
      continue
    }
    const madde = /^(\s*)([-*+]|\d+[.)])\s+(.*)/.exec(s)
    if (madde) {
      const girinti = madde[1].replace(/\t/g, "    ").length
      duzeyler = duzeyler.filter((x) => x.girinti < girinti)
      duzeyler.push({ girinti, im: /\d/.test(madde[2]) ? "#" : "*" })
      cikti.push(`${duzeyler.map((x) => x.im).join("")} ${jiraSatiri(madde[3].replace(/^\[ \]/, "☐").replace(/^\[[xX]\]/, "☑"))}`)
      continue
    }
    if (s.trim() && !/^\s/.test(s)) duzeyler = []
    const baslik = /^(#{1,6})\s+(.*)/.exec(s)
    if (baslik) cikti.push(`h${baslik[1].length}. ${jiraSatiri(baslik[2])}`)
    else if (/^\s*\|.*\|\s*$/.test(s)) {
      if (/^\s*\|[\s:|-]+\|\s*$/.test(s)) continue
      const ust = /^\s*\|[\s:|-]+\|\s*$/.test(satirlar[i + 1] ?? "") ? "||" : "|"
      cikti.push(ust + s.trim().replace(/^\||\|$/g, "").split("|").map((h) => jiraSatiri(h.trim()) || " ").join(ust) + ust)
    } else if (/^\s*>/.test(s)) {
      const govde = [s]
      while (/^\s*>/.test(satirlar[i + 1] ?? "")) govde.push(satirlar[++i])
      cikti.push("{quote}", ...govde.map((x) => jiraSatiri(x.replace(/^\s*>\s?/, ""))), "{quote}")
    } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(s)) cikti.push("----")
    else cikti.push(jiraSatiri(s))
  }
  return cikti.join("\n")
}

const duz = (md) => md.replace(/^\s*(```+|~~~+).*$/gm, "").replace(/^#{1,6}\s+/gm, "").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\n{3,}/g, "\n\n").trim()

/** Word ve Outlook stil dosyasını almaz; biçim her öğenin üstüne yazılır. */
function zengin(md) {
  const kutu = document.createElement("template")
  kutu.innerHTML = markdown(md)
  const bicim = (secici, stil) => kutu.content.querySelectorAll(secici).forEach((x) => x.setAttribute("style", stil))
  bicim("code", "font-family:Consolas,monospace;font-size:10pt")
  bicim("pre", "font-family:Consolas,monospace;font-size:10pt;background:#f3f5f5;border:1px solid #d9dfdf;padding:8px;white-space:pre-wrap")
  bicim("table", "border-collapse:collapse")
  bicim("th,td", "border:1px solid #c5cdcd;padding:4px 8px;text-align:left;vertical-align:top")
  return `<div style="font-family:'Segoe UI',Arial,sans-serif;font-size:10.5pt">${kutu.innerHTML}</div>`
}

/** Pano izni gerekmez ve VS Code sekmesinde de çalışır. */
function kopyala(metin, html) {
  const yaz = (e) => {
    e.preventDefault()
    e.stopImmediatePropagation()
    e.clipboardData.setData("text/plain", metin)
    if (html) e.clipboardData.setData("text/html", html)
  }
  addEventListener("copy", yaz, { capture: true, once: true })
  const oldu = document.execCommand("copy")
  removeEventListener("copy", yaz, { capture: true })
  if (!oldu) throw new Error("Kopyalanamadı; metni seçip Ctrl+C'ye basın.")
}

// ---- pencere ----

export const aktarAc = dene(async () => {
  if (!d.secili) return
  const kutu = $("#klasor")
  const onizleme = el("div", { class: "onizleme" })
  const not = el("small", {})
  let sonuc = { metin: "", html: undefined }
  let sira = 0
  const yenile = dene(async () => {
    const no = ++sira
    const md = await hazirla(secim.kapsam)
    const { metin, sayi } = await api("POST", "/api/kurum/disa-aktar", { metin: md })
    // Seçim bu arada değiştiyse geç gelen eski yanıt yenisinin üstüne yazılmaz.
    if (no !== sira) return
    not.textContent = `${sayi ? `${sayi} yerde parola ya da anahtar **** ile gizlendi. ` : ""}Araçların çıktıları eklenmez. Göndermeden önce metni okuyun.`
    const html = secim.bicim === "zengin" ? zengin(metin) : undefined
    sonuc = { metin: secim.bicim === "jira" ? jira(metin) : secim.bicim === "md" ? metin : duz(metin), html }
    doldur(onizleme, html ? el("div", { class: "metin", html: markdown(metin) }) : el("textarea", { readOnly: true, "aria-label": "Aktarılacak metin", value: sonuc.metin }))
  })
  const sec = (ad, etiket, liste) => el("label", {}, etiket, el("select", { onchange: (e) => { secim[ad] = e.target.value; yenile() } }, liste.map(([v, t]) => el("option", { value: v, selected: v === secim[ad] }, t))))
  const kaydet = dene(async () => {
    const html = sonuc.html && `<!doctype html><html lang="tr"><meta charset="utf-8"><title>Sohbet</title><body>${sonuc.html}</body></html>`
    const { dosya } = await api("POST", "/api/kurum/disa-aktar", { ad: d.oturumlar.find((o) => o.id === d.secili)?.title ?? "sohbet", uzanti: html ? "html" : secim.bicim === "md" ? "md" : "txt", metin: html || sonuc.metin })
    not.textContent = `Kaydedildi: ${dosya}`
  })
  doldur(kutu, el("h2", {}, "Sohbeti dışa aktar"),
    el("div", { class: "secimler" }, sec("kapsam", "Ne aktarılsın?", KAPSAM), sec("bicim", "Nereye?", BICIM)),
    onizleme, not,
    el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }),
      el("button", { onclick: () => kutu.close() }, "Kapat"),
      el("button", { onclick: kaydet }, "Dosyaya kaydet"),
      el("button", { class: "ana", onclick: dene(async () => { kopyala(sonuc.metin, sonuc.html); bildir("Kopyalandı.") }) }, "Kopyala")))
  kutu.classList.add("genisPencere")
  kutu.addEventListener("close", () => kutu.classList.remove("genisPencere"), { once: true })
  await yenile()
  kutu.showModal()
})
