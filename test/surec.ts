// Durdurulan koşudan geriye kalan tarayıcı sürücüsü kapatılır, başkasınınkine dokunulmaz: bun run test/surec.ts
import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
const K = fs.mkdtempSync(path.join(os.tmpdir(), "kurum-surec-"))
process.env.KURUM_VERI = path.join(K, "veri")
const { Kit } = await import("../kaynak/packages/core/src/kurum/kit")
let hata = 0
const ok = (ad: string, kosul: unknown, ek: unknown = "") => { console.log(kosul ? "  ✓" : "  ✗ HATA", ad, kosul ? "" : JSON.stringify(ek)?.slice(0, 500)); if (!kosul) hata++ }
const sl = (ms: number) => new Promise((r) => setTimeout(r, ms))
// Sürücünün yerine geçen zararsız program: adı aynı, yalnızca bekler.
const BEKLE = path.join(K, "bekle.js"); fs.writeFileSync(BEKLE, "setTimeout(() => {}, 60000)")
const kopya = (klasor: string) => { const f = path.join(K, klasor, "chromedriver.exe"); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(process.execPath, f); return f }
const bizim = kopya("bizim"), baska = kopya("baska' klasör"), env = { ...process.env, BUN_BE_BUN: "1" }
const acik = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
/** Başlatanı hemen kapanan süreç. */
const yetim = (exe: string) => Number(spawnSync(process.execPath, ["-e", `const c=require("child_process").spawn(${JSON.stringify(exe)},[${JSON.stringify(BEKLE)},"--port=1"],{detached:true,stdio:"ignore",windowsHide:true});c.unref();console.log(c.pid)`], { env, encoding: "utf8", windowsHide: true }).stdout.trim())
const pidler: number[] = []
try {
  const eski = yetim(bizim); await sl(1500); const basla = Date.now(); await sl(1100)
  const kalan = yetim(bizim), yabanci = yetim(baska), sahipli = spawn(bizim, [BEKLE, "--port=2"], { env, stdio: "ignore", windowsHide: true }).pid!
  pidler.push(eski, kalan, yabanci, sahipli); await sl(500)
  ok("denemeye hazır: dört süreç de açık", pidler.every(acik), pidler)
  await Kit.surucuTopla([undefined, bizim], basla); await sl(500)
  ok("koşudan kalan sürücü kapandı", !acik(kalan))
  ok("önceden açık olan, başka dosyadan açılan ve sahibi duran sürücüye dokunulmadı", acik(eski) && acik(yabanci) && acik(sahipli), pidler.map(acik))
  await Kit.surucuTopla([baska], basla); await sl(500); ok("kesme işaretli yol da tanındı", !acik(yabanci) && acik(eski), pidler.map(acik))
  await Kit.surucuTopla(["chromedriver", undefined], 0); ok("yolu bilinmeyen sürücü aranmaz", acik(eski) && acik(sahipli))
} finally {
  for (const pid of pidler) if (acik(pid)) process.kill(pid)
  await sl(500); try { fs.rmSync(K, { recursive: true, force: true, maxRetries: 5 }) } catch {}
}
console.log(hata ? `${hata} HATA` : "KALAN SÜRÜCÜ: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0)
