export * as UiDepo from "./ui-depo"

import { Kit } from "@opencode/core/kurum/kit"
import { Egress } from "@opencode/util/kurum/egress"
import { execFile } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

/**
 * Test ortamı akışı: test-id'leri UI projesinin uygulamaya ait bir kopyasında, kendi dalında hazırlar.
 * Kullanıcının çalışma klasörüne dokunmaz. Gönderme yalnızca kullanıcının düğmesiyle, yalnızca `otomasyon/` dalına yapılır.
 */

export interface Modul {
  readonly ad: string
  readonly dal: string
  readonly durum: "hazir" | "gonderildi" | "birlesti" | "ortamda"
  readonly uzak: string
  readonly eklenen: number
  readonly dosyalar: readonly string[]
  readonly idler: readonly string[]
  readonly sayfalar: readonly string[]
  readonly elle: number
  readonly pr?: string
  readonly not?: string
  readonly zaman: string
}

const ON_EK = "otomasyon/test-id-"
const DAL = /^(?!-)[\w./-]+$/

const git = (cwd: string, args: readonly string[], timeout = 300_000) =>
  new Promise<string>((resolve, reject) => {
    execFile("git", ["-c", "core.quotepath=false", "-c", "core.longpaths=true", ...args], { cwd, windowsHide: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (error, stdout, stderr) => {
      if (!error) return resolve(`${stdout}${args[0] === "push" ? stderr : ""}`)
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return reject(new Error("Git bulunamadı."))
      reject(new Error(anlat(`${stderr}${stdout}`.trim() || error.message)))
    })
  })

const anlat = (text: string) => {
  const line = text.split("\n").find((item) => /fatal|error|rejected/i.test(item)) ?? text.split("\n")[0]!
  if (/could not read Username|Authentication failed|403|401|terminal prompts disabled/i.test(text)) return `Git girişi yapılamadı. Bu depoya bir kez terminalden erişip girişinizi kaydedin (git ls-remote). ${line}`
  if (/tell me who you are|user\.email|empty ident/i.test(text)) return "Git'te adınız ve e-postanız tanımlı değil. git config --global user.name ve user.email ile girin."
  if (/Remote branch .* not found|couldn't find remote ref/i.test(text)) return `Test ortamının dalı depoda yok; ayarlardaki dal adını düzeltin. ${line}`
  return line.slice(0, 300)
}

const klasorMu = (value: string) => path.isAbsolute(value) && fs.existsSync(value)

/** UI deposunun adresi ve UI projesinin depo içindeki klasörü. */
async function kaynak(p: Kit.Proje) {
  let url = p.ui.trim()
  let alt = p.ortam.alt
  if (klasorMu(url)) {
    const folder = url
    url = (await git(folder, ["remote", "get-url", "origin"]).catch(() => "")).trim()
    if (!url) throw new Error("UI klasörünün uzak deposu (origin) yok. Bitbucket adresini yazın.")
    alt = (await git(folder, ["rev-parse", "--show-prefix"])).trim().replace(/\/$/, "")
  }
  if (!url || url.startsWith("-")) throw new Error("UI projesinin klasörünü ya da Bitbucket adresini yazın.")
  if (!klasorMu(url)) await adresDenetle(url)
  return { url, alt }
}

const cozulmus = (url: string) => {
  try {
    return decodeURIComponent(url).replace(/\\/g, "/")
  } catch {
    return url.replace(/\\/g, "/")
  }
}
/** Depo adresindeki sunucu; bu bilgisayardaki bir klasörse yoktur. */
export function sunucu(url: string) {
  const text = cozulmus(url)
  if (/^(?:file:|\/\/)/i.test(text)) {
    // file:///C:/depo yereldir; //sunucu/…, file://sunucu/… ve file:////sunucu/… ağ paylaşımıdır.
    const yol = text.replace(/^file:/i, "").replace(/^\/+/, "")
    return /^[a-z]:(?:\/|$)/i.test(yol) ? undefined : yol.split("/")[0]
  }
  const parsed = URL.parse(url)
  if (parsed && /^(https?|ssh):$/.test(parsed.protocol)) return parsed.hostname
  return /^(?:[\w.-]+@)?([\w.-]{2,}):(?!\/\/)/.exec(url)?.[1]
}
/** Adresin ekranda gösterilen hali; kullanıcı adı ve parola yazılmaz. */
export function gorunen(url: string) {
  const parsed = URL.parse(url)
  const text = parsed && /^(https?|ssh):$/.test(parsed.protocol) ? parsed.hostname + parsed.pathname : sunucu(url) ? url.replace(/^[^@/]*@/, "").replace(/^([\w.-]{2,}):/, "$1/") : cozulmus(url).split("/").findLast(Boolean)!
  return text.replace(/\/+$/, "").replace(/\.git$/, "")
}

/** Kaynak kodu yalnızca bu bilgisayardaki ya da iç ağdaki bir depodan alınır ve oraya gönderilir. */
export async function sunucuDenetle(url: string, klasor: string) {
  const host = sunucu(url)
  if (host) return void (await Egress.resolveAllowed(host))
  if (!/^file:/i.test(url) && !fs.existsSync(path.resolve(klasor, url))) throw new Error("Depo adresi https://, ssh:// ya da git@sunucu: ile başlamalı.")
}

export async function adresDenetle(url: string) {
  if (URL.parse(url)?.password) throw new Error("Depo adresinde parola olmasın; Git kendi kayıtlı girişinizi kullanır.")
  if (!sunucu(url)) throw new Error("Depo adresi https://, ssh:// ya da git@sunucu: ile başlamalı.")
  await sunucuDenetle(url, "")
}

const uzakDal = (p: Kit.Proje) => `refs/remotes/origin/${p.ortam.dal}`

/** Kopyayı test ortamının dalına getirir; yoksa ilk kez indirir. UI projesinin klasörünü döndürür. */
export async function tazele(p: Kit.Proje): Promise<{ readonly proje: Kit.Proje; readonly url: string }> {
  if (!DAL.test(p.ortam.dal)) throw new Error("Test ortamının beslendiği dalı yazın (örneğin develop).")
  const { url, alt } = await kaynak(p)
  const root = Kit.kopya(p)
  const present = fs.existsSync(path.join(root, ".git")) ? (await git(root, ["remote", "get-url", "origin"]).catch(() => "")).trim() : undefined
  // Kopya uygulamanındır; başka bir depoya aitse ya da yarım indiyse yeniden indirilir.
  if (present !== url) {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 })
    fs.mkdirSync(path.dirname(root), { recursive: true })
    const partial = `${root}.yeni`
    fs.rmSync(partial, { recursive: true, force: true, maxRetries: 5 })
    await git(path.dirname(root), ["clone", "-q", "--depth", "1", "--single-branch", "--branch", p.ortam.dal, "--", url, partial], 900_000)
    fs.renameSync(partial, root)
  }
  await git(root, ["fetch", "-q", "--depth", "1", "origin", `+refs/heads/${p.ortam.dal}:${uzakDal(p)}`])
  await git(root, ["checkout", "-q", "--force", "--detach", uzakDal(p)])
  const next = { ...p, ortam: { ...p.ortam, alt } }
  if (!fs.existsSync(Kit.uiKok({ ...next, mod: "ortam" }))) throw new Error(`Depoda "${alt}" klasörü yok.`)
  return { proje: next, url }
}

/** Bir modülün bütün sayfalarına eksik id'leri ekler, yalnızca id eklendiğini kanıtlar ve yerel dala commit eder. */
export async function hazirla(p0: Kit.Proje, ad: string, sayfalar: readonly { readonly ad: string; readonly dosya: string }[], sinyal?: AbortSignal): Promise<Modul | undefined> {
  const { proje: p, url } = await tazele(p0)
  const root = Kit.uiKok(p)
  const dal = `${ON_EK}${ad}`
  await git(root, ["checkout", "-q", "--force", "-B", dal, uzakDal(p)])
  const idler: string[] = []
  let elle = 0
  for (const sayfa of sayfalar) {
    const plan = path.join(p.test, "target", "flow", `${sayfa.ad}-plan.json`)
    const audit = await Kit.calistir(p, root, "audit-testids.mjs", ["--ui", root, "--entry", sayfa.dosya, "--page", sayfa.ad, "--plan", plan], sinyal, 120_000)
    const apply = audit.kod === 0 ? await Kit.calistir(p, root, "audit-testids.mjs", ["--apply", "--plan", plan], sinyal, 120_000) : audit
    if (apply.kod !== 0) throw new Error(`${sayfa.ad}: test-id eklenemedi. ${apply.cikti.trim().split("\n").at(-1)?.slice(0, 200)}`)
    const items = Kit.plan(p, sayfa.ad)?.items ?? []
    idler.push(...items.flatMap((item) => (item.applied && item.proposed && !item.proposedExpr ? [item.proposed] : [])))
    elle += items.filter((item) => !item.existing && !item.applied).length
  }
  const fark = await Kit.calistir(p, root, "id-fark.mjs", ["--kok", root, "--taban", uzakDal(p), "--json"], sinyal, 120_000)
  if (fark.kod === 2) throw new Error(`Değişiklik denetlenemedi: ${fark.cikti.trim().slice(0, 200)}`)
  const sonuc = JSON.parse(fark.cikti) as { dosyalar: { dosya: string; eklenen: number }[]; eklenen: number; baska: { dosya: string; neden: string }[] }
  if (sonuc.baska.length) throw new Error(`Test-id dışında değişiklik oluştu, gönderilmeyecek: ${sonuc.baska.map((item) => `${item.dosya} (${item.neden})`).join(", ")}`)
  if (sonuc.eklenen === 0) return
  await git(root, ["add", "--update", "--", "."])
  await git(root, ["commit", "-q", "-m", `${ad}: test otomasyonu için data-test-id ekle\n\n${sonuc.eklenen} test-id, ${sonuc.dosyalar.length} dosya. Yalnızca test-id eklendi; davranış değişmedi.`])
  return { ad, dal, durum: "hazir", uzak: url, eklenen: sonuc.eklenen, dosyalar: sonuc.dosyalar.map((item) => item.dosya), idler: [...new Set(idler)], sayfalar: sayfalar.map((item) => item.ad), elle, zaman: new Date().toISOString() }
}

/** Gönderilmeden önce kullanıcıya gösterilen fark. */
export const fark = (p: Kit.Proje, modul: Modul) => git(Kit.kopya(p), ["diff", "--unified=1", uzakDal(p), `refs/heads/${modul.dal}`]).then((text) => text.slice(0, 400_000))

/** Dalı Bitbucket'a gönderir. Zorla göndermez; ana dallara gönderemez. */
export async function gonder(p: Kit.Proje, modul: Modul): Promise<Modul> {
  if (!new RegExp(`^${ON_EK}[a-z0-9-]+$`).test(modul.dal)) throw new Error("Yalnızca otomasyon dalı gönderilebilir.")
  const root = Kit.kopya(p)
  const { url } = await kaynak(p)
  const remote = (await git(root, ["remote", "get-url", "origin"])).trim()
  if (remote !== url || modul.uzak !== url) throw new Error("UI deposunun adresi değişmiş. Sayfaları yeniden bulup id'leri yeniden hazırlayın.")
  let dal = modul.dal
  for (let attempt = 2; ; attempt++) {
    try {
      const output = await git(root, ["push", "origin", `refs/heads/${modul.dal}:refs/heads/${dal}`])
      const host = URL.parse(url)?.hostname
      const pr = output.match(/https?:\/\/[^\s]+/g)?.find((item) => URL.parse(item)?.hostname === host)
      return { ...modul, dal, durum: "gonderildi", ...(pr ? { pr } : {}), zaman: new Date().toISOString() }
    } catch (error) {
      // Uzakta aynı adda eski bir dal kalmışsa üstüne yazılmaz; yeni ad denenir.
      if (attempt > 6 || !/rejected|non-fast-forward|fetch first|stale info/i.test(String(error))) throw error
      dal = `${modul.dal}-${attempt}`
    }
  }
}

/** Id'ler test ortamının dalına girmiş mi (merge, squash ya da rebase fark etmez). */
export async function birlestiMi(p: Kit.Proje, modul: Modul) {
  const root = Kit.kopya(p)
  await git(root, ["fetch", "-q", "--depth", "1", "origin", `+refs/heads/${p.ortam.dal}:${uzakDal(p)}`])
  const text = (await Promise.all(modul.dosyalar.map((file) => git(root, ["show", `${uzakDal(p)}:${[p.ortam.alt, file].filter(Boolean).join("/")}`]).catch(() => "")))).join("\n")
  return modul.idler.length > 0 && modul.idler.every((id) => text.includes(id))
}

/**
 * Test ortamındaki uygulamanın dosyalarında id'leri arar; giriş yapmaz, yalnızca herkese açık sayfa ve betikleri okur.
 * Bulunamaması "çıkmadı" demek olmayabilir: betik adları koddan çıkmayabilir. O durumda kullanıcı elle bildirir.
 */
export async function ortamdaMi(p: Kit.Proje, idler: readonly string[]) {
  const base = URL.parse(p.ortam.adres)
  if (!base) throw new Error("Test ortamının adresini yazın.")
  const wanted = new Set(idler)
  const total = wanted.size
  const seen = new Set<string>()
  let queue = [base.href.split("#")[0]!, new URL("asset-manifest.json", base).href]
  let okunan = 0
  let bytes = 0
  const signal = AbortSignal.timeout(45_000)
  while (queue.length && wanted.size && okunan < 400 && bytes < 80_000_000) {
    const batch = queue.splice(0, 6).filter((url) => !seen.has(url) && seen.add(url))
    const found = await Promise.all(
      batch.map(async (url) => {
        try {
          const response = await Egress.siteFetch(url, signal)
          if (!response.ok) return []
          const text = await response.text()
          okunan++
          bytes += text.length
          for (const id of wanted) if (text.includes(id)) wanted.delete(id)
          return [...text.matchAll(/["'`(=]\s*((?:https?:\/\/|\.{0,2}\/)?[\w@~%./-]+\.(?:m?js|jsx|tsx?)(?:\?[^"'`\s)]*)?)["'`)\s>]/g)].flatMap((match) => {
            const next = [URL.parse(match[1]!, url), URL.parse(match[1]!, base.href)].filter((item) => item?.host === base.host)
            return next.map((item) => item!.href)
          })
        } catch {
          return []
        }
      }),
    )
    queue = [...queue, ...new Set(found.flat())].filter((url) => !seen.has(url))
  }
  if (okunan === 0) throw new Error(`Test ortamına ulaşılamadı: ${base.host}`)
  return { bulunan: total - wanted.size, toplam: total, okunan, ortamda: total > 0 && wanted.size <= Math.floor(total * 0.1) }
}
