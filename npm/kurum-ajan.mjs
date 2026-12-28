#!/usr/bin/env node
// npm paketi başlatıcısı. Paket program (.exe, .dll, .node) içermez: sunucu, bilgisayardaki Node.js ile çalışır.
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const [ana, ara] = process.versions.node.split(".").map(Number)
if (ana < 22 || (ana === 22 && ara < 15)) {
  console.error(`\n  Kurum Ajan için Node.js 22.15 veya üstü gerekir; bu bilgisayardaki sürüm ${process.versions.node}.\n`)
  process.exit(1)
}

const burasi = path.dirname(fileURLToPath(import.meta.url))
const altKlasorler = (klasor) => {
  try {
    return fs.readdirSync(klasor, { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => path.join(klasor, x.name))
  } catch {
    return []
  }
}

/** Dosya araması için ripgrep: önce kullanıcının gösterdiği, sonra VS Code'un içindeki, sonra PATH'teki. */
function aramaAraci() {
  const verilen = process.env.OPENCODE_RIPGREP_PATH
  if (verilen) return verilen
  const kokler = [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs"), process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]
    .filter(Boolean).flatMap((kok) => ["Microsoft VS Code", "Microsoft VS Code Insiders"].map((ad) => path.join(kok, ad)))
  const yol = (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter).filter(Boolean)
  // VS Code PATH'te "<kurulum>\bin" ile durur; başka bir yere kurulduysa oradan bulunur.
  kokler.push(...yol.filter((k) => fs.existsSync(path.join(k, "code.cmd"))).map((k) => path.dirname(k)))
  // Yeni VS Code sürümleri uygulamayı sürüm adlı bir alt klasörde tutar.
  for (const kok of new Set(kokler.flatMap((k) => [k, ...altKlasorler(k)])))
    for (const paket of ["node_modules.asar.unpacked", "node_modules"])
      for (const parca of [["@vscode", "ripgrep-universal", "bin", `win32-${process.arch}`], ["@vscode", "ripgrep", "bin"]]) {
        const dosya = path.join(kok, "resources", "app", paket, ...parca, "rg.exe")
        if (fs.existsSync(dosya)) return dosya
      }
  return yol.map((k) => path.join(k, "rg.exe")).find((dosya) => fs.existsSync(dosya))
}

const env = { ...process.env, KURUM_PAKET: "npm", OPENCODE_NODE_PTY_PATH: path.join(burasi, "terminal-yok.cjs") }
delete env.NODE_OPTIONS
// Veriler paketin dışında durur: güncelleme ve kaldırma ayarları, sohbetleri silmez.
env.KURUM_VERI ??= path.join(process.env.LOCALAPPDATA ?? path.join(process.env.USERPROFILE ?? process.cwd(), "AppData", "Local"), "KurumAjan", "veri")
const rg = aramaAraci()
if (rg) env.OPENCODE_RIPGREP_PATH = rg

// --use-system-ca: kurumun kök sertifikası Windows deposundan okunur. ipc: başlatıcı kapanırsa sunucu da kapanır.
const surec = spawn(process.execPath, ["--use-system-ca", "--disable-warning=ExperimentalWarning", path.join(burasi, "sunucu", "opencode.mjs"), ...process.argv.slice(2)], {
  env, stdio: ["inherit", "inherit", "inherit", "ipc"],
})
// Ctrl+C iki sürece birden gelir; çıkış kodunu sunucu verir.
process.on("SIGINT", () => {})
process.on("SIGTERM", () => surec.kill())
surec.on("error", (hata) => {
  console.error(`\n  Kurum Ajan başlatılamadı: ${hata.message}\n`)
  process.exit(1)
})
surec.on("exit", (kod) => process.exit(kod ?? 1))
