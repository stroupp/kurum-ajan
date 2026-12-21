export * as Keys from "./keys.js"

import fs from "node:fs"
import path from "node:path"
import { Path } from "../global.js"

/**
 * LLM anahtarları. Windows'ta DPAPI ile, yalnızca bu Windows kullanıcısının açabileceği biçimde şifrelenir; klasör
 * başka bir bilgisayara kopyalanırsa anahtar yeniden girilmelidir. Anahtar yapılandırmaya, veritabanına, ortam
 * değişkenlerine veya günlüklere yazılmaz: istek çıkarken `egress.ts` tarafından eklenir.
 */

const file = () => path.join(process.env.OPENCODE_CONFIG_DIR ?? Path.config, "anahtarlar.json")

type Dpapi = (input: Uint8Array, protect: boolean) => Uint8Array

let dpapi: Dpapi | undefined

async function loadDpapi(): Promise<Dpapi> {
  if (dpapi) return dpapi
  const { dlopen, FFIType, ptr, toArrayBuffer } = await import("bun:ffi")
  const signature = {
    args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u32, FFIType.ptr],
    returns: FFIType.i32,
  } as const
  const crypt = dlopen("crypt32.dll", { CryptProtectData: signature, CryptUnprotectData: signature })
  const kernel = dlopen("kernel32.dll", { LocalFree: { args: [FFIType.ptr], returns: FFIType.ptr } })
  dpapi = (input, protect) => {
    // DATA_BLOB { DWORD cbData; BYTE* pbData } — 64 bitte 16 bayt.
    const source = new BigUint64Array([BigInt(input.length), BigInt(ptr(input))])
    const target = new BigUint64Array(2)
    const call = protect ? crypt.symbols.CryptProtectData : crypt.symbols.CryptUnprotectData
    // 1 = CRYPTPROTECT_UI_FORBIDDEN
    if (!call(ptr(source), null, null, null, null, 1, ptr(target))) throw new Error("DPAPI işlemi başarısız")
    const address = Number(target[1]) as Parameters<typeof toArrayBuffer>[0]
    const output = new Uint8Array(toArrayBuffer(address, 0, Number(target[0] & 0xffffffffn)).slice(0))
    kernel.symbols.LocalFree(target[1])
    return output
  }
  return dpapi
}

const readAll = (): Record<string, string> => {
  try {
    return JSON.parse(fs.readFileSync(file(), "utf8")) as Record<string, string>
  } catch {
    return {}
  }
}

const cache = new Map<string, string>()

export const has = (id: string) => readAll()[id] !== undefined

export async function get(id: string): Promise<string | undefined> {
  const stored = readAll()[id]
  if (stored === undefined) return
  const hit = cache.get(stored)
  if (hit !== undefined) return hit
  try {
    const bytes = Buffer.from(stored, "base64")
    const text = Buffer.from(process.platform === "win32" ? (await loadDpapi())(bytes, false) : bytes).toString("utf8")
    cache.set(stored, text)
    return text
  } catch {
    // Başka bir kullanıcı ya da bilgisayarda şifrelenmiş: anahtar yok sayılır, ekran yeniden ister.
    return
  }
}

export async function set(id: string, value: string | undefined) {
  const all = readAll()
  if (value === undefined) delete all[id]
  else {
    const bytes = Buffer.from(value, "utf8")
    all[id] = Buffer.from(process.platform === "win32" ? (await loadDpapi())(bytes, true) : bytes).toString("base64")
  }
  fs.mkdirSync(path.dirname(file()), { recursive: true })
  fs.writeFileSync(file(), JSON.stringify(all, null, 2), { mode: 0o600 })
}
