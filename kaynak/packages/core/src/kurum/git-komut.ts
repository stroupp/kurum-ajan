export * as GitKomut from "./git-komut.js"

import { execFile } from "node:child_process"
import path from "node:path"
import { ShellScan } from "../shell/scan.js"
import { ShellSelect } from "../shell/select.js"

/**
 * Ajanın komutlarındaki git çağrılarını çözer. İzin kuralları metne göre eşleşir: `git -C . push` "git push *" yasağına
 * takılmıyor, `git branch -D x` ve `git log > dosya` ise sorulmadan çalışan "git branch *", "git log *" kurallarına giriyordu.
 *
 * Bir engel değil, kaza önleyicidir. Betik, takma ad ve kanca içinden yapılan göndermeyi `ortam` git'in kendi ayarıyla durdurur.
 */

interface Komut {
  readonly resource: string
  /** Tırnakları çözülmüş sözler; yönlendirmeler ve heredoc metni bunların dışındadır. */
  readonly words: readonly string[]
  readonly rawWords: readonly string[]
}

const powershell = (text: string): readonly Komut[] => {
  const result = ShellScan.scanPowerShell(text)
  return result.kind === "scanned" ? result.commands : []
}
const bash = (text: string): readonly Komut[] => {
  const result = ShellScan.scan(text, "bash")
  return result.kind === "scanned" ? result.commands : []
}
/** Tırnak içinde başka bir kabuğa verilen metin; cmd ters bölüyü PowerShell gibi okur. */
const icMetin = (text: string, derinlik: number) => [...powershell(text), ...bash(text)].flatMap((komut) => cagrilar(komut.words, derinlik + 1))

interface Cagri {
  readonly alt: string
  readonly args: readonly string[]
  /** `-c ad=değer` ile verilen ayarlar. */
  readonly ayar: readonly string[]
}

/** Değerini ayrı sözle alan genel seçenekler. */
const DEGERLI = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env", "--attr-source"])
function coz(args: readonly string[], derinlik: number): Cagri[] {
  const ayar: string[] = []
  let i = 0
  for (; i < args.length && args[i]!.startsWith("-"); i++) {
    if (args[i] === "-c") ayar.push(args[i + 1] ?? "")
    if (DEGERLI.has(args[i]!)) i++
  }
  const alt = args[i]?.toLowerCase()
  if (!alt) return []
  const kalan = args.slice(i + 1)
  const ic =
    alt === "submodule" && kalan.includes("foreach")
      ? icMetin(kalan.slice(kalan.indexOf("foreach") + 1).filter((item) => item !== "--recursive").join(" "), derinlik)
      : alt === "bisect" && kalan[0] === "run"
        ? cagrilar(kalan.slice(1), derinlik + 1)
        : alt === "rebase"
          ? kalan.flatMap((item, n) => (item === "-x" || item === "--exec" ? icMetin(kalan[n + 1] ?? "", derinlik) : item.startsWith("--exec=") ? icMetin(item.slice(7), derinlik) : []))
          : []
  return [{ alt, args: kalan, ayar }, ...ic]
}

/** Ardından gelen komutu çalıştıranlar ve değerini ayrı sözle alan seçenekleri. */
const SARAN: Record<string, RegExp> = {
  env: /^(?:-[uCS]|--unset|--chdir)$/,
  sudo: /^-[ughpCTUr]$/,
  xargs: /^-[InPLdsEa]$/,
  nice: /^-n$/,
  timeout: /^-[ks]$/,
  time: /^-[of]$/,
  exec: /^-a$/,
  stdbuf: /^-[ioe]$/,
  command: /^$/,
  builtin: /^$/,
  nohup: /^$/,
  winpty: /^$/,
  setsid: /^$/,
  npx: /^(?:-p|--package)$/,
}
const programAdi = (word: string) => word.replace(/^.*[\\/]/, "").replace(/\.(?:exe|cmd|bat)$/i, "").toLowerCase()

/** Komutun yaptığı git çağrıları; `cmd /c "git …"`, `powershell -c`, `bash -c`, `env A=1 git …` ve `Start-Process git` içindekiler dahil. */
function cagrilar(words: readonly string[], derinlik = 0): Cagri[] {
  if (!words[0] || derinlik > 4) return []
  const program = programAdi(words[0])
  const kalan = words.slice(1)
  if (program === "git") return coz(kalan, derinlik)
  const tireli = /^git-(push|send-pack|http-push)$/.exec(program)?.[1]
  if (tireli) return [{ alt: tireli, args: kalan, ayar: [] }]
  if (Object.hasOwn(SARAN, program)) {
    // `command -v git` yalnızca programın yerini yazar.
    if (program === "command" && /^-[vV]$/.test(kalan[0] ?? "")) return []
    let i = 0
    for (; i < kalan.length && (kalan[i]!.startsWith("-") || /^[A-Za-z_]\w*=/.test(kalan[i]!)); i++) if (SARAN[program]!.test(kalan[i]!)) i++
    return cagrilar(kalan.slice(program === "timeout" ? i + 1 : i), derinlik + 1)
  }
  if (program === "find") return kalan.flatMap((word, i) => (/^-(?:exec|ok)(?:dir)?$/.test(word) ? cagrilar(kalan.slice(i + 1), derinlik + 1) : []))
  if (/^(?:bash|sh|zsh|dash|ash|ksh)$/.test(program)) {
    const yer = kalan.findIndex((word) => /^-[a-z]*c$/.test(word))
    return yer < 0 ? [] : icMetin(kalan[yer + 1] ?? "", derinlik)
  }
  if (program === "cmd") {
    const yer = kalan.findIndex((word) => /^\/{1,2}[ck]$/i.test(word))
    return yer < 0 ? [] : icMetin(kalan.slice(yer + 1).join(" "), derinlik)
  }
  if (program === "powershell" || program === "pwsh") {
    const yer = kalan.findIndex((word) => /^-c(?:o(?:m(?:m(?:a(?:nd?)?)?)?)?)?$/i.test(word))
    const ilk = yer >= 0 ? yer + 1 : kalan.findIndex((word, i) => !word.startsWith("-") && !/^-(?:ex|ep|w|v|inputformat|outputformat|config|psconsole)/i.test(kalan[i - 1] ?? ""))
    return ilk < 0 || /^-f(?:ile)?$/i.test(kalan[ilk - 1] ?? "") ? [] : icMetin(kalan.slice(ilk).join(" "), derinlik)
  }
  if (/^(?:wsl|eval|invoke-expression|iex)$/.test(program)) return icMetin(kalan.filter((word) => !/^(?:--|-e|--exec|-Command)$/i.test(word)).join(" "), derinlik)
  if (/^(?:start-process|saps|start)$/.test(program)) {
    // Start-Process git -ArgumentList push,origin
    const yer = kalan.findIndex((word) => programAdi(word) === "git")
    if (yer < 0) return []
    const sonra = kalan.slice(yer + 1)
    const liste = sonra.findIndex((word) => /^-a(?:rg\w*)?$/i.test(word))
    return coz(sonra.slice(liste + 1).flatMap((word) => word.split(/[\s,]+/).filter(Boolean)), derinlik)
  }
  return []
}

/** Uzak depoya gönderen çağrı mı. */
const gonderen = ({ alt, args, ayar }: Cagri) =>
  alt === "push" ||
  alt === "send-pack" ||
  alt === "http-push" ||
  ((alt === "subtree" || alt === "lfs") && args[0] === "push") ||
  (alt === "svn" && args[0] === "dcommit") ||
  (alt === "flow" && args.includes("publish")) ||
  ayar.some((item) => /^alias\.[^=]+=.*\b(?:push|send-pack)\b/i.test(item))

export const GONDEREMEZ =
  "git push ajana kapalı. Commit hazırsa kullanıcıya söyle; Git panelindeki Gönder düğmesiyle kendisi gönderir. Başka bir yolla göndermeyi deneme."

/** Varsayılan kuralların sormadan çalıştırdığı komutlar (cli/src/kurum/defaults.ts). */
const SERBEST = /^(?:git (?:status|diff|log|show|branch)|ls|dir|Get-ChildItem|pwd|java -version|mvn (?:-v|-version)|node -v)(?=\s|$)/i
/** Çıktının atıldığı ya da başka akışa verildiği hedefler dosya değildir. */
const AKIS = /^(?:&\s*[\d-]+|\$null|nul|\/dev\/(?:null|stdout|stderr))$/i

/** Çıktının yazılacağı dosyalar: kaynaktan sözler çıkarılınca geriye yönlendirmeler kalır. */
function yazilan({ resource, rawWords }: Komut) {
  let kalan = ""
  let yer = 0
  for (const word of rawWords) {
    const bas = resource.indexOf(word, yer)
    if (bas < 0) continue
    kalan += `${resource.slice(yer, bas)} `
    yer = bas + word.length
  }
  kalan += resource.slice(yer)
  return [...kalan.matchAll(/>{1,2}\|?\s*(&?\s*(?:"[^"]*"|'[^']*'|[^\s"'<>|;&]+))/g)].map((match) => match[1]!.replace(/["']/g, "")).filter((hedef) => !AKIS.test(hedef))
}

/** Bash'in açtığı `{a,b}`; `git branch {-D,x}` içindeki seçenek de görülsün. */
function genislet(word: string, sinir = 64): string[] {
  const match = /^([^{}]*)\{([^{}]*,[^{}]*)\}(.*)$/s.exec(word)
  if (!match) return [word]
  return match[2]!.split(",").flatMap((parca) => genislet(`${match[1]}${parca}${match[3]}`, sinir)).slice(0, sinir)
}

/** Komutun baktığı, proje dışında olabilecek yollar. `kesin`: ev klasörü ya da kayıt defteri gibi, çözmeye gerek olmayanlar. */
interface Bakilan {
  readonly yollar: readonly string[]
  readonly kesin: boolean
}
/** `yer`: önceki `cd` komutlarıyla girilen klasör; bilinmiyorsa undefined. */
function bakilan(args: readonly string[], yer: string | undefined, surucu: boolean): Bakilan | undefined {
  const yollar: string[] = []
  let kesin = false
  for (const arg of args) {
    if (/^(?:~|%\w+%|\$(?:env:)?(?:HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TEMP|TMP)\b)/i.test(arg) || (surucu && /^[a-z]\w+:/i.test(arg))) kesin = true
    // Git Bash: /c/proje
    const yol = arg.replace(/^\/([a-z])(?=\/|$)/i, "$1:/")
    if (/^(?:[a-z]:|[\\/])/i.test(yol)) yollar.push(yol)
    else if (yol.split(/[\\/]/).includes("..")) yer === undefined ? (kesin = true) : yollar.push(path.join(yer, yol))
  }
  return kesin || yollar.length ? { yollar, kesin } : undefined
}

const LISTELEYEN = /^(?:-l|--list|--(?:no-)?(?:contains|merged)(?:=.*)?|--points-at(?:=.*)?)$/
const OKUYAN = /^(?:-[avrqi]+|--(?:all|remotes|verbose|quiet|show-current|ignore-case|no-color|no-column|no-abbrev)|--(?:column|color|abbrev|sort|format)(?:=.*)?)$/
/** `git branch` yalnızca listeliyor mu. Tanınmayan her seçenek değiştiriyor sayılır. */
function listeler(args: readonly string[]) {
  let liste = false
  let ad = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (LISTELEYEN.test(arg)) liste = true
    else if (arg === "--sort" || arg === "--format") i++
    else if (!arg.startsWith("-")) ad = true
    else if (!OKUYAN.test(arg)) return false
  }
  return liste || !ad
}

type Tur = "[dal değişikliği]" | "[dosyaya yazma]" | "[proje dışı]"
interface Ek {
  readonly resource: string
  readonly save: string
}
const ek = (tur: Tur, resource: string): Ek => ({ resource: `${tur} ${resource}`, save: `${tur} *` })
/** Proje dışına baktığı anlaşılan komut için izin isteğine eklenen kaynak. */
export const disari = (resource: string) => ek("[proje dışı]", resource)

function turu(komut: Komut, yer: string | undefined): Tur | Bakilan | undefined {
  if (!SERBEST.test(komut.resource)) return
  const program = programAdi(komut.words[0] ?? "")
  const git = program === "git" ? coz(komut.words.slice(1), 0)[0] : undefined
  // Tırnaklı sözde küme açılımı olmaz.
  const args = komut.words.slice(git ? komut.words.length - git.args.length : 1).flatMap((word, i, hepsi) => (komut.rawWords[komut.words.length - hepsi.length + i] === word ? genislet(word) : [word]))
  if (git?.alt === "branch" && !listeler(args)) return "[dal değişikliği]"
  if (yazilan(komut).length || (git && args.some((arg) => /^--outp(?:ut?)?(?:=|$)/.test(arg)))) return "[dosyaya yazma]"
  // PowerShell: -Path:C:\x
  const adlar = args.flatMap((arg) => (arg.startsWith("-") ? (/^-[a-z]+:(.+)$/i.exec(arg)?.[1] ?? []) : [arg]))
  // Git, depo dışındaki bir yol verilince iki dosyayı depodan bağımsız karşılaştırır.
  if (git?.alt === "diff") return args.includes("--no-index") ? "[proje dışı]" : bakilan(adlar, yer, false)
  if (/^(?:ls|dir|get-childitem)$/.test(program)) return bakilan(program === "dir" ? adlar.filter((arg) => !/^\/[a-z]$/i.test(arg)) : adlar, yer, true)
}

const GIREN = /^(?:cd|chdir|pushd|sl|set-location|push-location)$/
/**
 * `ekler`: sorulmadan çalışan bir komut dal değiştiriyor ya da dosya yazıyorsa izin isteğine eklenen kaynaklar. Hiçbir
 * varsayılan izne girmedikleri için sorulur; komutları onaysız çalıştıran düzeylerde "shell *" onları da kapsar.
 * `bakilanlar`: sorulmadan çalışan komutun baktığı yollar; proje dışındaysa `disari` eklenir.
 */
export function denetle(command: string, program: string) {
  const komutlar = ShellSelect.ps(program) ? powershell(command) : bash(command)
  const ekler: Ek[] = []
  const bakilanlar: (Bakilan & { readonly resource: string })[] = []
  let yer: string | undefined = "."
  for (const komut of komutlar) {
    if (GIREN.test(programAdi(komut.words[0] ?? ""))) {
      const hedef = komut.words.slice(1).find((word) => !word.startsWith("-") || word === "-")?.replace(/^\/([a-z])(?=\/|$)/i, "$1:/")
      yer = !hedef || /^-$|[$%~]/.test(hedef) ? undefined : /^(?:[a-z]:|[\\/])/i.test(hedef) ? hedef : yer && path.join(yer, hedef)
      continue
    }
    const tur = turu(komut, yer)
    if (typeof tur === "string") ekler.push(ek(tur, komut.resource))
    else if (tur) bakilanlar.push({ ...tur, resource: komut.resource })
  }
  return { gonderir: komutlar.some((komut) => cagrilar(komut.words).some(gonderen)), ekler, bakilanlar }
}

const KAPALI = "url.ajan-gonderemez-git-panelini-kullanin://."
const ayarYaz = (anahtar: string, deger: string) => `'${KAPALI}${anahtar}=${deger.replace(/['!]/g, (c) => `'\\${c}'`)}'`

/** Uzak depoların adresleri. Kullanıcının kendi `pushInsteadOf` ayarı ya da ayrı gönderme adresi genel engelden önce gelir. */
const adresler = (cwd: string) =>
  new Promise<{ readonly url: readonly string[]; readonly pushurl: readonly string[] }>((resolve) => {
    execFile("git", ["config", "-z", "--get-regexp", "^remote\\..*\\.(push)?url$"], { cwd, windowsHide: true, encoding: "utf8", timeout: 5000 }, (_, out) => {
      const satirlar = String(out ?? "").split("\0").filter(Boolean).map((item) => [item.slice(0, item.indexOf("\n")), item.slice(item.indexOf("\n") + 1)] as const)
      const url = satirlar.flatMap(([ad, deger]) => (/\.url$/i.test(ad) ? [deger] : []))
      resolve({
        url,
        // Çekme adresinin başıyla aynı olan engellenirse çekme de bozulur.
        pushurl: satirlar.flatMap(([ad, deger]) => (/\.pushurl$/i.test(ad) && !url.some((item) => item.startsWith(deger)) ? [deger] : [])),
      })
    }).once("error", () => resolve({ url: [], pushurl: [] }))
  })

/**
 * Kabuğun ortamına git'in gönderme adresini bozan ayarları ekler: betik, takma ad ya da kanca içindeki `git push` de durur,
 * çekme etkilenmez. En uzun eşleşme kazandığı için bilinen adresler ayrıca yazılır. GIT_CONFIG_COUNT yerine bu değişken
 * kullanılır; Git 2.31'den eskisi de okur.
 */
export async function ortam(env: Record<string, string | undefined>, cwd?: string) {
  if (env.GIT_CONFIG_PARAMETERS?.includes(KAPALI)) return
  const { url, pushurl } = cwd ? await adresler(cwd) : { url: [], pushurl: [] }
  const ekler = ["", ...new Set(url)].map((item) => ayarYaz("pushInsteadOf", item))
  env.GIT_CONFIG_PARAMETERS = [env.GIT_CONFIG_PARAMETERS, ...ekler, ...new Set(pushurl.map((item) => ayarYaz("insteadOf", item)))].filter(Boolean).join(" ")
}
