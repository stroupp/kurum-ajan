export * as Arama from "./arama.js"

import fs from "node:fs"
import path from "node:path"

const time = (file: string) => {
  try {
    return fs.statSync(file).mtimeMs
  } catch {
    return 0
  }
}

/**
 * Eklentinin ya da npm başlatıcısının gösterdiği arama aracı (ripgrep). VS Code uygulamayı sürüm adlı bir klasörde tutar;
 * program açıkken VS Code güncellenirse o klasör silinir. O zaman aynı araç yeni sürümün klasöründe bulunur.
 */
export function bul(): string | undefined {
  const given = process.env.OPENCODE_RIPGREP_PATH
  if (!given || time(given)) return given || undefined
  const [, root, rest] = /^(.*)[\\/][^\\/]+([\\/]resources[\\/]app[\\/].*)$/i.exec(given) ?? []
  if (!root || !rest) return
  let names: string[]
  try {
    names = fs.readdirSync(root)
  } catch {
    return
  }
  const next = names.map((name) => path.join(root, name) + rest).filter((file) => time(file)).sort((a, b) => time(b) - time(a))[0]
  if (next) process.env.OPENCODE_RIPGREP_PATH = next
  return next
}
