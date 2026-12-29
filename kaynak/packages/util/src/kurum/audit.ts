export * as Audit from "./audit.js"

import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Settings } from "./settings.js"

/**
 * Denetim kaydı: `veri/denetim/YYYY-AA-GG.jsonl`. Her satır bir öncekinin özetini taşır; aradan satır silinir veya
 * değiştirilirse zincir kopar. Dosya içerikleri yazılmaz, yalnızca uzunluk ve özet tutulur.
 */

const directory = () => path.join(Settings.root(), "denetim")
const digest = (value: string) => createHash("sha256").update(value).digest("hex")

const SECRET = /((?:parola|şifre|sifre|password|passwd|pwd|secret|token|api[_-]?key|authorization)["']?\s*[:=]\s*["']?)[^\s"',;]+/gi
/** `Authorization: Bearer X` ve `https://kullanici:parola@sunucu`: değer, adın hemen ardında değildir. */
const CREDENTIAL = /((?:bearer|basic)\s+)[^\s"',;]{4,}/gi
const URL_PASSWORD = /(:\/\/[^\s:/@"']{1,200}:)[^\s@/"']{1,200}(?=@)/g
export const mask = (value: string) => value.replace(CREDENTIAL, "$1***").replace(URL_PASSWORD, "$1***").replace(SECRET, "$1***")

/** Araç girdisini özetler: uzun metinler yerine uzunluk ve özet yazılır. */
export function summarize(input: unknown): unknown {
  if (typeof input === "string")
    return input.length > 400 ? { uzunluk: input.length, ozet: digest(input).slice(0, 16), bas: mask(input.slice(0, 120)) } : mask(input)
  if (Array.isArray(input)) return input.slice(0, 20).map(summarize)
  if (typeof input !== "object" || input === null) return input
  return Object.fromEntries(
    Object.entries(input).map(([key, value]) =>
      ["content", "oldString", "newString", "patch", "patchText"].includes(key) && typeof value === "string"
        ? [key, { uzunluk: value.length, ozet: digest(value).slice(0, 16) }]
        : [key, summarize(value)],
    ),
  )
}

let last: { file: string; hash: string } | undefined

const lastLine = (file: string) => {
  try {
    return fs.readFileSync(file, "utf8").trimEnd().split("\n").at(-1) ?? ""
  } catch {
    return ""
  }
}

export function write(tur: string, veri: Record<string, unknown>) {
  if (!Settings.get().denetim) return
  const now = new Date()
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
  const file = path.join(directory(), `${day}.jsonl`)
  try {
    if (last?.file !== file) {
      fs.mkdirSync(directory(), { recursive: true })
      const line = lastLine(file)
      last = { file, hash: line ? digest(line) : "" }
    }
    const line = JSON.stringify({
      zaman: now.toISOString(),
      kullanici: os.userInfo().username,
      tur,
      ...veri,
      onceki: last.hash.slice(0, 32),
    })
    fs.appendFileSync(file, line + "\n")
    last.hash = digest(line)
  } catch (error) {
    // Kayıt yazılamadı diye iş durmaz, ama sessiz de kalınmaz.
    process.stderr.write(`Denetim kaydı yazılamadı: ${error instanceof Error ? error.message : String(error)}\n`)
  }
}

export interface Entry extends Record<string, unknown> {
  readonly zaman: string
  readonly tur: string
}

/** Son kayıtlar ve bugünkü dosyanın zincir denetimi. */
export function recent(limit = 100): { readonly file: string; readonly entries: Entry[]; readonly intact: boolean } {
  const names = (() => {
    try {
      return fs.readdirSync(directory()).filter((name) => name.endsWith(".jsonl")).sort()
    } catch {
      return []
    }
  })()
  const name = names.at(-1)
  if (!name) return { file: directory(), entries: [], intact: true }
  const file = path.join(directory(), name)
  const lines = fs.readFileSync(file, "utf8").trimEnd().split("\n").filter(Boolean)
  let previous = ""
  let intact = true
  const entries: Entry[] = []
  for (const line of lines) {
    try {
      const entry = JSON.parse(line) as Entry & { onceki?: string }
      if ((entry.onceki ?? "") !== previous) intact = false
      entries.push(entry)
    } catch {
      intact = false
    }
    previous = digest(line).slice(0, 32)
  }
  return { file, entries: entries.slice(-limit).reverse(), intact }
}
