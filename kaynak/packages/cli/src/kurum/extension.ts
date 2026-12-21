import { Settings } from "@opencode/util/kurum/settings"
import fs from "node:fs"
import path from "node:path"
import arka from "../../../kurum-uzanti/arka.js" with { type: "text" }
import manifest from "../../../kurum-uzanti/manifest.json" with { type: "text" }
import pencereHtml from "../../../kurum-uzanti/pencere.html" with { type: "text" }
import pencereJs from "../../../kurum-uzanti/pencere.js" with { type: "text" }

const FILES: Record<string, unknown> = { "arka.js": arka, "manifest.json": manifest, "pencere.html": pencereHtml, "pencere.js": pencereJs }

export const extensionFolder = () => path.join(Settings.root(), "edge-uzantisi")

/** Uzantı dosyalarını `veri/edge-uzantisi` altına açar; değişen dosya yoksa bir şey yazmaz. */
export function writeExtension() {
  let changed = false
  for (const [name, body] of Object.entries(FILES)) {
    const target = path.join(extensionFolder(), name)
    const text = typeof body === "string" ? body : JSON.stringify(body, null, 2)
    if (fs.existsSync(target) && fs.readFileSync(target, "utf8") === text) continue
    Settings.writeAtomic(target, text)
    changed = true
  }
  return changed
}
