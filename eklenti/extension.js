// Kurum Ajan'ı VS Code içinde açar. Ayrı bir program çalıştırmaz: sunucu (sunucu/opencode.mjs) VS Code'un kendi Node'unda,
// yalnızca 127.0.0.1 üzerinde çalışır; arama ve terminal için VS Code'un kendi bileşenleri kullanılır.
const vscode = require("vscode")
const { spawn } = require("node:child_process")
const { createHash, randomBytes } = require("node:crypto")
const fs = require("node:fs")
const net = require("node:net")
const path = require("node:path")

let gunluk
let baglam
/** @type {Promise<{surec: import("node:child_process").ChildProcess, adres: string, istek: Function}> | undefined} */
let sunucu
let sekme

const bosPort = () => new Promise((coz, reddet) => {
  const s = net.createServer()
  s.once("error", reddet)
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => coz(port)) })
})

/** VS Code'un içindeki bileşenin yolu. Sürüme göre paketin içinde (asar), yanında ya da açık klasörde durur. */
function bilesen(...parcalar) {
  for (const kok of ["node_modules.asar.unpacked", "node_modules.asar", "node_modules"]) {
    const yol = path.join(vscode.env.appRoot, kok, ...parcalar)
    if (fs.existsSync(yol)) return yol
  }
}
const aramaAraci = () => bilesen("@vscode", "ripgrep-universal", "bin", `${process.platform}-${process.arch}`, "rg.exe") ?? bilesen("@vscode", "ripgrep", "bin", "rg.exe")

/** Sunucu API anahtarını buradan okur ve yazar; anahtar VS Code'un gizli kasasında durur. */
async function kasa(surec, ileti) {
  if (typeof ileti?.kasa !== "number" || typeof ileti.id !== "string") return
  const ad = `llm:${ileti.id}`
  let deger
  try {
    if (ileti.yaz === undefined) deger = await baglam.secrets.get(ad)
    else if (ileti.yaz === null) await baglam.secrets.delete(ad)
    else await baglam.secrets.store(ad, ileti.yaz)
  } catch (hata) {
    gunluk.appendLine(`Gizli kasa: ${hata.message}`)
  }
  if (surec.connected) surec.send({ kasa: ileti.kasa, deger })
}

async function baslat() {
  const [ana, ara] = process.versions.node.split(".").map(Number)
  if (ana < 22 || (ana === 22 && ara < 15)) throw new Error(`Bu VS Code çok eski (Node ${process.versions.node}). VS Code 1.101 veya yenisi gerekir.`)
  const veri = path.join(baglam.globalStorageUri.fsPath, "veri")
  fs.mkdirSync(veri, { recursive: true })
  const port = await bosPort()
  const parola = randomBytes(24).toString("base64url")
  const klasor = vscode.workspace.workspaceFolders?.find((k) => k.uri.scheme === "file")?.uri.fsPath
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1", KURUM_KASA: "vscode", KURUM_VERI: veri, OPENCODE_PASSWORD: parola }
  for (const ad of ["NODE_OPTIONS", "ELECTRON_NO_ASAR", "VSCODE_IPC_HOOK_CLI"]) delete env[ad]
  for (const [ad, yol] of Object.entries({
    OPENCODE_RIPGREP_PATH: aramaAraci(),
    OPENCODE_NODE_PTY_PATH: bilesen("node-pty", "lib", "index.js"),
    OPENCODE_PARCEL_WATCHER_PATH: bilesen("@parcel", "watcher", "build", "Release", "watcher.node"),
  })) if (yol) env[ad] = yol
  // --use-system-ca: kurumun kök sertifikası Windows deposundan okunur.
  const surec = spawn(process.execPath, ["--use-system-ca", "--disable-warning=ExperimentalWarning", path.join(baglam.extensionPath, "sunucu", "opencode.mjs"), "serve", "--port", String(port)], {
    env, cwd: klasor ?? veri, windowsHide: true, stdio: ["ignore", "pipe", "pipe", "ipc"],
  })
  let son = ""
  const yaz = (parca) => { son = (son + parca).slice(-4000); gunluk.append(String(parca)) }
  surec.stdout.on("data", yaz)
  surec.stderr.on("data", yaz)
  surec.on("message", (ileti) => kasa(surec, ileti))
  let bitti
  surec.once("error", (hata) => { bitti = hata.message })
  surec.once("exit", (kod) => {
    bitti ??= `çıkış kodu ${kod}`
    gunluk.appendLine(`\nSunucu kapandı (${bitti}).`)
    sunucu = undefined
    if (sekme) sekme.webview.html = sayfa(`<h2>Kurum Ajan durdu</h2><p>Sohbetleriniz duruyor. Komut paletinden <b>Kurum Ajan: Yeniden başlat</b>'ı çalıştırın.</p><pre>${kacis(son.slice(-1200))}</pre>`)
  })
  const adres = `http://127.0.0.1:${port}`
  const basliklar = { authorization: `Basic ${Buffer.from(`opencode:${parola}`).toString("base64")}`, "content-type": "application/json" }
  const istek = async (yontem, yol, govde) => {
    const yanit = await fetch(adres + yol, { method: yontem, headers: basliklar, body: govde && JSON.stringify(govde), signal: AbortSignal.timeout(15000) })
    if (!yanit.ok) throw new Error(`${yol}: HTTP ${yanit.status}`)
    return yanit.json()
  }
  for (const bitis = Date.now() + 90_000; ;) {
    if (bitti) throw new Error(`Sunucu başlamadı (${bitti}). ${son.slice(-600)}`)
    if (await istek("GET", "/api/info").then(() => true, () => false)) break
    if (Date.now() > bitis) { surec.kill(); throw new Error("Sunucu 90 saniyede açılmadı.") }
    await new Promise((r) => setTimeout(r, 200))
  }
  // Ajan, VS Code'da açık olan projede başlar.
  if (klasor) await istek("PUT", "/api/kurum/ayar", { son: { klasor } })
  return { surec, adres, istek }
}

const kacis = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
/** Arayüz çerçevede çalışır; VS Code'a yalnızca "haber ver" iletisi geçirir, geriye de "şu sohbeti aç" iletisi alır. */
const kopru = (adres) => `const vs = acquireVsCodeApi(), cerceve = document.querySelector("iframe"), adres = ${JSON.stringify(adres)}
addEventListener("message", (e) => {
  if (e.source === cerceve.contentWindow) { if (e.origin === adres && e.data?.kurum === "haber") vs.postMessage(e.data) }
  else if (e.data?.kurum === "ac") cerceve.contentWindow.postMessage(e.data, adres)
})`
const sayfa = (govde, cerceve = "'none'", betik = "") => `<!doctype html><html lang="tr"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; frame-src ${cerceve}${betik ? `; script-src 'sha256-${createHash("sha256").update(betik).digest("base64")}'` : ""}">
<style>html,body{height:100%;margin:0;padding:0}iframe{border:0;width:100%;height:100%;display:block}.m{padding:24px;max-width:720px}pre{white-space:pre-wrap}</style></head>
<body>${cerceve === "'none'" ? `<div class="m">${govde}</div>` : govde}${betik ? `<script>${betik}</script>` : ""}</body></html>`

async function goster(panel) {
  sekme = panel
  panel.iconPath = vscode.Uri.joinPath(baglam.extensionUri, "simge.svg")
  if (sekmeler.has(panel)) return doldur(panel)
  sekmeler.add(panel)
  panel.onDidDispose(() => { if (sekme === panel) sekme = undefined })
  // Uzun iş bitince ya da ajan onay beklerken; sekme önünüzdeyse arayüz bunu hiç göndermez.
  panel.webview.onDidReceiveMessage(async (ileti) => {
    if (ileti?.kurum !== "haber") return
    if ((await vscode.window.showInformationMessage(`${String(ileti.baslik).slice(0, 80)}: ${String(ileti.metin).slice(0, 300)}`, "Aç")) !== "Aç") return
    panel.reveal()
    await panel.webview.postMessage({ kurum: "ac", hedef: String(ileti.hedef) })
  })
  return doldur(panel)
}
const sekmeler = new WeakSet()
async function doldur(panel) {
  panel.webview.html = sayfa("<h2>Kurum Ajan açılıyor…</h2>")
  try {
    const s = await (sunucu ??= baslat())
    const { kod } = await s.istek("POST", "/api/kurum/kod", {})
    panel.webview.html = sayfa(`<iframe src="${s.adres}/#kod=${kod}" allow="clipboard-read; clipboard-write"></iframe>`, s.adres, kopru(s.adres))
  } catch (hata) {
    sunucu = undefined
    gunluk.appendLine(hata.stack ?? String(hata))
    panel.webview.html = sayfa(`<h2>Kurum Ajan başlatılamadı</h2><p>${kacis(hata.message)}</p><p>Ayrıntı: komut paletinde <b>Kurum Ajan: Günlüğü göster</b>.</p>`)
  }
}

const SECENEK = { enableScripts: true, retainContextWhenHidden: true }
function ac() {
  if (sekme) return sekme.reveal()
  return goster(vscode.window.createWebviewPanel("kurumAjan", "Kurum Ajan", vscode.ViewColumn.Active, SECENEK))
}

exports.activate = (b) => {
  baglam = b
  gunluk = vscode.window.createOutputChannel("Kurum Ajan")
  b.subscriptions.push(
    gunluk,
    vscode.commands.registerCommand("kurumAjan.ac", ac),
    vscode.commands.registerCommand("kurumAjan.gunluk", () => gunluk.show()),
    vscode.commands.registerCommand("kurumAjan.yenidenBaslat", async () => {
      const eski = await sunucu?.catch(() => undefined)
      if (eski) { const kapandi = new Promise((r) => eski.surec.once("exit", r)); eski.surec.kill(); await kapandi }
      sunucu = undefined
      return sekme ? goster(sekme) : ac()
    }),
    vscode.window.registerTreeDataProvider("kurumAjan.giris", { getChildren: () => [], getTreeItem: (x) => x }),
    // VS Code yeniden açılınca sekme de geri gelir.
    vscode.window.registerWebviewPanelSerializer("kurumAjan", { deserializeWebviewPanel: async (panel) => { panel.webview.options = SECENEK; await goster(panel) } }),
  )
  // Testler ve başka eklentiler için: sunucunun adresi.
  return { sunucu: () => sunucu }
}
exports.deactivate = async () => { (await sunucu?.catch(() => undefined))?.surec.kill() }
