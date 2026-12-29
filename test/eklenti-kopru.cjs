// VS Code eklentisinin bildirim köprüsü, VS Code penceresi açmadan: sahte "vscode" modülü ve görünmez Edge.
//   KURUM_MJS=<...>/opencode.mjs node eklenti-kopru.cjs
const fs = require("fs"), http = require("http"), Module = require("module"), os = require("os"), path = require("path")
const K = fs.mkdtempSync(path.join(os.tmpdir(), "kurum-kopru-")), PROJE = path.join(K, "proje"), sl = (ms) => new Promise((r) => setTimeout(r, ms)), J = JSON.stringify
let hata = 0, edge
const ok = (n, c, x = "") => { console.log(c ? "  ✓" : "  ✗ HATA", n, c ? "" : (J(x) ?? "").slice(0, 800)); if (!c) hata++ }
fs.mkdirSync(PROJE); fs.mkdirSync(path.join(K, "eklenti/sunucu"), { recursive: true }); fs.copyFileSync(path.join(__dirname, "../eklenti/extension.js"), path.join(K, "eklenti/extension.js"))
fs.writeFileSync(path.join(K, "eklenti/sunucu/opencode.mjs"), `import(${J("file:///" + process.env.KURUM_MJS.replace(/\\/g, "/"))})`)
let gunluk = ""
const bildirim = [], gonderilen = [], acilan = []; let dinleyen, komutlar = {}
const panel = { webview: { html: "", onDidReceiveMessage: (f) => (dinleyen = f), postMessage: async (m) => gonderilen.push(m) }, onDidDispose() {}, reveal: () => acilan.push(1) }
const vscode = { env: { appRoot: K }, Uri: { joinPath: () => ({}) }, ViewColumn: { Active: 1 }, workspace: { workspaceFolders: [{ uri: { scheme: "file", fsPath: PROJE } }] },
  window: { createOutputChannel: () => ({ append: (x) => (gunluk += x), appendLine: (x) => (gunluk += x + "\n"), show() {} }), createWebviewPanel: () => panel, registerTreeDataProvider() {}, registerWebviewPanelSerializer() {}, showInformationMessage: async (m, d) => (bildirim.push([m, d]), d) }, commands: { registerCommand: (ad, f) => (komutlar[ad] = f) } }
// Arama ve dosya izleme VS Code'un kendi bileşenleridir; düz Node asar içini okuyamadığı için terminal yerine tgz'deki vekili kullanılır.
const KOD = process.env.KURUM_VSCODE || path.join(process.env.LOCALAPPDATA, "Programs/Microsoft VS Code"), KOK = fs.readdirSync(KOD).map((x) => path.join(KOD, x, "resources/app")).concat(path.join(KOD, "resources/app")).filter((x) => fs.existsSync(x))[0]
Object.assign(process.env, { OPENCODE_NODE_PTY_PATH: path.join(__dirname, "../npm/terminal-yok.cjs"), OPENCODE_RIPGREP_PATH: path.join(KOK, "node_modules.asar.unpacked/@vscode/ripgrep-universal/bin/win32-x64/rg.exe"), OPENCODE_PARCEL_WATCHER_PATH: path.join(KOK, "node_modules.asar.unpacked/@parcel/watcher/build/Release/watcher.node") })
const yukle = Module._load; Module._load = (ad, ...a) => (ad === "vscode" ? vscode : yukle(ad, ...a))
// Eklentinin "VS Code çok eski" denetimi bu bilgisayarın Node'unda da geçer; sunucu VS Code yerine Node ile çalışır.
const ek = require(path.join(K, "eklenti/extension.js")).activate({ subscriptions: [], globalStorageUri: { fsPath: path.join(K, "genel") }, extensionPath: path.join(K, "eklenti"), extensionUri: {}, secrets: { get: async () => {}, store: async () => {}, delete: async () => {} } })
let S, sayfa
const LLM = http.createServer((q, r) => { let b = ""; q.on("data", (c) => (b += c)).on("end", () => { if (q.url.endsWith("/models")) return r.end('{"data":[{"id":"m"}]}'); const G = JSON.parse(b); r.setHeader("content-type", "text/event-stream"); const y = (d, f = null) => r.write("data: " + J({ choices: [{ index: 0, delta: d, finish_reason: f }] }) + "\n\n"); if (G.tools && !G.messages.some((m) => m.role === "tool")) { y({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "shell", arguments: J({ command: "echo x", description: "d" }) } }] }); y({}, "tool_calls") } else { y({ content: "Tamam" }); y({}, "stop") } r.end("data: [DONE]\n\n") }) }).listen(9570, "127.0.0.1")
const bitir = () => { edge?.kapat(); S?.surec.kill(); LLM.close(); sayfa?.close(); setTimeout(() => { try { fs.rmSync(K, { recursive: true, force: true, maxRetries: 5 }) } catch {} console.log(hata ? `${hata} HATA` : "EKLENTİ KÖPRÜSÜ: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0) }, 800) }
setTimeout(() => { console.log("süre doldu"); hata++; bitir() }, 100000).unref()
;(async () => {
  await komutlar["kurumAjan.ac"](); S = await ek.sunucu(); if (!S) { console.log("  eklenti günlüğü:", gunluk.slice(-1500), panel.webview.html.replace(/<[^>]+>/g, " ").slice(-600)); throw new Error("sunucu başlamadı") } ok("sekme arayüzü açtı", panel.webview.html.includes(`<iframe src="${S.adres}/#kod=`), panel.webview.html)
  await S.istek("PUT", "/api/kurum/llm", { id: "m", name: "M", baseURL: "http://127.0.0.1:9570/v1", model: "m", modelName: "M", context: 32000, output: 2000, tools: true, key: "k" }); await S.istek("PUT", "/api/kurum/izin", { mode: "duzenle" })
  const oturum = (await S.istek("POST", "/api/session", { agent: "build", model: { providerID: "m", id: "m" }, title: "Limit işi", location: { directory: PROJE } })).data.id
  sayfa = http.createServer((q, r) => { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(q.url === "/kopru" ? panel.webview.html : "<p>bos") }).listen(4971, "127.0.0.1")
  edge = await require("./gizli-edge.cjs").ac("http://127.0.0.1:4971/bos", "yok", PROJE); await edge.cdp("Page.addScriptToEvaluateOnNewDocument", { source: "if(self===top){window.gelen=[];window.acquireVsCodeApi=()=>({postMessage:(m)=>gelen.push(m)})}" }); await edge.cdp("Page.navigate", { url: "http://127.0.0.1:4971/kopru" }); await sl(2500)
  ok("köprü betiği güvenlik kuralına takılmadı", edge.hatalar.length === 0, edge.hatalar)
  await edge.js('window.postMessage({kurum:"haber",baslik:"x",metin:"y",hedef:"z"},"*")'); await sl(300); ok("çerçeve dışından gelen ileti geçmedi", (await edge.js("return gelen.length")) === 0)
  await S.istek("POST", `/api/session/${oturum}/prompt`, { text: "çalıştır" }); ok("onay isteği VS Code'a ulaştı", await edge.bekle('gelen.some((m)=>m.kurum==="haber"&&m.baslik==="Ajan onayınızı bekliyor")', 20), await edge.js("return gelen"))
  const m = (await edge.js("return gelen"))[0]; await dinleyen({ kurum: "baska" }); await dinleyen(m); ok("VS Code bildirimi çıktı", bildirim.length === 1 && /Ajan onayınızı bekliyor: Limit işi: bir komut çalıştırmak istiyor/.test(bildirim[0][0]) && acilan.length === 1, bildirim); ok("\"Aç\" sohbetin kimliğini geri gönderdi", gonderilen[0]?.kurum === "ac" && gonderilen[0].hedef === oturum, gonderilen)
  await edge.js(`window.postMessage(${J(gonderilen[0])},"*")`); let son; for (let i = 0; i < 30 && son !== oturum; i++) { son = (await S.istek("GET", "/api/kurum/durum")).ayar.son.oturum; await sl(200) } ok("arayüz o sohbeti açtı", son === oturum, son)
  bitir()
})().catch((e) => { console.log("istisna", e); hata++; bitir() })
