// npm paketi: internetsiz kurulum, tek komutla açılış, ikinci açılış, kapanınca süreç kalmaması ve güncellemede verilerin korunması.
//   node npm-paket.cjs [..\npm\kurum-ajan.tgz]     Ekranda pencere açmaz: Edge yerine hiçbir şey yapmayan bir program konur.
const { spawn, spawnSync } = require("child_process"), fs = require("fs"), os = require("os"), path = require("path")
const TGZ = path.resolve(process.argv[2] ?? path.join(__dirname, "../npm/kurum-ajan.tgz")), PORT = 4830
const K = fs.mkdtempSync(path.join(os.tmpdir(), "kurum npm ğüş-")), ONEK = path.join(K, "onek"), YEREL = path.join(K, "Local"), EDGE = path.join(YEREL, "Microsoft/Edge/Application")
let hata = 0
const ok = (n, c, x = "") => { console.log(c ? "  ✓" : "  ✗ HATA", n, c ? "" : (typeof x === "string" ? x : JSON.stringify(x) ?? "").slice(-1200)); if (!c) hata++ }
const sl = (ms) => new Promise((r) => setTimeout(r, ms))
const npm = (...a) => spawnSync(`npm ${a.map((x) => `"${x}"`).join(" ")}`, { shell: true, encoding: "utf8", windowsHide: true, env: { ...process.env, npm_config_registry: "http://127.0.0.1:9/" } })
fs.mkdirSync(EDGE, { recursive: true }); fs.copyFileSync("C:/Windows/System32/whoami.exe", path.join(EDGE, "msedge.exe"))
const env = { ...process.env, LOCALAPPDATA: YEREL, ProgramFiles: path.join(K, "yok"), "ProgramFiles(x86)": path.join(K, "yok"), KURUM_PORT: String(PORT) }
for (const ad of ["KURUM_VERI", "OPENCODE_PASSWORD", "OPENCODE_RIPGREP_PATH"]) delete env[ad]
const komut = path.join(ONEK, "kurum-ajan.cmd"), acilan = []
const ac = (...a) => { const c = spawn(`"${komut}" ${a.join(" ")}`, { shell: true, env, cwd: K, windowsHide: true }); c.yazi = ""; for (const s of [c.stdout, c.stderr]) s.setEncoding("utf8").on("data", (d) => (c.yazi += d)); c.bitti = new Promise((r) => c.once("exit", r)); acilan.push(c); return c }
const acik = () => fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.ok, () => false)
const surecler = () => Number(spawnSync("powershell", ["-NoProfile", "-Command", `@(Get-CimInstance Win32_Process -Filter "name='node.exe'" | ? { $_.CommandLine -like '*${path.basename(K)}*' }).Count`], { encoding: "utf8", windowsHide: true }).stdout)
const bitir = () => { for (const c of acilan) if (c.exitCode === null) spawnSync("taskkill", ["/PID", String(c.pid), "/T", "/F"], { windowsHide: true }); try { fs.rmSync(K, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }) } catch {} console.log(hata ? `${hata} HATA` : "NPM PAKETİ: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0) }
setTimeout(() => { console.log("süre doldu"); hata++; bitir() }, 100000).unref()
;(async () => {
  let r = npm("install", "-g", "--prefix", ONEK, TGZ); ok("internetsiz kuruldu", r.status === 0 && fs.existsSync(komut), r.stderr + r.stdout)
  const P = path.join(ONEK, "node_modules/kurum-ajan"), dosyalar = fs.readdirSync(P, { recursive: true }).map(String)
  ok("pakette program yok", !dosyalar.some((f) => /\.(exe|dll|node)$/i.test(f)) && dosyalar.includes("LICENSE"), dosyalar)
  const a = ac(); for (let i = 0; i < 100 && !(await acik()); i++) await sl(200)
  ok("tek komutla açıldı", await acik(), a.yazi)
  const VERI = path.join(YEREL, "KurumAjan/veri"); ok("veriler paketin dışında", fs.existsSync(path.join(VERI, "ayar")) && !fs.existsSync(path.join(P, "veri")), a.yazi)
  await sl(2500); ok("açılışta hata yok", !/HATA|başlatılamadı|durdu/.test(a.yazi) && /çalışıyor/.test(a.yazi), a.yazi)
  const b = ac(); const kod = await Promise.race([b.bitti, sl(20000).then(() => "süre doldu")]); ok("ikinci açılış yeni kopya başlatmadı", kod === 0 && /zaten açık/.test(b.yazi), [kod, b.yazi])
  // Yalnızca başlatıcı öldürülür; sunucu bağlantının koptuğunu görüp kapanmalı.
  spawnSync("powershell", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process -Filter "name='node.exe'" | ? { $_.CommandLine -like '*${path.basename(K)}*' -and $_.CommandLine -notlike '*opencode.mjs*' } | % { Stop-Process -Id $_.ProcessId -Force }`], { windowsHide: true })
  for (let i = 0; i < 40 && (await acik()); i++) await sl(200)
  ok("başlatıcı kapanınca sunucu da kapandı", !(await acik()) && surecler() === 0, String(surecler()))
  fs.writeFileSync(path.join(VERI, "ayar/iz.txt"), "duruyor")
  r = npm("install", "-g", "--prefix", ONEK, TGZ); ok("güncelleme ayarları silmedi", r.status === 0 && fs.existsSync(path.join(VERI, "ayar/iz.txt")), r.stderr)
  const d = ac("denetle"); await d.bitti; console.log(d.yazi.trim().split(/\r?\n/).map((s) => "    " + s).join("\n").slice(0, 1800)); ok("denetimde hata yok, arama aracı bulundu", d.exitCode === 0 && /rg\.exe/.test(d.yazi), d.yazi)
  const program = fs.readdirSync(VERI, { recursive: true }).filter((f) => /\.(exe|dll|node)$/i.test(String(f))); ok("diske program açılmadı", program.length === 0, program)
  r = npm("uninstall", "-g", "--prefix", ONEK, "kurum-ajan"); ok("kaldırıldı, veriler duruyor", r.status === 0 && !fs.existsSync(P) && fs.existsSync(path.join(VERI, "ayar/iz.txt")), r.stderr)
  bitir()
})().catch((e) => { console.log("istisna", e); hata++; bitir() })
