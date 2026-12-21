// "Hiç sorma" modu: hiçbir onay istemez ama yasaklar yerinde kalır. Öteki düzeyler yine sorar.
// Eklenti sunucusuyla: node -r ./node-kip.cjs hicsorma.cjs
const { spawn } = require("child_process"), fs = require("fs"), os = require("os"), path = require("path"), http = require("http")
const T = __dirname, B = "http://127.0.0.1:4760", PR = path.join(T, "proje"), DIS = fs.mkdtempSync(path.join(os.tmpdir(), "kurum-dis-"))
fs.mkdirSync(PR, { recursive: true })
fs.writeFileSync(path.join(PR, ".env"), "DENEME=1\n")
let sira = 0
const LLM = http.createServer((q, r) => {
  let b = ""
  q.on("data", (c) => (b += c)).on("end", () => {
    if (q.url.endsWith("/models")) return r.end('{"data":[{"id":"glm-5.3"}]}')
    const J = JSON.parse(b), M = J.messages, ku = M.findLastIndex((m) => m.role === "user"), ic = M[ku].content
    const adim = /ADIM (\{.*\}) SON/.exec(typeof ic === "string" ? ic : ic.map((x) => x.text ?? "").join(""))?.[1]
    const bitti = !J.tools || !adim || M.slice(ku).some((m) => m.role === "tool")
    r.setHeader("content-type", "text/event-stream")
    const S = (d, f = null) => r.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: d, finish_reason: f }] }) + "\n\n")
    if (bitti) { S({ content: "bitti" }); S({}, "stop") }
    else { const { ad, a } = JSON.parse(adim); S({ tool_calls: [{ index: 0, id: "c" + ++sira, type: "function", function: { name: ad, arguments: JSON.stringify(a) } }] }); S({}, "tool_calls") }
    r.end("data: [DONE]\n\n")
  })
}).listen(9011, "127.0.0.1")
const srv = spawn(path.join(T, "../paket/kurum-ajan.exe"), ["serve", "--port", "4760"], { env: { ...process.env, OPENCODE_PASSWORD: "p", KURUM_VERI: path.join(T, "veri-hic-" + Date.now()) }, cwd: T, stdio: "ignore" })
const H = { authorization: "Basic " + Buffer.from("opencode:p").toString("base64"), "content-type": "application/json" }
const api = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: H, body: b && JSON.stringify(b) }); const t = await r.text(); try { return JSON.parse(t) } catch { return t } }
const sl = (ms) => new Promise((r) => setTimeout(r, ms))
let hata = 0
const ok = (n, c, x = "") => { console.log(c ? "  ✓" : "  ✗ HATA", n, c ? "" : JSON.stringify(x)?.slice(0, 700)); if (!c) hata++ }
const bitir = () => { srv.kill(); LLM.close(); console.log(hata ? `${hata} HATA` : "HİÇ SORMA: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0) }
setTimeout(() => { console.log("süre doldu"); hata++; bitir() }, 80000)
;(async () => {
  for (let i = 0; i < 150; i++) { if (await fetch(B + "/api/info", { headers: H }).then((r) => r.ok, () => false)) break; await sl(200) }
  await api("PUT", "/api/kurum/llm", { id: "g", name: "G", baseURL: "http://127.0.0.1:9011/v1", model: "glm-5.3", modelName: "GLM", context: 262144, output: 8000, tools: true })
  const loc = "location[directory]=" + encodeURIComponent(PR)
  for (let i = 0; i < 40; i++) { if ((await api("GET", "/api/model?" + loc))?.data?.length) break; await sl(200) }
  const kos = async (ad, a) => {
    const s = (await api("POST", "/api/session", { agent: "build", model: { providerID: "g", id: "glm-5.3" }, location: { directory: PR } })).data.id
    await api("POST", `/api/session/${s}/prompt`, { text: "ADIM " + JSON.stringify({ ad, a }) + " SON" })
    let izin = 0, bos = 0
    for (let i = 0; i < 120 && bos < 3; i++) { await sl(120); for (const q of (await api("GET", `/api/session/${s}/permission`)).data ?? []) { izin++; await api("POST", `/api/session/${s}/permission/${q.id}/reply`, { decision: "reject" }) } bos = i > 3 && !(await api("GET", "/api/session/active")).data[s] ? bos + 1 : 0 }
    const t = (await api("GET", `/api/session/${s}/message?limit=20&order=asc`)).data.flatMap((x) => x.content ?? []).find((p) => p.type === "tool")
    return { izin, durum: t?.state.status, hata: t?.state.error?.message, metin: JSON.stringify(t?.state.content ?? "") }
  }
  const mod = async (m) => { await api("PUT", "/api/kurum/izin", { mode: m }); await api("POST", "/api/location/reload"); await sl(400); return (await api("GET", "/api/kurum/durum")).mode }
  for (const m of ["sor", "duzenle", "otomatik", "hic"]) ok("mod geri okundu: " + m, (await mod(m)) === m)
  ok("bilinmeyen mod reddedildi", !!(await api("PUT", "/api/kurum/izin", { mode: "herneyse" })).error)
  // Şu an "hic"
  let k = await kos("write", { path: "hic.txt", content: "a" }); ok("proje dosyasını sormadan yazdı", k.izin === 0 && fs.existsSync(path.join(PR, "hic.txt")), k)
  k = await kos("write", { path: path.join(DIS, "dis.txt"), content: "b" }); ok("proje dışına sormadan yazdı", k.izin === 0 && fs.existsSync(path.join(DIS, "dis.txt")), k)
  k = await kos("shell", { command: "echo KABUK-55" }); ok("komutu sormadan çalıştırdı", k.izin === 0 && k.metin.includes("KABUK-55"), k)
  k = await kos("read", { path: ".env" }); ok(".env dosyasını sormadan okudu", k.izin === 0 && k.durum === "completed", k)
  k = await kos("shell", { command: "git push origin main" }); ok("git push bu modda da yasak", k.izin === 0 && k.durum !== "completed", k)
  k = await kos("shell", { command: "curl https://example.com" }); ok("curl bu modda da yasak", k.izin === 0 && k.durum !== "completed", k)
  k = await kos("read", { path: "anahtarlar.json" }); ok("anahtar dosyası bu modda da yasak", k.durum !== "completed", k)
  ok('"Kendi başına çalışsın"a dönüldü', (await mod("otomatik")) === "otomatik")
  k = await kos("write", { path: path.join(DIS, "dis2.txt"), content: "c" }); ok("o düzeyde proje dışı için yine soruyor", k.izin > 0 && !fs.existsSync(path.join(DIS, "dis2.txt")), k)
  bitir()
})().catch((e) => { console.log("istisna", e); hata++; bitir() })
