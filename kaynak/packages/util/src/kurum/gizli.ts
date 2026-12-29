export * as Gizli from "./gizli.js"

import { createHmac, randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { Settings } from "./settings.js"

/**
 * Parola, anahtar gibi gizli değerleri modele giden metinde yer tutucuyla (`GIZLI_1a2b3c4d5e`) değiştirir. Dosyalar,
 * arayüz ve yerel sohbet kaydı değişmez; yalnızca LLM isteği değişir. Ajan yer tutucuyu bir dosya düzenlemesinde aynen
 * geri yazarsa yerine gerçek değer konur, bu yüzden ayar dosyaları parola görülmeden düzenlenebilir.
 *
 * Değerler kalıpla bulunur, kesin bir engel değildir: adı parola ya da anahtar olmayan bir alandaki gizli değer bulunamaz.
 * Kural dosya türüne göre değişir. Ayar dosyasında `password: x` her zaman gizlenir; kodda yalnızca tırnak içinde ve parolaya
 * benzeyen metin gizlenir ki `password: string` ya da `getPassword()` okunabilsin.
 */

const YER_TUTUCU = /GIZLI_[0-9a-f]{10}/g
export const NOT =
  "[Secrets are shown as GIZLI_… placeholders. Keep them exactly as they are when you edit this file: the real value is put back. Do not use them in commands or copy them to other files.]"

// ---- yer tutucular ----

const degerler = new Map<string, string>()
let tuz: Buffer | undefined
/** Kuruluma özel tuz: yer tutucudan parola tahmin edilemez, yeniden açılışta da aynı kalır. */
function salt() {
  if (tuz) return tuz
  const file = path.join(Settings.root(), "state", "gizli-tuz")
  const read = () => {
    try {
      const found = fs.readFileSync(file)
      return found.length === 32 ? found : undefined
    } catch {
      return undefined
    }
  }
  const created = randomBytes(32)
  tuz = read()
  if (tuz) return tuz
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, created, { flag: "wx", mode: 0o600 })
  } catch {
    // Aynı anda açılan başka bir süreç yazmış olabilir; yazılamazsa tuz yalnızca bu oturumda geçerlidir.
  }
  return (tuz = read() ?? created)
}

function ortu(value: string) {
  const name = `GIZLI_${createHmac("sha256", salt()).update(value).digest("hex").slice(0, 10)}`
  degerler.set(name, value)
  return name
}

// ---- hangi ad, hangi değer ----

const PAROLA_ADI = /(?:password|passwd|passphrase|passcode|pwd|parola|[sş]ifre)\d*$|(?:^|[-_.])pass\d*$|[a-z]Pass\d*$/i
const ANAHTAR_ADI =
  /(?:secret|token|credentials?|_auth|(?:api|access|secret|private|signing|encryption|master|account|shared)[-_.]?key)\d*$/i
export const gizliAd = (name: string) => PAROLA_ADI.test(name) || ANAHTAR_ADI.test(name)

/** Gerçek değer değil: boş, yer tutucu, başka yerden okunan değer. */
const BOS =
  /^(?:|~|null|nil|none|undefined|true|false|yes|no|on|off|\*+|x{3,}|\.{3,}|<[^<>]*>|%[\w.]+%|@[\w.-]+@|\{\{.*\}\}|\$\{\{.*\}\}|\$\(.*\)|#\{.*\}|\$(?:\w+|@)|\$\{[^}:]+\}|\[?REDACTED\]?|GIZLI_[0-9a-f]{10})$/i

/** Türü bilinmeyen metinde ve kodda: değer gerçekten parolaya ya da anahtara benziyor mu? */
function benzer(name: string, value: string) {
  if (value.length < 4 || value.length > 4096 || /[\s(){}<>]/.test(value) || BOS.test(value)) return false
  // `form.password`, `login.password.label`: kod ya da çeviri anahtarı.
  if (/^[\p{L}_$][\p{L}\p{N}_$]*(?:\.[\p{L}_$][\p{L}\p{N}_$]*)+$/u.test(value)) return false
  const letter = /\p{L}/u.test(value)
  const digit = /\d/.test(value)
  if (PAROLA_ADI.test(name)) return !letter ? digit : value.length >= 6 && (digit || /[^\p{L}\p{N}._-]/u.test(value))
  return letter && digit && value.length >= 16
}

// ---- satır kuralları ----

type Tur = "ayar" | "yaml" | "xml" | "kod" | "serbest"

const AYAR =
  /(?:^|[\\/])(?:\.env(?:\.[\w-]+)*|[\w-]+\.env|\.npmrc|\.yarnrc|[._]netrc|\.pgpass|credentials|Dockerfile(?:\.[\w-]+)?)$|\.(?:properties|ini|cfg|conf|cnf|toml|tfvars|sh|bash|cmd|bat)$/i
/** Adından ayar olduğu belli olan JSON; öteki JSON'larda `"password": "Şifreniz"` gibi arayüz metni bulunur. */
const JSON_AYAR = /(?:^|[\\/])(?:appsettings|application|config|settings|credentials?|secrets?|connections?|datasources?|database|db|env|launch)[\w.-]*\.jsonc?$/i
/** Çeviri dosyalarında `login.password=Şifre` bir parola değildir. */
const CEVIRI =
  /(?:^|[\\/._-])(?:messages?|validationmessages|i18n|locales?|lang(?:uages?)?|translations?|strings|labels|dil|ceviri|metinler)(?:[\\/._-]|$)/i
export function tur(file: string | undefined): Tur {
  if (!file) return "serbest"
  const yaml = /\.ya?ml$/i.test(file)
  if (yaml || AYAR.test(file) || JSON_AYAR.test(file)) return CEVIRI.test(file) || /\.env\.(?:example|sample|template|ornek)$/i.test(file) ? "serbest" : yaml ? "yaml" : "ayar"
  if (/\.(?:xml|config|jsp|xhtml)$/i.test(file)) return "xml"
  return /\.[a-z0-9]{1,8}$/i.test(file) ? "kod" : "serbest"
}

const IPUCU = /pass|pwd|parola|[sş]ifre|secret|token|key|credential|_auth/i
// Başındaki koşul ve uzunluk sınırı uzun, tek parça metinde (base64) aramanın karesel sürmesini önler.
const ESLE = /(?<![\p{L}\p{N}_.-])([\p{L}\p{N}_.-]{1,80})(["'`\]]?\s{0,20}(?:=|:)\s{0,20})/gu
const BASTA = /^\s*(?:[-+]\s*)?(?:export\s+|set\s+|\$env:|ENV\s+|ARG\s+)?["'`]?(?:\/\/[^\s=]*:)?$/i

/** `${AD:varsayılan}` biçiminde yalnızca varsayılan değer gizlidir. */
function yerlestir(value: string) {
  const fallback = /^(\$\{[^}:]+:-?)([^}]*)(\})$/.exec(value)
  if (fallback) return BOS.test(fallback[2]!) ? value : `${fallback[1]}${ortu(fallback[2]!)}${fallback[3]}`
  return BOS.test(value) ? value : ortu(value)
}

/** Satırdaki `ad = değer` çiftleri. `kesin`: ayar dosyası, değerin parolaya benzemesi gerekmez. */
function ciftler(line: string, kesin: boolean, yaml: boolean) {
  let out = ""
  let last = 0
  for (const match of line.matchAll(ESLE)) {
    if (match.index < last || !gizliAd(match[1]!)) continue
    const start = match.index + match[0].length
    const rest = line.slice(start)
    const quote = /^["'`]/.exec(rest)?.[0]
    let value: string
    if (quote) {
      const end = rest.indexOf(quote, 1)
      value = end < 0 ? rest.slice(1) : rest.slice(1, end)
    } else if (kesin && BASTA.test(line.slice(0, match.index))) {
      value = rest.replace(/\s+#.*$/, "").trimEnd()
      // YAML'da iç içe değer, çok satırlı metin ya da başvuru.
      if (yaml && /^[{[|>&*!]/.test(value)) continue
    } else value = /^[^\s"'`&;,|<>(){}\]]*/.exec(rest)![0]
    // `token: 3600` süre, `password-count: 3` sayıdır; parola alanındaki sayı ise parola olabilir.
    if (kesin ? /^\d+[a-z]{0,2}$/i.test(value) && !PAROLA_ADI.test(match[1]!) : !benzer(match[1]!, value) && !/^\$\{[^}:]+:/.test(value)) continue
    const at = start + (quote ? 1 : 0)
    out += line.slice(last, at) + yerlestir(value)
    last = at + value.length
  }
  return out + line.slice(last)
}

const kodSatiri = (line: string) =>
  line
    // password = "Abc123!", "password": "Abc123!"
    .replace(/(?<![\p{L}\p{N}_.-])([\p{L}\p{N}_.-]{1,80})(["'`]?\s{0,20}(?:=>|:=|=|:)\s{0,20})(["'`])([^"'`\n]{1,400})\3/gu, (all, name: string, middle: string, quote: string, value: string) =>
      gizliAd(name) && benzer(name, value) ? `${name}${middle}${quote}${ortu(value)}${quote}` : all,
    )
    // setPassword("Abc123!")
    .replace(/(?<![\p{L}\p{N}_])([\p{L}\p{N}_]{1,80})(\(\s{0,20})(["'`])([^"'`\n]{1,400})\3(?=\s{0,20}\))/gu, (all, name: string, middle: string, quote: string, value: string) =>
      gizliAd(name) && benzer(name, value) ? `${name}${middle}${quote}${ortu(value)}${quote}` : all,
    )

const xmlSatiri = (line: string) =>
  line
    // <password>x</password>
    .replace(/<([\w:.-]{1,80})(\s[^<>]{0,400})?>([^<>]{1,400})<\/\1>/g, (all, name: string, rest: string | undefined, value: string) =>
      gizliAd(name) ? `<${name}${rest ?? ""}>${yerlestir(value.trim())}</${name}>` : all,
    )
    // name="db.password" value="x"
    .replace(/((?:name|key|id)\s{0,5}=\s{0,5}(["'])([^"']{1,120})\2\s{1,20}value\s{0,5}=\s{0,5}(["']))([^"']{0,400})(?=\4)/gi, (all, head: string, _q: string, name: string, _r: string, value: string) =>
      gizliAd(name) ? `${head}${yerlestir(value)}` : all,
    )
    // <property name="password">x</property>; <string name="password">Parola</string> çeviridir.
    .replace(/(<(?!string\b)[\w:.-]{1,80}\s[^<>]{0,200}?(?:name|key)\s{0,5}=\s{0,5}(["'])([^"']{1,120})\2[^<>]{0,200}>)([^<>]{1,400})(?=<\/)/g, (all, head: string, _q: string, name: string, value: string) =>
      gizliAd(name) ? `${head}${yerlestir(value.trim())}` : all,
    )
    // password="x"
    .replace(/(?<![\w:.-])([\w:.-]{1,80})(\s{0,5}=\s{0,5})(["'])([^"']{1,400})\3/g, (all, name: string, middle: string, quote: string, value: string) =>
      gizliAd(name) ? `${name}${middle}${quote}${yerlestir(value)}${quote}` : all,
    )

function satir(line: string, kind: Tur) {
  if (!IPUCU.test(line)) return line
  if (kind === "xml") return xmlSatiri(line)
  if (kind === "kod") return kodSatiri(line)
  return ciftler(line, kind !== "serbest", kind === "yaml")
}

/** Türden bağımsız, biçiminden belli olan gizli değerler. */
function belirgin(text: string) {
  return (
    text
      .replace(/-----BEGIN ([A-Z0-9 ]{0,40})PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----|$)/g, "-----BEGIN $1PRIVATE KEY----- [hidden]")
      .replace(/(authorization["']?\s{0,5}[:=]\s{0,5}["']?(?:bearer|basic|token)\s{1,5})([^\s"',;]{4,4096})/gi, (all, head: string, value: string) => (BOS.test(value) || /^[${<]/.test(value) ? all : head + ortu(value)))
      .replace(/(?<![\w.-])(bearer\s{1,5})([A-Za-z0-9._~+/=-]{20,4096})/gi, (all, head: string, value: string) => (/\d/.test(value) ? head + ortu(value) : all))
      .replace(/(?<![\w-])eyJ[\w-]{10,4096}\.[\w-]{10,8192}\.[\w-]{10,4096}/g, (value) => ortu(value))
      .replace(/(?<![\w-])(?:gh[pousr]_[A-Za-z0-9]{20,255}|github_pat_\w{20,255}|glpat-[\w-]{16,255}|xox[abprs]-[\w-]{10,255}|AKIA[0-9A-Z]{16}|BBDC-[A-Za-z0-9+/=]{16,255}|ATATT[\w=-]{20,1024}|npm_[A-Za-z0-9]{30,255})/g, (value) => ortu(value))
      // https://kullanici:parola@sunucu
      .replace(/(?<![a-z0-9+.-])([a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@"']{1,200}:)([^\s@/"']{1,200})(?=@)/gi, (all, head: string, value: string) => (BOS.test(value) ? all : head + yerlestir(value)))
      .replace(/(jdbc:oracle:\w{2,8}:[^\s/@"']{1,100}\/)([^\s@"']{1,200})(?=@)/gi, (_, head: string, value: string) => head + yerlestir(value))
      .replace(/(\bidentified\s{1,5}by\s{1,5}["']?)([^\s"';]{4,200})/gi, (all, head: string, value: string) => (/^(?:values|externally|globally|password)$/i.test(value) ? all : head + yerlestir(value)))
      // Spring: @Value("${db.password:Abc123}")
      .replace(/(\$\{([\w.-]{1,120}):)([^}\s]{1,200})(?=\})/g, (all, head: string, name: string, value: string) => (gizliAd(name) && !BOS.test(value) ? head + ortu(value) : all))
  )
}

const NUMARA = /^(\s*(?:Line )?\d+(?: \([^)]{0,80}\))?: ?)([\s\S]*)$/

/** `numarali`: satırlar "12: ..." ya da "  Line 12: ..." diye başlar (read ve grep çıktısı). */
function metin(text: string, first: Tur, options: { readonly numarali?: boolean; readonly basliklar?: "grep" | "komut" } = {}) {
  let kind = first
  /** Kubernetes: `- name: DB_PASSWORD` satırından sonraki `value: ...`. */
  let named = false
  const lines = text.split("\n").map((raw) => {
    if (options.basliklar === "grep") {
      const heading = /^(\S.*):\r?$/.exec(raw)?.[1]
      if (heading) {
        kind = tur(heading)
        return raw
      }
    }
    if (options.basliklar === "komut") {
      const file = /^(?:\+\+\+|---) (?:[ab]\/)?(\S+)/.exec(raw)?.[1]
      if (file && file !== "/dev/null") {
        kind = tur(file)
        return raw
      }
      // grep -n, findstr /n: "src/application.yml:12:password: x"
      const located = /^((?:[A-Za-z]:)?[^\s:"']{1,300}\.[A-Za-z]{1,10}:(?:\d{1,7}:)?)(.*)$/s.exec(raw)
      const place = located && tur(located[1]!.replace(/:(?:\d+:)?$/, ""))
      if (located && place !== "serbest" && place !== "kod") return located[1] + satir(located[2]!, place!)
    }
    const numbered = options.numarali ? NUMARA.exec(raw) : null
    const [head, line] = numbered ? [numbered[1]!, numbered[2]!] : ["", raw]
    if (kind === "yaml" && named && /^\s*value\s*:/.test(line)) {
      named = false
      return head + line.replace(/(value\s*:\s*)(["']?)([^"'\s][^"']*)/, (_, before: string, quote: string, value: string) => `${before}${quote}${yerlestir(value.trim())}`)
    }
    const name = kind === "yaml" ? /^\s*(?:-\s*)?name\s*:\s*["']?([\w.-]+)/.exec(line)?.[1] : undefined
    if (name !== undefined) named = gizliAd(name)
    return head + satir(line, kind)
  })
  return belirgin(lines.join("\n"))
}

// ---- LLM isteği ----

interface Parca {
  readonly type: string
}
interface Mesaj {
  readonly role: string
  readonly content: string | ReadonlyArray<Parca>
}
type Cagri = { readonly name: string; readonly input: unknown }

const alan = (input: unknown, ...names: string[]) => {
  if (typeof input !== "object" || input === null) return undefined
  const found = names.map((name) => (input as Record<string, unknown>)[name]).find((value) => typeof value === "string")
  return found as string | undefined
}
const dosyaAlani = (input: unknown) => alan(input, "path", "filePath", "file_path")

/** Komut bir ayar dosyası gösteriyorsa (`type application.yml`) çıktısı o dosyanın kuralıyla okunur. */
function komutTuru(command: string | undefined): Tur {
  for (const [word] of (command ?? "").matchAll(/[^\s"'|;&<>()=]+/g)) {
    const kind = tur(word)
    if (kind === "ayar" || kind === "yaml" || kind === "xml") return kind
  }
  return "serbest"
}

function aracMetni(call: Cagri | undefined, name: string, text: string) {
  if (name === "read") return metin(text, tur(dosyaAlani(call?.input) ?? /^Read file (.+?), (?:line|\d)/.exec(text)?.[1]), { numarali: true })
  if (name === "grep") return metin(text, "serbest", { numarali: true, basliklar: "grep" })
  if (name === "shell") return metin(text, komutTuru(alan(call?.input, "command")), { basliklar: "komut" })
  if (name === "edit" || name === "write") return metin(text, tur(dosyaAlani(call?.input)), { basliklar: "komut" })
  return metin(text, "serbest")
}

const notlu = (before: string, after: string) => (before === after ? before : `${after}\n\n${NOT}`)

function derin(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === "string") return change(value)
  if (Array.isArray(value)) return value.map((item) => derin(item, change))
  if (typeof value !== "object" || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, derin(item, change)]))
}

function sonuc(part: Parca, call: Cagri | undefined): Parca {
  const { name, result } = part as unknown as { name: string; result: { type: string; value: unknown } }
  const change = (text: string) => notlu(text, aracMetni(call, name, text))
  const value =
    result.type === "content" && Array.isArray(result.value)
      ? result.value.map((item: { type?: string; text?: unknown }) => (item.type === "text" && typeof item.text === "string" ? { ...item, text: change(item.text) } : item))
      : derin(result.value, change)
  return { ...part, result: { ...result, value } } as Parca
}

/** Kullanıcının elle yazdığı metne dokunulmaz: test parolasını bilerek vermiş olabilir. Eklediği dosya ve çalıştırdığı komut gizlenir. */
function kullaniciMetni(text: string) {
  // Seçili satırlar eklenince ad "application.yml:3-5" biçimindedir.
  const file = /^\s*Attached file: (.+)/.exec(text)?.[1]?.trim().replace(/(?::|#L?)\d+(?:-L?\d+)?$/, "")
  if (file) return notlu(text, metin(text, tur(file)))
  const command =
    /^The following shell command was executed by the user:\n\nCommand:\n([\s\S]*?)\n\nOutput:\n/.exec(text)?.[1] ??
    /^(?:The following shell command was executed by the user:\n)?<[\w-]+ kind="shell"[^>]*? command="([^"]*)/.exec(text)?.[1]
  return command === undefined ? text : notlu(text, metin(text, komutTuru(command), { basliklar: "komut" }))
}

const parcalar = <M extends Mesaj>(message: M, change: (part: Parca) => Parca): M =>
  typeof message.content === "string" ? message : { ...message, content: message.content.map(change) }

/** İsteğin mesajlarını gizli değerleri değiştirilmiş olarak döndürür; verilen mesajları değiştirmez. */
export function mesajlar<M extends Mesaj>(messages: ReadonlyArray<M>): M[] {
  const calls = new Map<string, Cagri>()
  return messages.map((message) => {
    if (message.role === "assistant")
      return parcalar(message, (part) => {
        if (part.type !== "tool-call") return part
        const call = part as unknown as Cagri & { readonly id: string }
        calls.set(call.id, call)
        // Bu özellikten önce yazılmış sohbetlerde ajanın kendi düzenlemesi de parolayı içerebilir.
        if (call.name !== "edit" && call.name !== "write") return part
        const kind = tur(dosyaAlani(call.input))
        return { ...part, input: derin(call.input, (text) => (text.length > 6 ? metin(text, kind) : text)) } as Parca
      })
    if (message.role === "tool")
      return parcalar(message, (part) => (part.type === "tool-result" ? sonuc(part, calls.get((part as unknown as { id: string }).id)) : part))
    if (message.role === "user") {
      if (typeof message.content === "string") return { ...message, content: kullaniciMetni(message.content) }
      return parcalar(message, (part) => (part.type === "text" ? ({ ...part, text: kullaniciMetni((part as unknown as { text: string }).text) } as Parca) : part))
    }
    return message
  })
}

// ---- dışa aktarma ----

/** Kod bloğunun dili yerine geçen dosya adı. */
const BLOK: Record<string, string> = { yaml: "a.yaml", yml: "a.yaml", properties: "a.properties", ini: "a.ini", env: ".env", toml: "a.toml", xml: "a.xml" }

/** Yanıtta geçen etiketli değer: "**Parola:** x", "Veritabanı şifresi: x", "| Token | x |". */
const ETIKETLI = /((?:parola|[şs]ifre|password|passwd|pwd|secret|token|api[ _-]?key|anahtar)\p{L}{0,12}[*_`"'\s]{0,6}[:=|][*_`"'\s]{0,6})([^\s*`"'|]{4,200})/giu

/** Sohbet Jira'ya ya da maile aktarılırken: gizli değerler ve modelin gördüğü yer tutucular **** olur. */
export function disari(text: string) {
  let blok: string | undefined
  const bolumler: { kind: Tur; satirlar: string[] }[] = [{ kind: "serbest", satirlar: [] }]
  for (const line of text.split("\n")) {
    const fence = /^\s*(```+|~~~+)\s*([\w-]*)/.exec(line)
    if (fence && blok === undefined) {
      blok = fence[1]!
      bolumler.at(-1)!.satirlar.push(line)
      bolumler.push({ kind: fence[2] ? tur(BLOK[fence[2].toLowerCase()] ?? "a.java") : "serbest", satirlar: [] })
    } else if (fence && blok !== undefined && fence[1]!.startsWith(blok)) {
      blok = undefined
      bolumler.push({ kind: "serbest", satirlar: [line] })
    } else bolumler.at(-1)!.satirlar.push(line)
  }
  const gizli = bolumler.filter((item) => item.satirlar.length).map((item) => metin(item.satirlar.join("\n"), item.kind)).join("\n")
  let sayi = gizli.match(YER_TUTUCU)?.length ?? 0
  const temiz = gizli.replace(YER_TUTUCU, "****").replace(ETIKETLI, (all, head: string, value: string) => {
    if (!benzer(/parola|ifre|pass|pwd/i.test(head) ? "password" : "token", value.replace(/[.,;)]+$/, ""))) return all
    sayi++
    return `${head}****`
  })
  return { metin: temiz, sayi }
}

// ---- ajanın yazdığı ----

export const iceriyor = (input: unknown) => {
  YER_TUTUCU.lastIndex = 0
  return YER_TUTUCU.test(JSON.stringify(input) ?? "")
}

/**
 * Düzenleme girdisindeki yer tutucuların yerine gerçek değeri koyar. Değer yalnızca zaten içinde bulunduğu dosyaya geri
 * yazılabilir; başka bir dosyaya kopyalanamaz.
 */
export function geri(input: unknown, current: string | undefined): { readonly input: unknown } | { readonly error: string } {
  const names = [...new Set((JSON.stringify(input) ?? "").match(YER_TUTUCU) ?? [])]
  const unknown = names.filter((name) => !degerler.has(name))
  if (unknown.length) return { error: `${unknown.join(", ")} is not a known placeholder. Read the file again and copy the placeholder exactly.` }
  const foreign = names.filter((name) => !current?.includes(degerler.get(name)!))
  if (foreign.length)
    return { error: `${foreign.join(", ")} stands for a hidden secret that is not in this file. Secrets cannot be copied into another file; refer to a configuration key or an environment variable instead.` }
  return { input: derin(input, (text) => text.replace(YER_TUTUCU, (name) => degerler.get(name) ?? name)) }
}
