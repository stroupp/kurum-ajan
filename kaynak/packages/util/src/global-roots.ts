import fs from "node:fs"
import os from "node:os"
import path from "node:path"

/**
 * Kurulumsuz kullanım: derlenmiş .exe bütün verisini yanındaki `veri` klasöründe tutar. Klasör yazılamıyorsa
 * (salt okunur paylaşım gibi) kullanıcı profiline düşer. KURUM_VERI ikisini de ezer.
 */
function portable(app: string) {
  if (process.env.KURUM_VERI) return path.resolve(process.env.KURUM_VERI)
  // Node'da çalıştıran program (VS Code gibi) bizim değildir; onun klasörüne yazılmaz.
  const compiled = typeof Bun !== "undefined" && !/^bun(\.exe)?$/i.test(path.basename(process.execPath))
  if (compiled) {
    const beside = path.join(path.dirname(process.execPath), "veri")
    try {
      fs.mkdirSync(beside, { recursive: true })
      fs.accessSync(beside, fs.constants.W_OK)
      return beside
    } catch {}
  }
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), ".local", "share"), app)
}

export function roots(app: string) {
  const root = portable(app)
  return {
    data: path.join(root, "data"),
    cache: path.join(root, "cache"),
    config: path.join(root, "ayar"),
    state: path.join(root, "state"),
    tmp: path.join(root, "tmp"),
  }
}
