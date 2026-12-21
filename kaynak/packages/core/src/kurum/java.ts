export * as Java from "./java.js"

import { GuardProxy } from "@opencode/util/kurum/proxy"
import { Settings } from "@opencode/util/kurum/settings"
import { execFile, spawn, type ChildProcess } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"

/**
 * Eclipse Java dil sunucusu (JDT LS). Proje başına bir süreç; düzenleyici ve ajan aynı süreci kullanır.
 * Sunucu ve kendi Java 25 çalışma ortamı `.exe`'nin yanındaki `java-destegi` klasöründedir.
 *
 * Projeye dokunmaz: Eclipse dosyaları (.project, .classpath) `veri/java` altında tutulur ve otomatik derleme kapalıdır;
 * yoksa `target/classes` içine yazdığı sınıflar Maven'in derlemesiyle karışır.
 */

type Json = Record<string, any>

export interface Problem {
  readonly line: number
  readonly column: number
  readonly severity: "error" | "warning" | "info"
  readonly message: string
}

export type Phase = "kapali" | "basliyor" | "yukleniyor" | "hazir" | "hata"

export function supportFolder(): string | undefined {
  return [process.env.KURUM_JAVA_DESTEGI, path.join(path.dirname(process.execPath), "java-destegi")].find(
    (folder) => folder && fs.existsSync(path.join(folder, "jdtls", "plugins")),
  )
}

const binary = (home: string) => path.join(home, "bin", process.platform === "win32" ? "java.exe" : "java")

/** Bilgisayarda kurulu JDK'lar: projeler kendi Java sürümlerinin kitaplığıyla denetlenir. */
export function installedJdks(): { readonly version: number; readonly path: string }[] {
  const children = (folder: string) => {
    try {
      return fs.readdirSync(folder).map((name) => path.join(folder, name))
    } catch {
      return []
    }
  }
  const programs = [process.env.ProgramFiles, process.env.ProgramW6432, "C:\\Program Files"].filter((item) => item !== undefined)
  const candidates = [
    process.env.JAVA_HOME,
    ...programs.flatMap((root) => ["Java", "Eclipse Adoptium", "Microsoft", "Zulu", "Amazon Corretto", "BellSoft", "RedHat"].flatMap((name) => children(path.join(root, name)))),
    ...children(path.join(os.homedir(), ".jdks")),
    ...children("/usr/lib/jvm"),
  ]
  const found = new Map<number, string>()
  for (const candidate of candidates) {
    if (!candidate) continue
    const home = candidate.replace(/[\\/]+$/, "")
    try {
      const release = fs.readFileSync(path.join(home, "release"), "utf8")
      const value = /JAVA_VERSION="(?:1\.)?(\d+)/.exec(release)?.[1]
      // JRE kaynak ve derleyici içermez; yalnızca JDK kullanılır.
      if (!value || !fs.existsSync(path.join(home, "bin", process.platform === "win32" ? "javac.exe" : "javac"))) continue
      if (!found.has(Number(value))) found.set(Number(value), home)
    } catch {
      // Java klasörü değil.
    }
  }
  return [...found].map(([version, home]) => ({ version, path: home })).sort((a, b) => a.version - b.version)
}

/**
 * Maven, Java'nın vekil ayarını dinlemez; yalnızca kendi ayar dosyasındakini kullanır. Çevrimiçi kipte dış ağ kilidinin
 * vekil sunucusunu genel (global) ayar dosyasıyla veririz. Kullanıcının settings.xml'inde başka bir vekil varsa o öne
 * geçeceği için kilit sağlanamaz; o durumda çevrimdışı kalınır.
 */
let proxyPort = 0
export function mavenSettings(): { readonly offline: boolean; readonly neden?: string; readonly ayar: Record<string, string> } {
  const user = process.env.KURUM_MAVEN_AYAR || path.join(os.homedir(), ".m2", "settings.xml")
  const text = fs.existsSync(user) ? fs.readFileSync(user, "utf8").replace(/<!--[\s\S]*?-->/g, "") : ""
  const userSettings: Record<string, string> = process.env.KURUM_MAVEN_AYAR ? { userSettings: user } : {}
  if (Settings.get().javaCevrimdisi) return { offline: true, ayar: userSettings }
  if (/<proxy>/.test(text)) return { offline: true, neden: "settings.xml içinde vekil sunucu tanımlı olduğu için Maven çevrimdışı çalışıyor.", ayar: userSettings }
  if (!proxyPort) return { offline: true, ayar: userSettings }
  const file = path.join(Settings.root(), "java", "maven-genel-ayar.xml")
  const proxy = (protocol: string) =>
    `<proxy><id>kurum-${protocol}</id><active>true</active><protocol>${protocol}</protocol><host>127.0.0.1</host><port>${proxyPort}</port><nonProxyHosts>localhost|127.*</nonProxyHosts></proxy>`
  Settings.writeAtomic(file, `<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0"><proxies>${proxy("http")}${proxy("https")}</proxies></settings>\n`)
  return { offline: false, ayar: { ...userSettings, globalSettings: file } }
}

/** Yerel Maven deposunun klasörü. */
export function localRepository() {
  const user = process.env.KURUM_MAVEN_AYAR || path.join(os.homedir(), ".m2", "settings.xml")
  const custom = fs.existsSync(user) ? /<localRepository>\s*([^<]+?)\s*<\/localRepository>/.exec(fs.readFileSync(user, "utf8").replace(/<!--[\s\S]*?-->/g, ""))?.[1] : undefined
  return custom ? path.resolve(custom.replace(/\$\{user\.home\}/g, os.homedir()).replace(/\$\{env\.(\w+)\}/g, (_, name) => process.env[name] ?? "")) : path.join(os.homedir(), ".m2", "repository")
}

/**
 * Dil sunucusunun Maven'i, pom'da sürümü yazmayan standart eklentilerin kendi varsayılan sürümünü ister; bilgisayardaki
 * Maven başka sürüm kullandığından çevrimdışıyken bulunamazlar ve proje hiç yüklenmez. Eksik olanlar paketten kopyalanır.
 */
function seedPlugins(support: string) {
  const source = path.join(support, "maven-eklentileri")
  if (!fs.existsSync(source)) return
  const target = localRepository()
  for (const entry of fs.readdirSync(source, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = path.join(entry.parentPath, entry.name)
    const destination = path.join(target, path.relative(source, file))
    if (fs.existsSync(destination)) continue
    fs.mkdirSync(path.dirname(destination), { recursive: true })
    const temporary = `${destination}.${process.pid}.tmp`
    fs.copyFileSync(file, temporary)
    fs.renameSync(temporary, destination)
  }
}

const runtimeName = (version: number) => (version <= 8 ? `JavaSE-1.${version}` : `JavaSE-${version}`)

function settings(root: string) {
  const jdks = installedJdks()
  const home = process.env.JAVA_HOME?.replace(/[\\/]+$/, "")
  const gradle = fs.existsSync(path.join(os.homedir(), ".gradle", "wrapper", "dists"))
  const maven = mavenSettings()
  const offline = maven.offline
  // Eclipse proje yüklerken çıktı klasörünü siler; Maven'in target/classes içeriği korunur.
  const preferences = path.join(Settings.root(), "java", "eclipse.prefs")
  Settings.writeAtomic(preferences, "org.eclipse.jdt.core.builder.cleanOutputFolder=ignore\norg.eclipse.jdt.core.builder.duplicateResourceTask=ignore\n")
  return {
    java: {
      autobuild: { enabled: false },
      settings: { url: toUri(preferences) },
      telemetry: { enabled: false },
      configuration: {
        updateBuildConfiguration: "automatic",
        runtimes: jdks.map((jdk) => ({ name: runtimeName(jdk.version), path: jdk.path, ...(jdk.path === home ? { default: true } : {}) })),
        maven: { notCoveredPluginExecutionSeverity: "ignore", defaultMojoExecutionAction: "ignore", ...maven.ayar },
      },
      import: {
        maven: { enabled: true, offline: { enabled: offline } },
        // Gradle dağıtımı bilgisayarda yoksa internetten indirmeye çalışır; o durumda hiç denenmez.
        gradle: { enabled: gradle && fs.existsSync(path.join(root, "gradlew.bat")), offline: { enabled: offline }, wrapper: { enabled: true } },
        exclusions: ["**/node_modules/**", "**/.metadata/**", "**/target/**", "**/build/**", "**/.git/**"],
      },
      maven: { downloadSources: false, updateSnapshots: false },
      eclipse: { downloadSources: false },
      completion: {
        enabled: true, maxResults: 80, guessMethodArguments: "off", postfix: { enabled: true },
        favoriteStaticMembers: [
          "org.junit.jupiter.api.Assertions.*", "org.junit.Assert.*", "org.assertj.core.api.Assertions.*", "org.mockito.Mockito.*", "org.mockito.ArgumentMatchers.*",
          "com.codeborne.selenide.Selenide.*", "com.codeborne.selenide.Condition.*", "com.codeborne.selenide.Selectors.*", "com.codeborne.selenide.CollectionCondition.*",
        ],
      },
      signatureHelp: { enabled: true },
      format: { enabled: true, insertSpaces: true, tabSize: 4 },
      references: { includeDecompiledSources: true },
      contentProvider: { preferred: "fernflower" },
      errors: { incompleteClasspath: { severity: "warning" } },
    },
  }
}

const CAPABILITIES = {
  workspace: {
    applyEdit: true, configuration: true, workspaceFolders: true, didChangeWatchedFiles: { dynamicRegistration: false }, executeCommand: {},
    workspaceEdit: { documentChanges: true, resourceOperations: ["create", "rename", "delete"] }, symbol: {},
  },
  textDocument: {
    synchronization: { didSave: true },
    completion: {
      contextSupport: true,
      completionItem: { snippetSupport: true, documentationFormat: ["markdown", "plaintext"], labelDetailsSupport: true, resolveSupport: { properties: ["documentation", "detail", "additionalTextEdits"] } },
    },
    hover: { contentFormat: ["markdown", "plaintext"] },
    signatureHelp: { signatureInformation: { documentationFormat: ["markdown"], parameterInformation: { labelOffsetSupport: true } } },
    definition: {}, typeDefinition: {}, implementation: {}, references: {}, formatting: {}, rangeFormatting: {},
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ["quickfix", "refactor", "source", "source.organizeImports"] } }, dataSupport: true, resolveSupport: { properties: ["edit"] } },
    rename: { prepareSupport: true }, publishDiagnostics: { relatedInformation: false },
  },
  window: { workDoneProgress: true },
}

/** `%ProgramFiles%` gibi köklerde büyük/küçük harf farkını yok sayan karşılaştırma anahtarı. */
const uriKey = (uri: string) => {
  try {
    return decodeURIComponent(uri).toLowerCase()
  } catch {
    return uri.toLowerCase()
  }
}
export const toUri = (file: string) => pathToFileURL(file).href

class Server {
  phase: Phase = "kapali"
  message = ""
  problem = ""
  private child?: ChildProcess
  private starting?: Promise<void>
  private buffer = Buffer.alloc(0)
  private next = 1
  private readonly waiting = new Map<number | string, { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  private readonly documents = new Map<string, { uri: string; version: number; text: string }>()
  readonly diagnostics = new Map<string, { uri: string; list: Json[]; stamp: number }>()
  private readonly published = new Set<(uri: string) => void>()
  private events: { no: number; olay: Json }[] = []
  private counter = 0
  private readonly watchers = new Set<() => void>()
  private folderWatch?: fs.FSWatcher
  private changed = new Map<string, number>()
  private changeTimer?: ReturnType<typeof setTimeout>
  private stopping = false
  lastUse = Date.now()

  constructor(readonly root: string) {}

  private get data() {
    const id = createHash("sha256").update(this.root.toLowerCase()).digest("hex").slice(0, 10)
    return path.join(Settings.root(), "java", `${path.basename(this.root).replace(/[^\w.-]+/g, "-").slice(0, 30)}-${id}`)
  }

  private emit(olay: Json) {
    this.events.push({ no: ++this.counter, olay })
    if (this.events.length > 500) this.events.splice(0, this.events.length - 500)
    for (const wake of [...this.watchers]) wake()
  }

  private setPhase(phase: Phase, message = "") {
    this.phase = phase
    this.message = message
    this.emit({ tur: "durum", durum: phase, mesaj: message })
  }

  /** `after` numarasından sonraki olaylar; yoksa en çok `wait` ms bekler. */
  async poll(after: number, wait: number) {
    this.lastUse = Date.now()
    const pending = () => this.events.filter((item) => item.no > after)
    // Yeni bağlanan pencere geçmişi değil, şimdiki durumu ister.
    if (after < 0 || after > this.counter)
      return {
        son: this.counter,
        olaylar: [
          { tur: "durum", durum: this.phase, mesaj: this.message },
          { tur: "proje", neden: this.importProblem() ?? null },
          ...[...this.diagnostics.values()].map((item) => ({ tur: "sorunlar", uri: item.uri, liste: item.list })),
        ],
      }
    if (pending().length === 0)
      await new Promise<void>((resolve) => {
        const wake = () => {
          clearTimeout(timer)
          this.watchers.delete(wake)
          resolve()
        }
        const timer = setTimeout(wake, wait)
        this.watchers.add(wake)
      })
    const list = pending()
    return { son: list.at(-1)?.no ?? after, olaylar: list.map((item) => item.olay) }
  }

  start(): Promise<void> {
    if (this.phase === "hazir" || this.phase === "yukleniyor") return Promise.resolve()
    return (this.starting ??= this.boot().finally(() => (this.starting = undefined)))
  }

  private async boot() {
    this.stopping = false
    for (let attempt = 1; ; attempt++) {
      try {
        await this.launch()
        return
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error)
        // Çöken uygulamadan kalan sunucu çalışma alanını birkaç saniye daha kilitli tutabilir.
        if (attempt < 3 && !this.stopping && !/bulunamadı|engell/i.test(text)) {
          this.setPhase("basliyor", "Yeniden deneniyor")
          await new Promise((resolve) => setTimeout(resolve, 3000))
          // İkinci deneme de olmadıysa bozulmuş önbellek sıfırdan kurulur; projede hiçbir şey değişmez.
          if (attempt === 2) fs.rmSync(this.data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
          continue
        }
        this.problem = text
        this.setPhase("hata", text)
        throw new Error(text)
      }
    }
  }

  private async launch() {
    const support = supportFolder()
    if (!support) throw new Error("Java desteği bulunamadı: `java-destegi` klasörü kurum-ajan.exe ile aynı klasörde olmalı.")
    this.setPhase("basliyor", "Java sunucusu başlıyor")
    const jdtls = path.join(support, "jdtls")
    const launcher = fs.readdirSync(path.join(jdtls, "plugins")).find((name) => /^org\.eclipse\.equinox\.launcher_.*\.jar$/.test(name))
    const java = binary(path.join(support, "jre"))
    if (!launcher || !fs.existsSync(java)) throw new Error("Java desteği eksik: `java-destegi` klasörü tam bulunamadı. Zip'i yeniden açın.")
    const port = await GuardProxy.port()
    proxyPort = port
    try {
      seedPlugins(support)
    } catch (error) {
      this.emit({ tur: "bilgi", mesaj: `Maven eklentileri yerel depoya kopyalanamadı: ${error instanceof Error ? error.message : String(error)}` })
    }
    const lombok = await this.lombok()
    fs.mkdirSync(this.data, { recursive: true })
    const config = path.join(Settings.root(), "java", "yapilandirma")
    fs.mkdirSync(config, { recursive: true })
    const hosts = path.join(Settings.root(), "java", "hosts")
    Settings.writeAtomic(hosts, `127.0.0.1 localhost ${os.hostname()}\n::1 localhost\n`)
    // Eclipse kendi vekil ayarını kullanır ve Java'nınkini siler; aynı vekil oraya da yazılır.
    Settings.writeAtomic(
      path.join(config, ".settings", "org.eclipse.core.net.prefs"),
      ["eclipse.preferences.version=1", "org.eclipse.core.net.hasMigrated=true", "proxiesEnabled=true", "systemProxiesEnabled=false", "nonProxiedHosts=localhost|127.0.0.1",
        ...["HTTP", "HTTPS"].flatMap((name) => [`proxyData/${name}/hasAuth=false`, `proxyData/${name}/host=127.0.0.1`, `proxyData/${name}/port=${port}`])].join("\n") + "\n",
    )
    const platform = process.platform === "win32" ? "config_win" : process.platform === "darwin" ? "config_mac" : "config_linux"
    // Kullanıcının genel Java ayarları (bellek, ajan) dil sunucusunu bozmasın.
    const environment = { ...process.env }
    for (const name of ["JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS", "JDK_JAVA_OPTIONS", "CLIENT_PORT", "CLIENT_HOST"]) delete environment[name]
    const child = spawn(
      java,
      [
        "-Declipse.application=org.eclipse.jdt.ls.core.id1", "-Declipse.product=org.eclipse.jdt.ls.core.product",
        "-Dosgi.bundles.defaultStartLevel=4", "-Dosgi.checkConfiguration=true",
        `-Dosgi.sharedConfiguration.area=${path.join(jdtls, platform)}`, "-Dosgi.sharedConfiguration.area.readOnly=true", "-Dosgi.configuration.cascaded=true",
        "-Djava.import.generatesMetadataFilesAtProjectRoot=false",
        // Dış ağ kilidi: Java hiçbir dış adı çözemez, bu yüzden tek çıkışı aşağıdaki vekil sunucudur. Vekil ayarını
        // dinlemeyen eklentiler (Maven, Gradle sürüm denetimi) bağlantı kuramaz.
        `-Djdk.net.hosts.file=${hosts}`,
        `-Dhttp.proxyHost=127.0.0.1`, `-Dhttp.proxyPort=${port}`, `-Dhttps.proxyHost=127.0.0.1`, `-Dhttps.proxyPort=${port}`, "-Dhttp.nonProxyHosts=localhost|127.*",
        // Türkçe yerel ayarda "I".toLowerCase() "ı" olur; Eclipse ve Maven eklentilerinin bir kısmı bununla bozulur.
        "-Duser.language=en", "-Duser.country=US", "-Dfile.encoding=UTF-8", "-Djava.awt.headless=true", "-Dlog.level=WARN",
        "-XX:+UseParallelGC", "-XX:GCTimeRatio=4", "-XX:AdaptiveSizePolicyWeight=90", "-Dsun.zip.disableMemoryMapping=true",
        "-Xms100m", `-Xmx${process.env.KURUM_JAVA_BELLEK || "1500m"}`,
        ...(lombok ? [`-javaagent:${lombok}`] : []),
        "--add-modules=ALL-SYSTEM", "--add-opens", "java.base/java.util=ALL-UNNAMED", "--add-opens", "java.base/java.lang=ALL-UNNAMED",
        "-jar", path.join(jdtls, "plugins", launcher), "-configuration", config, "-data", this.data,
      ],
      { cwd: this.root, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: environment },
    )
    this.child = child
    this.buffer = Buffer.alloc(0)
    const kill = () => child.kill()
    process.once("exit", kill)
    let errors = ""
    child.stderr!.on("data", (chunk) => (errors = (errors + chunk).slice(-3000)))
    child.stdout!.on("data", (chunk: Buffer) => this.receive(chunk))
    child.stdin!.on("error", () => {})
    const ended = new Promise<never>((_, reject) => {
      const end = (reason: string) => {
        process.off("exit", kill)
        // Asıl neden, bekleyen isteklerin "kapandı" hatasından önce bildirilir.
        reject(new Error(reason))
        if (this.child !== child) return
        this.child = undefined
        this.folderWatch?.close()
        this.folderWatch = undefined
        for (const entry of this.waiting.values()) {
          clearTimeout(entry.timer)
          entry.reject(new Error("Java sunucusu kapandı"))
        }
        this.waiting.clear()
        this.documents.clear()
        this.diagnostics.clear()
        const wasRunning = this.phase === "hazir" || this.phase === "yukleniyor"
        if (this.stopping) this.setPhase("kapali")
        else if (wasRunning) this.setPhase("hata", "Java sunucusu beklenmedik biçimde kapandı; bir Java dosyası açınca yeniden başlar.")
      }
      child.once("error", (error) =>
        end(/EPERM|EACCES|blocked|policy/i.test(error.message) ? `Java çalıştırılamadı, kurum politikası engellemiş olabilir: ${java}` : `Java başlatılamadı: ${error.message}`),
      )
      child.once("exit", (code) => end(`Java sunucusu açılırken kapandı (kod ${code})${errors ? `: ${errors.trim().split("\n").at(-1)}` : ""}`))
    })
    ended.catch(() => {})
    const uri = toUri(this.root)
    const options = settings(this.root)
    await Promise.race([
      ended,
      this.request(
        "initialize",
        {
          processId: process.pid, rootUri: uri, workspaceFolders: [{ uri, name: path.basename(this.root) }], capabilities: CAPABILITIES, locale: "tr",
          initializationOptions: {
            bundles: [], workspaceFolders: [uri], settings: options,
            extendedClientCapabilities: { classFileContentsSupport: true, progressReportProvider: false, resolveAdditionalTextEditsSupport: true, shouldLanguageServerExitOnShutdown: true, onCompletionItemSelectedCommand: "" },
          },
        },
        120_000,
      ),
    ])
    this.problem = ""
    this.setPhase("yukleniyor", "Proje yükleniyor")
    this.notify("initialized", {})
    this.notify("workspace/didChangeConfiguration", { settings: options })
    this.watch()
  }

  /** Proje Lombok kullanıyorsa üretilen metotlar görünsün diye yerel Maven deposundaki sürümü yükler. */
  private async lombok() {
    const pom = path.join(this.root, "pom.xml")
    const uses = [pom, path.join(this.root, "build.gradle")].some((file) => fs.existsSync(file) && fs.readFileSync(file, "utf8").includes("lombok"))
    const folder = path.join(os.homedir(), ".m2", "repository", "org", "projectlombok", "lombok")
    if (!uses || !fs.existsSync(folder)) return
    const versions = fs.readdirSync(folder).sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
    return versions.map((version) => path.join(folder, version, `lombok-${version}.jar`)).find((file) => fs.existsSync(file))
  }

  private receive(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk])
    for (;;) {
      const end = this.buffer.indexOf("\r\n\r\n")
      if (end < 0) return
      const length = Number(/Content-Length: (\d+)/i.exec(this.buffer.subarray(0, end).toString("latin1"))?.[1])
      if (!Number.isFinite(length)) {
        this.buffer = this.buffer.subarray(end + 4)
        continue
      }
      if (this.buffer.length < end + 4 + length) return
      const message = JSON.parse(this.buffer.subarray(end + 4, end + 4 + length).toString("utf8")) as Json
      this.buffer = this.buffer.subarray(end + 4 + length)
      this.handle(message)
    }
  }

  private write(message: Json) {
    const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }))
    this.child?.stdin?.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]))
  }

  private handle(message: Json) {
    if (message.method === undefined) {
      const entry = this.waiting.get(message.id)
      if (!entry) return
      this.waiting.delete(message.id)
      clearTimeout(entry.timer)
      if (message.error) entry.reject(new Error(message.error.message))
      else entry.resolve(message.result ?? null)
      return
    }
    if (message.id !== undefined) {
      const result =
        message.method === "workspace/configuration" ? (message.params.items as Json[]).map((item) => (item.section === "java" || !item.section ? settings(this.root).java : null))
        : message.method === "workspace/applyEdit" ? (this.emit({ tur: "duzenle", edit: message.params.edit }), { applied: true })
        : null
      return this.write({ id: message.id, result })
    }
    switch (message.method) {
      case "textDocument/publishDiagnostics": {
        const { uri, diagnostics } = message.params
        // Başka proje klasörlerinin ve kitaplıkların uyarıları gösterilmez.
        this.diagnostics.set(uriKey(uri), { uri, list: diagnostics, stamp: Date.now() })
        if (diagnostics.length === 0) this.diagnostics.delete(uriKey(uri))
        this.emit({ tur: "sorunlar", uri, liste: diagnostics })
        if (/pom\.xml$/i.test(uri)) this.emit({ tur: "proje", neden: this.importProblem() ?? null })
        for (const listener of this.published) listener(uriKey(uri))
        return
      }
      case "language/status":
        if (message.params.type === "ServiceReady") this.ready()
        else if (message.params.type === "Error") this.emit({ tur: "bilgi", mesaj: message.params.message })
        else if (this.phase === "yukleniyor" && message.params.message) this.setPhase("yukleniyor", String(message.params.message).slice(0, 120))
        return
      case "language/eventNotification":
        // 100: sınıf yolu değişti, 200/210: projeler yüklendi.
        if ([100, 200, 210].includes(message.params.eventType) && this.phase === "hazir") this.reopen(600)
        return
      case "$/progress": {
        const value = message.params.value
        if (this.phase === "yukleniyor" && (value.message || value.title)) this.setPhase("yukleniyor", String(value.message ?? value.title).slice(0, 120))
        return
      }
    }
  }

  private reopenTimer?: ReturnType<typeof setTimeout>

  /** Proje yüklenirken açılmış belgeler sunucuda hiçbir projeye bağlı değildir; yeniden tanıtılmazsa hataları hiç bulunmaz. */
  private reopen(delay: number) {
    clearTimeout(this.reopenTimer)
    this.reopenTimer = setTimeout(() => {
      for (const document of this.documents.values()) {
        this.notify("textDocument/didClose", { textDocument: { uri: document.uri } })
        document.version = 1
        this.notify("textDocument/didOpen", { textDocument: { uri: document.uri, languageId: "java", version: 1, text: document.text } })
      }
    }, delay)
  }

  private retried = false

  /** Bağımlılık eksik olduğu için yarım yüklenen proje, eksik giderilse de önbellekten öyle açılır; bir kez yeniden yüklenir. */
  private ready() {
    this.setPhase("hazir")
    this.reopen(0)
    setTimeout(() => {
      if (this.retried || !this.importProblem()) return
      this.retried = true
      this.reload()
    }, 1500).unref()
  }

  /** Proje eksik yüklendiyse kullanıcıya gösterilecek neden. */
  importProblem(): string | undefined {
    for (const { uri, list } of this.diagnostics.values()) {
      if (!/pom\.xml$/i.test(uri)) continue
      const item = list.find((entry) => entry.severity === 1 && /could not be resolved|build plan|Missing artifact|Failed to read artifact|Cannot access|Non-resolvable/i.test(entry.message))
      if (item) return String(item.message).split("\n")[0]!.replace(/^CoreException: /, "").slice(0, 400)
    }
  }

  /** Maven/Gradle yapılandırmasını baştan okutur. */
  reload() {
    const identifiers = ["pom.xml", "build.gradle", "build.gradle.kts"].map((name) => path.join(this.root, name)).filter((file) => fs.existsSync(file)).map((file) => ({ uri: toUri(file) }))
    if (identifiers.length === 0) return
    this.emit({ tur: "bilgi", mesaj: "Java projesi yeniden yükleniyor" })
    this.notify("java/projectConfigurationsUpdate", { identifiers })
  }

  request(method: string, params: unknown, timeout = 30_000): Promise<any> {
    this.lastUse = Date.now()
    if (!this.child) return Promise.reject(new Error("Java sunucusu çalışmıyor"))
    const id = this.next++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        this.write({ method: "$/cancelRequest", params: { id } })
        reject(new Error("Java sunucusu zamanında yanıt vermedi"))
      }, timeout)
      this.waiting.set(id, { resolve, reject, timer })
      this.write({ id, method, params })
    })
  }

  notify(method: string, params: unknown) {
    this.write({ method, params })
  }

  /** Düzenleyicideki (kaydedilmemiş olabilir) metni bildirir. Açık değilse açar, açıksa günceller. */
  sync(uri: string, text: string) {
    this.lastUse = Date.now()
    const key = uriKey(uri)
    const document = this.documents.get(key)
    if (!document) {
      this.documents.set(key, { uri, version: 1, text })
      return this.notify("textDocument/didOpen", { textDocument: { uri, languageId: "java", version: 1, text } })
    }
    if (document.text === text) return
    document.text = text
    document.version++
    this.notify("textDocument/didChange", { textDocument: { uri: document.uri, version: document.version }, contentChanges: [{ text }] })
  }

  isOpen = (uri: string) => this.documents.has(uriKey(uri))

  close(uri: string) {
    const document = this.documents.get(uriKey(uri))
    if (!document) return
    this.documents.delete(uriKey(uri))
    this.notify("textDocument/didClose", { textDocument: { uri: document.uri } })
  }

  /** Yeni pencere bağlandı: önceki pencereden kalan açık belgeler bırakılır. */
  reset() {
    for (const document of [...this.documents.values()]) this.close(document.uri)
  }

  saved(uri: string) {
    const document = this.documents.get(uriKey(uri))
    if (document) this.notify("textDocument/didSave", { textDocument: { uri: document.uri }, text: document.text })
  }

  /** Ajan, git ya da başka bir program dosya değiştirdiğinde sunucuya haber verir. */
  private watch() {
    const relevant = /(\.java|\.properties|\.gradle(\.kts)?|(^|[\\/])pom\.xml)$/i
    const ignored = /(^|[\\/])(target|build|node_modules|\.git|\.gradle|\.idea)([\\/]|$)/i
    try {
      this.folderWatch = fs.watch(this.root, { recursive: true }, (_, name) => {
        if (!name || !relevant.test(name) || ignored.test(name)) return
        const file = path.join(this.root, name)
        this.changed.set(file, Date.now())
        clearTimeout(this.changeTimer)
        this.changeTimer = setTimeout(() => {
          const changes = [...this.changed.keys()].map((item) => ({ uri: toUri(item), type: fs.existsSync(item) ? (this.known.has(item) ? 2 : 1) : 3 }))
          for (const item of this.changed.keys()) this.known.add(item)
          this.changed.clear()
          this.notify("workspace/didChangeWatchedFiles", { changes })
        }, 300)
      })
      this.folderWatch.on("error", () => {})
    } catch {
      // İzleme desteklenmiyorsa yalnızca açık dosyalar güncel kalır.
    }
  }
  private readonly known = new Set<string>()

  /** Dosyanın diskteki hali için derleme sorunları. Sunucu hazır değilse undefined. */
  async check(file: string, wait = 6000): Promise<Problem[] | undefined> {
    if (this.phase !== "hazir") return
    const uri = toUri(file)
    const key = uriKey(uri)
    const text = fs.readFileSync(file, "utf8")
    const open = this.documents.get(key)
    // Yeni dosya önce projeye tanıtılmalı; yoksa "sınıf yolunda değil" denir.
    this.notify("workspace/didChangeWatchedFiles", { changes: [{ uri, type: open || this.known.has(file) ? 2 : 1 }] })
    this.known.add(file)
    const arrived = new Promise<void>((resolve) => {
      let quiet: ReturnType<typeof setTimeout> | undefined
      const finish = () => {
        clearTimeout(limit)
        clearTimeout(quiet)
        this.published.delete(listener)
        resolve()
      }
      // Sunucu art arda birkaç kez bildirir; son bildirimden sonra kısa bir sessizlik beklenir.
      const listener = (published: string) => {
        if (published !== key) return
        clearTimeout(quiet)
        quiet = setTimeout(finish, 700)
      }
      const limit = setTimeout(finish, wait)
      this.published.add(listener)
    })
    if (open?.text === text) return this.problems(file)
    this.sync(uri, text)
    await arrived
    const result = this.problems(file)
    if (!open) this.close(uri)
    return result
  }

  problems(file: string): Problem[] {
    return (this.diagnostics.get(uriKey(toUri(file)))?.list ?? [])
      .map((item) => ({
        line: item.range.start.line + 1, column: item.range.start.character + 1,
        severity: item.severity === 1 ? ("error" as const) : item.severity === 2 ? ("warning" as const) : ("info" as const), message: String(item.message),
      }))
      .sort((a, b) => a.line - b.line)
  }

  async stop() {
    this.stopping = true
    const child = this.child
    if (!child) return
    await this.request("shutdown", null, 5000).catch(() => {})
    this.notify("exit", null)
    const timer = setTimeout(() => child.kill(), 4000)
    await new Promise<void>((resolve) => (child.exitCode !== null ? resolve() : child.once("exit", () => resolve())))
    clearTimeout(timer)
  }
}

export type Instance = Server

const servers = new Map<string, Server>()
const IDLE = 45 * 60_000
let sweeper: ReturnType<typeof setInterval> | undefined

/** Projenin sunucusu; henüz yoksa başlatılmamış bir kayıt döner. */
export function get(root: string): Server {
  const real = fs.existsSync(root) ? fs.realpathSync.native(root) : path.resolve(root)
  const key = real.toLowerCase()
  const found = servers.get(key)
  if (found) return found
  const server = new Server(real)
  servers.set(key, server)
  sweeper ??= setInterval(() => {
    // Bellek harcamasın diye uzun süre kullanılmayan sunucu kapatılır; gerekince yeniden başlar.
    for (const item of servers.values()) if (item.phase === "hazir" && Date.now() - item.lastUse > IDLE) void item.stop()
  }, 60_000).unref()
  return server
}

export const enabled = () => Settings.get().java && supportFolder() !== undefined

export const isJavaProject = (root: string) => ["pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle", ".classpath"].some((name) => fs.existsSync(path.join(root, name)))

export async function stopAll() {
  await Promise.all([...servers.values()].map((server) => server.stop()))
}

/** Kurulum denetimi: paketteki Java gerçekten çalışıyor mu. */
export const version = () =>
  new Promise<string>((resolve, reject) => {
    const support = supportFolder()
    if (!support) return reject(new Error("yok"))
    execFile(binary(path.join(support, "jre")), ["-version"], { windowsHide: true, timeout: 20_000 }, (error, stdout, stderr) =>
      error ? reject(error) : resolve(`${stderr}${stdout}`.split("\n")[0]!.trim()),
    )
  })
