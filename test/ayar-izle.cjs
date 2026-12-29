// Program açıkken değişen ayar yeniden başlatmadan geçerli olur (npm paketinde klasör izleyicisi Node'un kendisidir).
//   node -r ./npm-kip.cjs ayar-izle.cjs
const { spawn, spawnSync } = require("child_process"), http = require("http"), path = require("path"), fs = require("fs"), os = require("os")
const K = fs.mkdtempSync(path.join(os.tmpdir(), "kurum-ayar-")), PR = path.join(K, "proje"), V = path.join(K, "veri"); fs.mkdirSync(PR)
let hata = 0; const ok = (n, c, x = "") => { console.log(c ? "  ✓" : "  ✗ HATA", n, c ? "" : JSON.stringify(x)); if (!c) hata++ }
const LLM = http.createServer((q, r) => r.end('{"data":[{"id":"m","max_model_len":262144}]}')).listen(9581, "127.0.0.1"), sl = (ms) => new Promise((r) => setTimeout(r, ms))
const srv = spawn(path.join(__dirname, "../paket/kurum-ajan.exe"), ["serve", "--port", "4981"], { env: { ...process.env, OPENCODE_PASSWORD: "p", KURUM_VERI: V }, cwd: K, windowsHide: true, stdio: "ignore" })
const H = { authorization: "Basic " + Buffer.from("opencode:p").toString("base64"), "content-type": "application/json" }, api = async (m, u, b) => { const r = await fetch("http://127.0.0.1:4981" + u, { method: m, headers: H, body: b && JSON.stringify(b) }); const t = await r.text(); try { return JSON.parse(t) } catch { return t } }
const L = (context) => ({ id: "g", name: "G", baseURL: "http://127.0.0.1:9581/v1", model: "m", modelName: "M", context, output: 8000, tools: true })
;(async () => {
  for (let i = 0; i < 150; i++) { try { await api("GET", "/api/info"); break } catch { await sl(200) } }
  const loc = "location[directory]=" + encodeURIComponent(PR), bekle = async (ne) => { const t = Date.now(); while (Date.now() - t < 12000) { if (await ne()) return Date.now() - t; await sl(100) } }
  const sure = []; for (const c of [262144, 1048576, 131072, 524288]) { await api("PUT", "/api/kurum/llm", L(c)); sure.push(await bekle(async () => (await api("GET", `/api/model?${loc}`)).data?.find((x) => x.id === "m")?.limit?.context === c)) }
  ok("dört model ayarı da hemen geçerli oldu", sure.every((x) => x !== undefined && x < 8000), sure)
  fs.mkdirSync(path.join(V, "ayar/commands"), { recursive: true }); fs.writeFileSync(path.join(V, "ayar/commands/deneme-komutu.md"), "---\ndescription: Deneme\n---\nMerhaba"); ok("elle eklenen komut görüldü", (await bekle(async () => JSON.stringify(await api("GET", `/api/command?${loc}`)).includes("deneme-komutu"))) !== undefined)
  spawnSync("taskkill", ["/PID", String(srv.pid), "/T", "/F"], { windowsHide: true }); LLM.close(); try { fs.rmSync(K, { recursive: true, force: true, maxRetries: 5 }) } catch {}
  console.log(hata ? `${hata} HATA` : `AYAR İZLEME: HEPSİ GEÇTİ (${sure.join(", ")} ms)`); process.exit(hata ? 1 : 0)
})()
