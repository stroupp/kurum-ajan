// Alt bölümdeki terminal. Sekmeler sunucuda yaşar: sayfa yenilense de çalışan komut ve çıktısı kaybolmaz.
import { $, api, bildir, d, dene, el, konum } from "./ortak.js"
import { acik, goster, yenileSonra } from "./ide.js"

const uclar = new Map()
let etkin
let modul
const koyu = matchMedia("(prefers-color-scheme: dark)")
const tema = () => (koyu.matches ? { background: "#131819", foreground: "#e5ebeb", cursor: "#4fb3bb", selectionBackground: "#4fb3bb55" } : { background: "#ffffff", foreground: "#172022", cursor: "#0f5c63", selectionBackground: "#0f5c6333", yellow: "#8a5a00", brightYellow: "#8a5a00", white: "#5c6a6d", brightWhite: "#172022" })
koyu.addEventListener("change", () => uclar.forEach((u) => (u.term.options.theme = tema())))

const gorunur = () => $("#terminal")?.hidden === false

async function baglan(pty) {
  modul ??= await import("./uc/duzenleyici.js")
  if (uclar.has(pty.id)) return uclar.get(pty.id)
  const kutu = el("div", { class: "uc" })
  $("#uclar").append(kutu)
  const term = new modul.Terminal({ fontFamily: 'Consolas, "Cascadia Mono", monospace', fontSize: 13, theme: tema(), scrollback: 5000, cursorBlink: true })
  const sigdir = new modul.FitAddon()
  term.loadAddon(sigdir)
  term.open(kutu)
  const u = { id: pty.id, ad: pty.title, term, kutu, sigdir, bitti: false, imlec: 0 }
  uclar.set(pty.id, u)
  term.onData((veri) => u.soket?.readyState === WebSocket.OPEN && u.soket.send(veri))
  term.onResize(({ rows, cols }) => api("PUT", `/api/pty/${u.id}?${konum()}`, { size: { rows, cols } }).catch(() => {}))
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== "keydown" || !e.ctrlKey) return true
    // Ctrl+C seçim varsa kopyalar, yoksa komutu keser. Ctrl+V yapıştırmayı tarayıcı yapar.
    if (e.key === "c" && term.hasSelection()) {
      navigator.clipboard.writeText(term.getSelection())
      term.clearSelection()
      return false
    }
    return e.key !== "v" && e.code !== "Backquote"
  })
  await soketAc(u)
  return u
}

async function soketAc(u) {
  const yanit = await fetch(`/api/pty/${u.id}/connect-token?${konum()}`, { method: "POST", headers: { authorization: `Basic ${sessionStorage.getItem("kurum-token")}`, "x-opencode-ticket": "1" } })
  if (!yanit.ok) return bitir(u)
  const { data } = await yanit.json()
  const soket = new WebSocket(`${location.origin.replace("http", "ws")}/api/pty/${u.id}/connect?ticket=${encodeURIComponent(data.ticket)}&cursor=${u.imlec}&${konum()}`)
  soket.binaryType = "arraybuffer"
  u.soket = soket
  soket.onmessage = ({ data: veri }) => {
    if (typeof veri !== "string") {
      const b = new Uint8Array(veri)
      // İlk baytı 0 olan çerçeve veri değil, konum bilgisidir.
      if (b[0] === 0) u.imlec = JSON.parse(new TextDecoder().decode(b.subarray(1))).cursor ?? u.imlec
      else u.term.write(b)
      return
    }
    u.imlec += veri.length
    u.term.write(veri)
    if (/[\r\n]/.test(veri)) yenileSonra(1200)
  }
  soket.onclose = (e) => {
    if (u.soket !== soket || u.kapandi) return
    if (e.code === 1000 || e.code === 4404) return bitir(u)
    setTimeout(() => !u.kapandi && soketAc(u).catch(() => {}), 1500)
  }
}

function bitir(u) {
  if (u.bitti || u.kapandi) return
  u.bitti = true
  u.term.write("\r\n\x1b[2m[Terminal kapandı]\x1b[0m\r\n")
  ciz()
}

function sec(u) {
  etkin = u
  for (const x of uclar.values()) x.kutu.hidden = x !== u
  ciz()
  if (!u) return
  u.sigdir.fit()
  u.term.focus()
}

const kapat = dene(async (u) => {
  u.kapandi = true
  uclar.delete(u.id)
  u.soket?.close()
  u.term.dispose()
  u.kutu.remove()
  api("DELETE", `/api/pty/${u.id}?${konum()}`).catch(() => {})
  if (uclar.size) sec([...uclar.values()].at(-1))
  else terminalGoster(false)
})

const yeni = dene(async () => {
  const { data } = await api("POST", `/api/pty?${konum()}`, { cwd: d.klasor, title: `Terminal ${uclar.size + 1}` })
  sec(await baglan(data))
})

function ciz() {
  $("#ucSekmeler").replaceChildren(
    ...[...uclar.values()].map((u) => el("div", { class: "sekme", role: "tab", "aria-selected": String(u === etkin) },
      el("button", { class: "ac", onclick: () => sec(u) }, u.bitti ? `${u.ad} (bitti)` : u.ad),
      el("button", { class: "kapat", "aria-label": `${u.ad} sekmesini kapat`, onclick: () => kapat(u) }, "×"))),
    el("button", { class: "simge", title: "Yeni terminal", "aria-label": "Yeni terminal", onclick: yeni }, "+"),
    el("span", { class: "bosluk" }),
    el("button", { class: "simge", title: "Terminali gizle", "aria-label": "Terminali gizle", onclick: () => terminalGoster(false) }, "⌄"))
}

export const terminalGoster = dene(async (goster_) => {
  if (goster_ && d.durum?.terminal === false) return bildir("Terminal paneli npm kurulumunda yok.")
  if (goster_ && !d.klasor) throw new Error("Önce bir proje klasörü seçin.")
  $("#terminal").hidden = $("#tutamacTerminal").hidden = !goster_
  $("#terminalDugme").setAttribute("aria-pressed", String(goster_))
  localStorage.setItem("kurum-terminal", goster_ ? "1" : "0")
  if (!goster_) return
  if (!acik()) goster(true)
  if (!uclar.size) {
    // Açık kalmış terminaller önce geri bağlanır.
    const { data } = await api("GET", `/api/pty?${konum()}`)
    for (const p of data.filter((x) => x.status === "running")) await baglan(p)
  }
  if (uclar.size) sec(etkin ?? [...uclar.values()].at(-1))
  else await yeni()
})

/** Proje değişince eski projenin terminalleri görünümden çıkar, sunucuda çalışmayı sürdürür. */
export function terminalBirak() {
  for (const u of uclar.values()) {
    u.kapandi = true
    u.soket?.close()
    u.term.dispose()
    u.kutu.remove()
  }
  uclar.clear()
  etkin = undefined
  $("#terminal").hidden = $("#tutamacTerminal").hidden = true
  $("#terminalDugme").setAttribute("aria-pressed", "false")
}

/** Uygulama açılırken terminal açık bırakıldıysa geri getirir. */
export const terminalHatirla = () => acik() && localStorage.getItem("kurum-terminal") === "1" && terminalGoster(true)

export function terminalKur() {
  $("#terminalDugme").onclick = () => terminalGoster(!gorunur() || !acik())
  new ResizeObserver(() => gorunur() && etkin?.kutu.offsetWidth && etkin.sigdir.fit()).observe($("#uclar"))
  addEventListener("keydown", (e) => {
    if (!e.ctrlKey || (e.code !== "Backquote" && e.key !== '"')) return
    e.preventDefault()
    terminalGoster(!gorunur() || !acik())
  }, true)
}
