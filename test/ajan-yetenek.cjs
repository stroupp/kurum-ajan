// Ajanın uçtan uca iki yeteneği: bir Windows uygulamasını kullanmak (computer use) ve alt ajan çalıştırmak.
// Exe ile: node ajan-yetenek.cjs   Eklenti sunucusuyla: node -r ./node-kip.cjs ajan-yetenek.cjs
const { spawn } = require("child_process"), fs = require("fs"), path = require("path"), http = require("http")
const T = __dirname, B = "http://127.0.0.1:4740", PR = path.join(T, "proje")
fs.mkdirSync(PR, { recursive: true })
let sira = 0, sonIstek, altIstek = 0
const LLM = http.createServer((q, r) => {
  let b = ""
  q.on("data", (c) => (b += c)).on("end", () => {
    if (q.url.endsWith("/models")) return r.end('{"data":[{"id":"glm-5.3","max_model_len":262144}]}')
    const J = JSON.parse(b), M = J.messages
    const yaz = (m) => (typeof m?.content === "string" ? m.content : JSON.stringify(m?.content ?? ""))
    const ku = M.findLastIndex((m) => m.role === "user"), istek = yaz(M[ku]), araclar = M.slice(ku).filter((m) => m.role === "tool"), son = yaz(araclar.at(-1))
    r.setHeader("content-type", "text/event-stream")
    const S = (d, f = null) => r.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: d, finish_reason: f }] }) + "\n\n")
    const ref = (ad) => /\[(d\d+)\]/.exec(son.split(/\n|\\n/).find((l) => l.includes(ad)) ?? "")?.[1] ?? "YOK"
    const D = (a) => ({ ad: "desktop", a })
    let o = "bitti"
    if (!J.tools) o = "Baslik"
    else if (istek.includes("ALTGOREV")) { altIstek++; o = "ALT-SONUC-77" }
    else if (istek.includes("MASAUSTU")) {
      sonIstek = J
      o = [() => D({ action: "windows" }), () => D({ action: "snapshot", window: "Kurum Ajan Deneme Formu" }), () => D({ action: "type", ref: ref("Musteri adi"), text: "Ayşe Ğüş" }), () => D({ action: "snapshot" }), () => D({ action: "click", ref: ref('"Kaydet"') }), () => D({ action: "snapshot" })][araclar.length]?.() ?? "bitti"
    } else if (istek.includes("ALTAJAN")) {
      const ajan = JSON.stringify(J.tools.find((t) => t.function.name === "subagent") ?? "").includes("general") ? "general" : "explore"
      o = araclar.length ? "ana ajan bitti" : { ad: "subagent", a: { agent: ajan, description: "alt deneme", prompt: "ALTGOREV: ALT-SONUC-77 yaz" } }
    } else if (/background-result|ALT-SONUC/.test(istek)) o = "alt ajan sonucu alindi " + (istek.includes("ALT-SONUC-77") ? "ALT-SONUC-77" : "")
    if (typeof o === "string") { S({ content: o }); S({}, "stop") }
    else { S({ tool_calls: [{ index: 0, id: "c" + ++sira, type: "function", function: { name: o.ad, arguments: JSON.stringify(o.a) } }] }); S({}, "tool_calls") }
    r.end("data: [DONE]\n\n")
  })
}).listen(9008, "127.0.0.1")
const FORM = path.join(T, "proje-form", "DenemeFormu.exe")
fs.mkdirSync(path.dirname(FORM), { recursive: true })
require("child_process").execFileSync(path.join(process.env.SystemRoot, "Microsoft.NET/Framework64/v4.0.30319/csc.exe"), ["/nologo", "/target:winexe", "/r:System.Windows.Forms.dll", "/out:" + FORM, path.join(T, "form.cs")])
const form = spawn(FORM, [], { stdio: "ignore" })
const srv = spawn(path.join(T, "../paket/kurum-ajan.exe"), ["serve", "--port", "4740"], { env: { ...process.env, OPENCODE_PASSWORD: "p", KURUM_VERI: path.join(T, "veri-yetenek-" + Date.now()) }, cwd: T, stdio: "ignore" })
const H = { authorization: "Basic " + Buffer.from("opencode:p").toString("base64"), "content-type": "application/json" }
const api = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: H, body: b && JSON.stringify(b) }); const t = await r.text(); try { return JSON.parse(t) } catch { return t } }
const sl = (ms) => new Promise((r) => setTimeout(r, ms))
let hata = 0
const ok = (n, c, x = "") => { console.log(c ? "  ✓" : "  ✗ HATA", n, c ? "" : JSON.stringify(x)?.slice(0, 900)); if (!c) hata++ }
const bitir = () => { srv.kill(); form.kill(); LLM.close(); console.log(hata ? `${hata} HATA` : "AJAN YETENEKLERİ: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0) }
setTimeout(() => { console.log("süre doldu"); hata++; bitir() }, 80000)
;(async () => {
  for (let i = 0; i < 150; i++) { if (await fetch(B + "/api/info", { headers: H }).then((r) => r.ok, () => false)) break; await sl(200) }
  await api("PUT", "/api/kurum/llm", { id: "g", name: "G", baseURL: "http://127.0.0.1:9008/v1", model: "glm-5.3", modelName: "GLM", context: 262144, output: 8000, tools: true })
  await api("PUT", "/api/kurum/ayar", { masaustu: true })
  const loc = "location[directory]=" + encodeURIComponent(PR)
  for (let i = 0; i < 40; i++) { if ((await api("GET", "/api/model?" + loc))?.data?.length) break; await sl(200) }
  const kos = async (text) => {
    const s = (await api("POST", "/api/session", { agent: "build", model: { providerID: "g", id: "glm-5.3" }, location: { directory: PR } })).data.id
    await api("POST", `/api/session/${s}/prompt`, { text })
    const izin = []
    let bos = 0
    for (let i = 0; i < 250 && bos < 6; i++) {
      await sl(150)
      for (const q of (await api("GET", `/api/session/${s}/permission`)).data ?? []) { izin.push(q.action + ":" + q.resources.join("|")); await api("POST", `/api/session/${s}/permission/${q.id}/reply`, { decision: "once" }) }
      bos = i > 3 && !(await api("GET", "/api/session/active")).data[s] ? bos + 1 : 0
    }
    return { izin, m: (await api("GET", `/api/session/${s}/message?limit=60&order=asc`)).data }
  }
  const araclar = (k) => k.m.flatMap((x) => x.content ?? []).filter((p) => p.type === "tool")
  let k = await kos("MASAUSTU deneme formunu doldur"), t = araclar(k)
  ok("masaüstü aracı modele sunuldu", sonIstek?.tools.some((x) => x.function.name === "desktop"))
  ok("altı masaüstü adımı da tamamlandı", t.length === 6 && t.every((x) => x.state.status === "completed"), t.map((x) => [x.state.input, x.state.error, x.state.content?.[0]?.text?.slice(0, 200)]))
  ok("uygulama gerçekten kullanıldı", JSON.stringify(t.at(-1)?.state.content ?? "").includes("Kaydedildi: Ayşe Ğüş"), t.at(-1)?.state.content)
  ok("masaüstü için onay istendi", k.izin.length > 0, k.izin)
  console.log("    onaylar:", k.izin.slice(0, 4).join(", "))
  k = await kos("ALTAJAN calistir")
  t = araclar(k)
  ok("alt ajan çalıştı", t[0]?.name === "subagent" && t[0].state.status === "completed" && altIstek > 0, [t[0]?.name, t[0]?.state.error, altIstek])
  ok("alt ajanın sonucu ana ajana döndü", JSON.stringify(k.m).includes("ALT-SONUC-77"), k.m.map((x) => x.type))
  bitir()
})().catch((e) => { console.log("istisna", e); hata++; bitir() })
