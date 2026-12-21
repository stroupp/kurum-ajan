export * as Browsers from "./browsers.js"

import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

/** Hem arayüz penceresi hem tarayıcı kontrolü yalnızca Microsoft Edge kullanır. */
export function find(): string | undefined {
  if (process.platform !== "win32")
    return ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/usr/bin/microsoft-edge"].find((file) => fs.existsSync(file))
  return [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .filter((root) => root !== undefined)
    .map((root) => path.join(root, "Microsoft\\Edge\\Application\\msedge.exe"))
    .find((file) => fs.existsSync(file))
}

/** Kurum politikası uzaktan yönetimi kapatmışsa buna uyulur, etrafından dolaşılmaz. */
export function debuggingBlocked(): boolean {
  if (process.platform !== "win32") return false
  return ["HKLM", "HKCU"].some((hive) => {
    try {
      const output = execFileSync("reg", ["query", `${hive}\\SOFTWARE\\Policies\\Microsoft\\Edge`, "/v", "RemoteDebuggingAllowed"], {
        encoding: "utf8",
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 5000,
      })
      return /REG_DWORD\s+0x0\b/i.test(output)
    } catch {
      return false
    }
  })
}
