// Arayüzü görünmez Edge'de açar: pencere çıkmaz, gerçek fare ve klavye kullanılmaz.
const { spawn, spawnSync } = require("child_process"), fs = require("fs"), path = require("path"), os = require("os")
const sl = (ms) => new Promise((r) => setTimeout(r, ms))
exports.ac = async (adres, parola, klasor, { en = 1360, boy = 900 } = {}) => {
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), "kurum-edge-"))
  const exe = ["C:/Program Files (x86)", "C:/Program Files"].map((k) => k + "/Microsoft/Edge/Application/msedge.exe").find((f) => fs.existsSync(f))
  const c = spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profil}`, "--no-first-run", "--disable-background-networking", `--window-size=${en},${boy}`, "about:blank"], { windowsHide: true, stdio: "ignore" })
  const kapat = () => { spawnSync("taskkill", ["/PID", String(c.pid), "/T", "/F"], { windowsHide: true }); try { fs.rmSync(profil, { recursive: true, force: true, maxRetries: 5 }) } catch {} }
  try {
    const f = path.join(profil, "DevToolsActivePort")
    for (let i = 0; i < 100 && !fs.existsSync(f); i++) await sl(100)
    await sl(200)
    const port = fs.readFileSync(f, "utf8").split("\n")[0]
    const hedef = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === "page")
    const ws = new WebSocket(hedef.webSocketDebuggerUrl)
    await new Promise((r, h) => ((ws.onopen = r), (ws.onerror = h)))
    let n = 0
    const bekleyen = new Map(), hatalar = []
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data)
      if (m.id) return bekleyen.get(m.id)?.(m)
      if (m.method === "Runtime.exceptionThrown") hatalar.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
      if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") hatalar.push(m.params.args.map((x) => x.value ?? x.description).join(" "))
    }
    const cdp = (method, params = {}) => new Promise((r, h) => { const id = ++n; bekleyen.set(id, (m) => { bekleyen.delete(id); m.error ? h(new Error(m.error.message)) : r(m.result) }); ws.send(JSON.stringify({ id, method, params })) })
    const js = async (ifade) => { const r = await cdp("Runtime.evaluate", { expression: `(async()=>{${ifade}})()`, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value }
    const bekle = async (ifade, sn = 15) => { for (let i = 0; i < sn * 5; i++) { if (await js(`return Boolean(${ifade})`).catch(() => false)) return true; await sl(200) } return false }
    await cdp("Runtime.enable"); await cdp("Page.enable")
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `sessionStorage.setItem("kurum-token",${JSON.stringify(Buffer.from("opencode:" + parola).toString("base64"))});localStorage.setItem("kurum-klasor",${JSON.stringify(klasor)})` })
    await cdp("Page.navigate", { url: adres })
    await bekle('document.querySelector("#otomasyon")?.onclick')
    return {
      js, bekle, hatalar, kapat, cdp,
      // Sayfanın kendi içinde tıklar.
      tikla: (metin, kok = "document") => js(`const b=[...${kok}.querySelectorAll("button")].find((x)=>x.textContent.trim()===${JSON.stringify(metin)}&&!x.disabled);if(!b)throw new Error("düğme yok: "+${JSON.stringify(metin)});b.click()`),
      yaz: (etiket, deger) => js(`const l=[...document.querySelectorAll(".otoForm label")].find((x)=>x.firstChild.textContent.trim()===${JSON.stringify(etiket)});if(!l)throw new Error("alan yok: "+${JSON.stringify(etiket)});const i=l.querySelector("input,select");i.value=${JSON.stringify(deger)};i.dispatchEvent(new Event(i.tagName==="SELECT"?"change":"input",{bubbles:true}))`),
      resim: async (dosya, koyu = false) => { await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: koyu ? "dark" : "light" }] }); await sl(250); fs.writeFileSync(dosya, Buffer.from((await cdp("Page.captureScreenshot", { format: "png" })).data, "base64")) },
    }
  } catch (e) { kapat(); throw e }
}
