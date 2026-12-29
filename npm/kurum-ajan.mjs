#!/usr/bin/env node
// npm paketi başlatıcısı. Paket program (.exe, .dll, .node) içermez: sunucu, bilgisayardaki Node.js ile çalışır.
import { execFileSync, spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const burasi = path.dirname(fileURLToPath(import.meta.url))
const yol = (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter).filter(Boolean)
const altKlasorler = (klasor) => {
  try {
    return fs.readdirSync(klasor, { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => path.join(klasor, x.name))
  } catch {
    return []
  }
}
const zaman = (dosya) => {
  try {
    return fs.statSync(dosya).mtimeMs
  } catch {
    return 0
  }
}
const vscode = [
  ...[process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs"), process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]
    .filter(Boolean).flatMap((kok) => ["Microsoft VS Code", "Microsoft VS Code Insiders"].map((ad) => path.join(kok, ad))),
  // VS Code PATH'te "<kurulum>\bin" ile durur; başka bir yere kurulduysa oradan bulunur.
  ...yol.filter((k) => fs.existsSync(path.join(k, "code.cmd"))).map((k) => path.dirname(k)),
]

const yeterli = (surum) => {
  const [ana, ara] = surum.split(".").map(Number)
  return ana > 22 || (ana === 22 && ara >= 15)
}

/** Bilgisayardaki Node.js eskiyse VS Code'un içindeki kullanılır; `code` komutu da aynı yolla çalışır. */
function vscodeNode() {
  for (const program of new Set(vscode.flatMap((k) => ["Code.exe", "Code - Insiders.exe"].map((ad) => path.join(k, ad))))) {
    if (!fs.existsSync(program)) continue
    try {
      const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" }
      delete env.NODE_OPTIONS
      if (yeterli(execFileSync(program, ["-p", "process.versions.node"], { env, encoding: "utf8", windowsHide: true, timeout: 20_000 }).trim())) return program
    } catch {
      // Bu kurulum çalıştırılamıyor; sıradakine bakılır.
    }
  }
}

/** Dosya araması için ripgrep: önce kullanıcının gösterdiği, sonra VS Code'un içindeki, sonra PATH'teki. */
function aramaAraci() {
  if (process.env.OPENCODE_RIPGREP_PATH) return process.env.OPENCODE_RIPGREP_PATH
  // Yeni VS Code sürümleri uygulamayı sürüm adlı bir alt klasörde tutar; güncellemeden kalan eski klasör her an silinebilir.
  const surumler = [...new Set(vscode.flatMap((k) => [k, ...altKlasorler(k)]))].map((kok) => [kok, zaman(path.join(kok, "resources", "app", "package.json"))])
  for (const [kok] of surumler.filter(([, z]) => z).sort((a, b) => b[1] - a[1]))
    for (const paket of ["node_modules.asar.unpacked", "node_modules"])
      for (const parca of [["@vscode", "ripgrep-universal", "bin", `win32-${process.arch}`], ["@vscode", "ripgrep", "bin"]]) {
        const dosya = path.join(kok, "resources", "app", paket, ...parca, "rg.exe")
        if (fs.existsSync(dosya)) return dosya
      }
  return yol.map((k) => path.join(k, "rg.exe")).find((dosya) => fs.existsSync(dosya))
}

if (process.argv[2] === "tui") {
  console.error("\n  Terminal arayüzü npm paketinde yok. Web arayüzü için: kurum-ajan\n")
  process.exit(1)
}

const eski = !yeterli(process.versions.node)
const node = eski ? vscodeNode() : process.execPath
if (!node) {
  console.error(`\n  Kurum Ajan için Node.js 22.15 veya üstü gerekir; bu bilgisayardaki sürüm ${process.versions.node}.`)
  console.error("  VS Code 1.101 veya üstü kuruluysa onun içindeki Node kullanılır, ama bu bilgisayarda bulunamadı.\n")
  process.exit(1)
}

const env = { ...process.env, KURUM_PAKET: "npm", OPENCODE_NODE_PTY_PATH: path.join(burasi, "terminal-yok.cjs") }
for (const ad of ["NODE_OPTIONS", ...(eski ? ["ELECTRON_NO_ASAR", "VSCODE_IPC_HOOK_CLI"] : [])]) delete env[ad]
if (eski) env.ELECTRON_RUN_AS_NODE = "1"
// Veriler paketin dışında durur: güncelleme ve kaldırma ayarları, sohbetleri silmez.
env.KURUM_VERI ??= path.join(process.env.LOCALAPPDATA ?? path.join(process.env.USERPROFILE ?? process.cwd(), "AppData", "Local"), "KurumAjan", "veri")
const rg = aramaAraci()
if (rg) env.OPENCODE_RIPGREP_PATH = rg

// --use-system-ca: kurumun kök sertifikası Windows deposundan okunur. ipc: başlatıcı kapanırsa sunucu da kapanır.
// VS Code pencereli bir programdır ve komut penceresine bağlı değildir; yazılar ona borudan taşınır.
const surec = spawn(node, ["--use-system-ca", "--disable-warning=ExperimentalWarning", path.join(burasi, "sunucu", "opencode.mjs"), ...process.argv.slice(2)], {
  env, stdio: eski ? ["pipe", "pipe", "pipe", "ipc"] : ["inherit", "inherit", "inherit", "ipc"],
})
if (eski) {
  surec.stdout.pipe(process.stdout)
  surec.stderr.pipe(process.stderr)
  process.stdin.pipe(surec.stdin).on("error", () => {})
}
// Ctrl+C: Node sunucusuna da gelir ve çıkış kodunu o verir; VS Code'unkine gelmez, bağlantı kesilerek kapatılır.
process.on("SIGINT", () => {
  if (!eski || !surec.connected) return
  surec.disconnect()
  setTimeout(() => surec.kill(), 5000).unref()
})
process.on("SIGTERM", () => surec.kill())
surec.on("error", (hata) => {
  console.error(`\n  Kurum Ajan başlatılamadı: ${hata.message}\n`)
  process.exit(1)
})
surec.on("close", (kod) => process.exit(kod ?? 1))
