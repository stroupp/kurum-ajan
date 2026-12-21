// Java dil sunucusunu örnek bir Maven projesinde sınar.
import { Java } from "../kaynak/packages/core/src/kurum/java"; import fs from "node:fs"; import path from "node:path"; import { execFileSync } from "node:child_process"; import ornek from "./ornek.cjs"
let hata = 0; const ok = (n: string, c: unknown, x: unknown = "") => { console.log(c ? "  ✓" : "  ✗ HATA", n, c ? "" : (typeof x === "string" ? x : JSON.stringify(x))?.slice(0, 1200)); if (!c) hata++ }
const R: string = ornek.PR
const git = (...a: string[]) => execFileSync("git", a, { cwd: R, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
console.log("    jdk:", JSON.stringify(Java.installedJdks())); const s = Java.get(R); const t0 = Date.now()
const son = setTimeout(async () => { console.log("süre doldu", s.phase, s.message); await s.stop(); process.exit(1) }, 100000)
const y = path.join(R, "src/test/java/Deneme.java")
try {
  await s.start(); console.log(`    başladı ${Date.now() - t0} ms`); let m = ""
  while (s.phase !== "hazir") { if (s.phase === "hata") throw new Error(s.message); if (s.message !== m) { m = s.message; console.log("    ...", m) } await Bun.sleep(200) }
  console.log(`    hazır ${Date.now() - t0} ms`)
  { const z = Date.now(); while (s.importProblem() && Date.now() - z < 30000) await Bun.sleep(300); console.log("    pom sorunu:", s.importProblem() ?? "yok", Date.now() - z, "ms") }
  const f = git("ls-files", "*.java").trim().split("\n").map((x) => path.join(R, x)); const hepsi: any[] = []
  for (const x of f) { const p = await s.check(x); hepsi.push(...(p ?? [])); console.log("     ", path.basename(x), p?.map((q) => `${q.severity}:${q.line} ${q.message}`).slice(0, 4)) }
  ok("projenin kendi dosyalarında yanlış hata yok", !hepsi.some((q) => q.severity === "error"), hepsi)
  ok("projeye dosya yazılmadı", git("status", "--short").trim() === "", git("status", "--short"))
  fs.writeFileSync(y, 'import static com.codeborne.selenide.Selenide.$;\n\nclass Deneme {\n    void x() {\n        int a = "yazi";\n        String b = "x".topla();\n        $("#a").cl\n    }\n}\n')
  const p = await s.check(y); ok("tip hatası ve olmayan metot bulundu", p?.some((q) => q.line === 5 && q.severity === "error") && p.some((q) => q.line === 6 && q.message.includes("topla")), p)
  const u = Java.toUri(y); s.sync(u, fs.readFileSync(y, "utf8"))
  const c = await s.request("textDocument/completion", { textDocument: { uri: u }, position: { line: 6, character: 18 }, context: { triggerKind: 1 } }); const l = (c.items ?? c).map((i: any) => i.label)
  ok("Selenide tamamlaması", l.some((x: string) => x.startsWith("click")), l.slice(0, 10)); console.log("    ", l.slice(0, 6)); console.log("    ", JSON.stringify((c.items ?? c)[0]).slice(0, 600))
  s.close(u)
} catch (e) { console.log("istisna", e); hata++ }
if (fs.existsSync(y)) fs.unlinkSync(y)
await s.stop(); clearTimeout(son); console.log("    kapandı:", s.phase); console.log(hata ? `${hata} HATA` : "JAVA: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0)
