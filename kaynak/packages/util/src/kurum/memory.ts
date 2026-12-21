export * as Memory from "./memory.js"

import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { Settings } from "./settings.js"

/** Sohbetler arasında kalan notlar: `veri/ayar/hafiza`. Düz metindir; arayüzden okunur ve düzenlenir. */

const LIMIT = 12_000

export function file(directory?: string) {
  if (directory === undefined) return path.join(Settings.directory(), "hafiza", "genel.md")
  const name = path.basename(directory).replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 40)
  const id = createHash("sha256").update(path.resolve(directory).toLowerCase()).digest("hex").slice(0, 8)
  return path.join(Settings.directory(), "hafiza", `${name}-${id}.md`)
}

export function read(directory?: string) {
  try {
    return fs.readFileSync(file(directory), "utf8").trim()
  } catch {
    return ""
  }
}

export const write = (text: string, directory?: string) => Settings.writeAtomic(file(directory), text.trim() ? `${text.trim()}\n` : "")

/** Aynı not ikinci kez eklenmez. */
export function add(note: string, directory?: string) {
  const current = read(directory)
  if (current.toLocaleLowerCase("tr").includes(note.toLocaleLowerCase("tr"))) return false
  write(`${current ? `${current}\n` : ""}- ${note}`, directory)
  return true
}

export function prompt(directory: string) {
  const general = read()
  const project = read(directory)
  if (!general && !project) return
  return [
    "# Memory",
    "Notes saved in earlier conversations. They may be out of date: check the code before relying on them.",
    ...(general ? ["## All projects", general.slice(-LIMIT)] : []),
    ...(project ? ["## This project", project.slice(-LIMIT)] : []),
  ].join("\n\n")
}
