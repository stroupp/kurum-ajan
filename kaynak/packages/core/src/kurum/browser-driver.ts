export * as BrowserDriver from "./browser-driver.js"

import { Browsers } from "@opencode/util/kurum/browsers"
import { Egress } from "@opencode/util/kurum/egress"
import { GuardProxy } from "@opencode/util/kurum/proxy"
import { Settings } from "@opencode/util/kurum/settings"
import { spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { EdgeBridge } from "./edge-bridge.js"

/**
 * Edge'i DevTools protokolüyle yöneten sürücü. İki kipi vardır:
 *  - ayrı pencere: `veri/tarayici` altında boş bir profil. İstekler hem sayfada (Fetch) hem vekil sunucuda denetlenir.
 *  - uzantı: kullanıcının kendi Edge'inde, yalnızca paylaştığı ve ajanın açtığı sekmeler. Kullanıcının sayfaları
 *    bozulmasın diye istekler kesilmez; onun yerine ajan yalnızca iç adresleri açabilir, okuyabilir ve yönetebilir.
 */

type Json = Record<string, any>
type Listener = (params: Json, sessionID: string | undefined) => void

class Connection {
  private next = 1
  private readonly waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  private readonly listeners = new Map<string, Set<Listener>>()
  closed = false

  constructor(private readonly channel: EdgeBridge.Channel) {
    channel.onMessage((text) => {
      const message = JSON.parse(text) as Json
      if (message.id !== undefined) {
        const entry = this.waiting.get(message.id)
        if (!entry) return
        this.waiting.delete(message.id)
        clearTimeout(entry.timer)
        if (message.error) entry.reject(new Error(message.error.message))
        else entry.resolve(message.result)
        return
      }
      for (const listener of this.listeners.get(message.method) ?? []) listener(message.params, message.sessionId)
    })
    channel.onClose(() => {
      this.closed = true
      for (const entry of this.waiting.values()) {
        clearTimeout(entry.timer)
        entry.reject(new Error("Tarayıcı kapandı"))
      }
      this.waiting.clear()
    })
  }

  static open(url: string) {
    return new Promise<Connection>((resolve, reject) => {
      const socket = new WebSocket(url)
      const channel: EdgeBridge.Channel = {
        send: (text) => socket.send(text),
        onMessage: (listener) => socket.addEventListener("message", (event) => listener(String(event.data))),
        onClose: (listener) => socket.addEventListener("close", listener),
      }
      socket.addEventListener("open", () => resolve(new Connection(channel)), { once: true })
      socket.addEventListener("error", () => reject(new Error("Tarayıcının yönetim bağlantısı kurulamadı")), { once: true })
    })
  }

  on(method: string, listener: Listener) {
    const set = this.listeners.get(method) ?? new Set()
    set.add(listener)
    this.listeners.set(method, set)
  }

  send(method: string, params: Json = {}, sessionId?: string, timeout = 30_000): Promise<any> {
    if (this.closed) return Promise.reject(new Error("Tarayıcı kapandı"))
    const id = this.next++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        reject(new Error(`${method} yanıt vermedi`))
      }, timeout)
      this.waiting.set(id, { resolve, reject, timer })
      this.channel.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }
}

interface Ref {
  readonly session: string
  readonly node: number
  readonly role: string
  readonly name: string
}

export interface Tab {
  readonly id: string
  readonly target: string
  readonly session: string
  url: string
  title: string
  /** Sayfanın içindeki ayrı süreçli iframe oturumları. */
  readonly frames: Set<string>
  refs: Map<string, Ref>
  counter: number
  console: string[]
  network: string[]
  dialog?: string
}

const push = (list: string[], line: string) => {
  list.push(line.slice(0, 500))
  if (list.length > 200) list.shift()
}

const INTERACTIVE = new Set([
  "button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox",
  "menuitemradio", "option", "slider", "spinbutton", "listbox", "treeitem", "gridcell", "DisclosureTriangle", "Date", "DateTime",
])
const SILENT = new Set(["none", "generic", "InlineTextBox", "LineBreak", "RootWebArea", "ignored", "LayoutTable", "LayoutTableRow", "LayoutTableCell", "paragraph"])

const KEYS: Record<string, { code: string; key: string; vk: number; text?: string }> = {
  enter: { code: "Enter", key: "Enter", vk: 13, text: "\r" },
  tab: { code: "Tab", key: "Tab", vk: 9 },
  escape: { code: "Escape", key: "Escape", vk: 27 },
  backspace: { code: "Backspace", key: "Backspace", vk: 8 },
  delete: { code: "Delete", key: "Delete", vk: 46 },
  space: { code: "Space", key: " ", vk: 32, text: " " },
  arrowup: { code: "ArrowUp", key: "ArrowUp", vk: 38 },
  arrowdown: { code: "ArrowDown", key: "ArrowDown", vk: 40 },
  arrowleft: { code: "ArrowLeft", key: "ArrowLeft", vk: 37 },
  arrowright: { code: "ArrowRight", key: "ArrowRight", vk: 39 },
  home: { code: "Home", key: "Home", vk: 36 },
  end: { code: "End", key: "End", vk: 35 },
  pageup: { code: "PageUp", key: "PageUp", vk: 33 },
  pagedown: { code: "PageDown", key: "PageDown", vk: 34 },
}
const MODIFIERS: Record<string, number> = { alt: 1, control: 2, ctrl: 2, meta: 4, shift: 8 }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// Sayfada çalışır: öğeyi açıklar ve test için dayanıklı seçiciler önerir. Shadow DOM zincirini de çıkarır.
const DESCRIBE = `function () {
  const el = this.nodeType === 1 ? this : this.parentElement
  const TEST = ["data-test-id", "data-testid", "data-test", "data-qa", "data-cy"]
  const esc = (v) => v.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"')
  const pick = (node) => {
    const root = node.getRootNode()
    const count = (s) => { try { return root.querySelectorAll(s).length } catch { return 0 } }
    const tag = node.localName
    const list = []
    for (const a of TEST) if (node.hasAttribute(a)) list.push("[" + a + '="' + esc(node.getAttribute(a)) + '"]')
    if (node.id && !/\\d{3,}|[0-9a-f]{8}|:/.test(node.id)) list.push("#" + CSS.escape(node.id))
    for (const a of ["name", "aria-label", "placeholder", "title", "href", "type"]) if (node.getAttribute(a)) list.push(tag + "[" + a + '="' + esc(node.getAttribute(a)) + '"]')
    const cls = [...node.classList].filter((c) => !/\\d{3,}|^(css|sc|jsx)-/.test(c)).slice(0, 2)
    if (cls.length) list.push(tag + "." + cls.map((c) => CSS.escape(c)).join("."))
    list.push(tag)
    return list.map((selector) => ({ selector, matches: count(selector) })).filter((x) => x.matches > 0)
  }
  const hosts = []
  for (let root = el.getRootNode(); root instanceof ShadowRoot; root = root.host.getRootNode()) hosts.unshift(root.host)
  const best = (list) => (list.find((x) => x.matches === 1) ?? list[0]).selector
  const candidates = pick(el)
  const chain = hosts.map((host) => best(pick(host)))
  const target = best(candidates)
  const q = (s) => '"' + s.replace(/"/g, "'") + '"'
  const rect = el.getBoundingClientRect()
  return {
    tag: el.localName,
    attributes: Object.fromEntries([...el.attributes].map((a) => [a.name, a.name === "value" && el.type === "password" ? "***" : a.value.slice(0, 200)])),
    text: (el.innerText ?? "").trim().slice(0, 200),
    visible: rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== "hidden",
    enabled: !el.disabled,
    shadowHosts: chain,
    candidates: candidates.slice(0, 6),
    selenide: chain.length ? "$(shadowCss(" + [target, ...chain].map(q).join(", ") + "))" : "$(" + q(target) + ")",
    html: el.outerHTML.replace(/(<input[^>]*type="password"[^>]*value=")[^"]*/gi, "$1***").slice(0, 1200),
  }
}`

class Driver {
  private process?: ChildProcess
  private connection?: Connection
  private launching?: Promise<Connection>
  private readonly tabs = new Map<string, Tab>()
  private readonly sessions = new Map<string, Tab>()
  private counter = 0
  private queue: Promise<unknown> = Promise.resolve()
  /** Kullanıcının bu açılışta onayladığı ana makineler; okuma işlemleri için yeniden sorulmaz. */
  readonly approved = new Set<string>()
  private mode: Settings.Values["edge"] = "ayri"

  /** Kullanıcının kendi Edge'inde mi çalışılıyor. */
  get own() {
    return Settings.get().edge === "uzanti"
  }

  /** Aynı anda gelen çağrıları sıraya koyar; iki araç aynı sayfada yarışmaz. */
  exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work)
    this.queue = next.catch(() => {})
    return next
  }

  private async connect(): Promise<Connection> {
    const mode = Settings.get().edge
    if (this.connection && !this.connection.closed && this.mode === mode) return this.connection
    if (this.connection && this.mode !== mode) await this.close()
    this.mode = mode
    return (this.launching ??= this.launch().finally(() => (this.launching = undefined)))
  }

  /**
   * Ajan çökmüş ya da Edge henüz kapanmamışsa eski süreç profili kilitli tutar ve yeni pencere hemen kapanır. Eski süreç
   * bulunup düzgünce kapatılır; yalnızca bu profilin Edge'i etkilenir.
   */
  private async reclaim(portFile: string) {
    const text = fs.existsSync(portFile) ? fs.readFileSync(portFile, "utf8").trim().split("\n") : []
    if (text.length !== 2) return
    const old = await Promise.race([
      Connection.open(`ws://127.0.0.1:${text[0]!.trim()}${text[1]!.trim()}`).catch(() => undefined),
      sleep(2000).then(() => undefined),
    ])
    if (!old) return
    await old.send("Browser.close", {}, undefined, 3000).catch(() => {})
    for (let attempt = 0; attempt < 50 && !old.closed; attempt++) await sleep(100)
    await sleep(500)
  }

  private async launch(): Promise<Connection> {
    this.tabs.clear()
    this.sessions.clear()
    if (this.mode === "uzanti") return this.prepare(new Connection(await EdgeBridge.channel()))
    const executable = Browsers.find()
    if (!executable) throw new Error("Microsoft Edge bulunamadı.")
    if (Browsers.debuggingBlocked())
      throw new Error("Kurum politikası (RemoteDebuggingAllowed) Edge'in uzaktan yönetilmesini kapatmış. BT'nin izin vermesi gerekir.")
    const profile = path.join(Settings.root(), "tarayici")
    fs.mkdirSync(profile, { recursive: true })
    const portFile = path.join(profile, "DevToolsActivePort")
    await this.reclaim(portFile)
    const proxy = await GuardProxy.port()
    for (let attempt = 1; ; attempt++) {
      // Önceki açılıştan kalan dosya yanlış bağlantı noktası gösterir.
      fs.rmSync(portFile, { force: true })
      const address = await this.spawn(executable, profile, portFile, proxy)
      if (address) {
        const connection = await Connection.open(address)
        // Edge ilk süreci kapatıp gerçek tarayıcıyı ayrı süreçte açabilir; ajan kapanınca o da kapansın.
        const started = this.process?.pid
        void connection
          .send("SystemInfo.getProcessInfo")
          .then(({ processInfo }) => {
            const pid = (processInfo as { type: string; id: number }[]).find((item) => item.type === "browser")?.id
            if (!pid || pid === started) return
            // Bağlantı kapandıysa Edge zaten kapanmıştır; numara başka bir sürece geçmiş olabilir, dokunulmaz.
            const stop = () => {
              if (connection.closed) return
              try {
                process.kill(pid)
              } catch {}
            }
            process.once("exit", stop)
          })
          .catch(() => {})
        return this.prepare(connection)
      }
      if (attempt === 4)
        throw new Error("Edge açılıp hemen kapandı. Ajanın Edge penceresi açık kaldıysa kapatın; sürerse kurum politikası engelliyor olabilir.")
      await sleep(attempt * 700)
    }
  }

  /** Edge'i başlatır ve yönetim adresini döndürür; süreç hemen kapandıysa undefined. */
  private async spawn(executable: string, profile: string, portFile: string, proxy: number) {
    const child = spawn(
      executable,
      [
        "--remote-debugging-port=0",
        `--user-data-dir=${profile}`,
        `--proxy-server=http://127.0.0.1:${proxy}`,
        "--proxy-bypass-list=<-loopback>",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-sync",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-domain-reliability",
        "--disable-quic",
        "--window-size=1280,900",
        ...(process.env.KURUM_TARAYICI_GIZLI === "1" ? ["--headless=new"] : []),
        "about:blank",
      ],
      { stdio: "ignore" },
    )
    this.process = child
    // Edge bazen ilk süreci kapatıp yerine yenisini açar (bekleyen güncelleme gibi); o zaman yönetim adresi yine yazılır.
    let exited: number | undefined
    child.once("exit", () => (exited ??= Date.now()))
    child.once("error", () => (exited ??= Date.now()))
    const stop = () => child.kill()
    process.once("exit", stop)
    child.once("exit", () => process.off("exit", stop))
    for (let attempt = 0; attempt < 100; attempt++) {
      await sleep(150)
      const text = fs.existsSync(portFile) ? fs.readFileSync(portFile, "utf8").trim().split("\n") : []
      if (text.length === 2) {
        return `ws://127.0.0.1:${text[0]!.trim()}${text[1]!.trim()}`
      }
      if (exited !== undefined && Date.now() - exited > 4000) return
    }
    child.kill()
    throw new Error("Edge yönetim bağlantısını açmadı. Kurum politikası uzaktan yönetimi engelliyor olabilir.")
  }

  private async prepare(connection: Connection) {
    this.connection = connection
    this.listen(connection)
    await connection.send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(() => {})
    await connection.send("Target.setDiscoverTargets", { discover: true })
    const { targetInfos } = await connection.send("Target.getTargets")
    for (const info of targetInfos as Json[]) if (info.type === "page") await this.attach(info.targetId)
    return connection
  }

  private listen(connection: Connection) {
    const tabOf = (session?: string) => (session ? this.sessions.get(session) : undefined)
    connection.on("Target.targetCreated", ({ targetInfo }) => {
      if (targetInfo.type === "page") void this.attach(targetInfo.targetId).catch(() => {})
    })
    connection.on("Target.targetInfoChanged", ({ targetInfo }) => {
      const tab = [...this.tabs.values()].find((item) => item.target === targetInfo.targetId)
      if (tab) Object.assign(tab, { url: targetInfo.url, title: targetInfo.title })
    })
    connection.on("Target.targetDestroyed", ({ targetId }) => {
      for (const tab of this.tabs.values()) if (tab.target === targetId) this.tabs.delete(tab.id)
    })
    connection.on("Target.attachedToTarget", ({ sessionId, targetInfo }, parent) => {
      const tab = tabOf(parent)
      if (!tab) return
      this.sessions.set(sessionId, tab)
      if (targetInfo.type === "iframe") tab.frames.add(sessionId)
      void this.guard(sessionId, targetInfo.type === "iframe").finally(() =>
        connection.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {}),
      )
    })
    connection.on("Target.detachedFromTarget", ({ sessionId }) => {
      tabOf(sessionId)?.frames.delete(sessionId)
      this.sessions.delete(sessionId)
    })
    connection.on("Fetch.requestPaused", ({ requestId, request }, session) => {
      void this.decide(request.url)
        .then((reason) =>
          reason
            ? (push(tabOf(session)?.network ?? [], `ENGELLENDİ ${request.method} ${new URL(request.url).host} (${reason})`),
              connection.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, session))
            : connection.send("Fetch.continueRequest", { requestId }, session),
        )
        .catch(() => {})
    })
    connection.on("Runtime.consoleAPICalled", ({ type, args }, session) =>
      push(tabOf(session)?.console ?? [], `[${type}] ${(args as Json[]).map((item) => item.value ?? item.description ?? item.type).join(" ")}`),
    )
    connection.on("Runtime.exceptionThrown", ({ exceptionDetails }, session) =>
      push(tabOf(session)?.console ?? [], `[hata] ${exceptionDetails.exception?.description ?? exceptionDetails.text}`),
    )
    connection.on("Network.responseReceived", ({ response, type }, session) => {
      if (["Document", "XHR", "Fetch"].includes(type) || response.status >= 400)
        push(tabOf(session)?.network ?? [], `${response.status} ${type} ${response.url}`)
    })
    connection.on("Page.javascriptDialogOpening", ({ message, type }, session) => {
      const tab = tabOf(session)
      if (tab) tab.dialog = `${type}: ${message}`
    })
    connection.on("Page.javascriptDialogClosed", (_, session) => {
      const tab = tabOf(session)
      if (tab) tab.dialog = undefined
    })
  }

  /** Sekme, ajanın çalışabileceği bir adreste mi; değilse nedeni. */
  reachable = (url: string) => this.decide(url)

  private async decide(raw: string) {
    const url = URL.parse(raw)
    if (!url) return "adres okunamadı"
    if (["data:", "blob:", "about:"].includes(url.protocol)) return
    if (url.protocol !== "http:" && url.protocol !== "https:") return `${url.protocol} desteklenmiyor`
    return Egress.resolveAllowed(url.hostname).then(
      () => undefined,
      (error: Error & { reason?: string }) => error.reason ?? error.message,
    )
  }

  private async guard(session: string, page: boolean) {
    const send = (method: string, params: Json = {}) => this.connection!.send(method, params, session).catch(() => {})
    const own = this.mode === "uzanti"
    if (!own) await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] })
    await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: !own, flatten: true })
    await Promise.all([send("Runtime.enable"), send("Network.enable")])
    if (page) await Promise.all([send("Page.enable"), send("DOM.enable"), send("Accessibility.enable")])
  }

  private async attach(target: string): Promise<Tab> {
    const known = [...this.tabs.values()].find((tab) => tab.target === target)
    if (known) return known
    const { sessionId } = await this.connection!.send("Target.attachToTarget", { targetId: target, flatten: true })
    // Adres baştan bilinmeli: izinler ve iç ağ denetimi sekmenin adresine göre verilir.
    const { targetInfo } = await this.connection!.send("Target.getTargetInfo", { targetId: target })
    const again = [...this.tabs.values()].find((tab) => tab.target === target)
    if (again) return again
    const tab: Tab = {
      id: `t${++this.counter}`, target, session: sessionId, url: targetInfo.url, title: targetInfo.title,
      frames: new Set(), refs: new Map(), counter: 0, console: [], network: [],
    }
    this.tabs.set(tab.id, tab)
    this.sessions.set(sessionId, tab)
    await this.guard(sessionId, true)
    return tab
  }

  list() {
    return [...this.tabs.values()].map((tab) => ({ id: tab.id, url: tab.url, title: tab.title }))
  }

  peek(id?: string) {
    return id ? this.tabs.get(id) : [...this.tabs.values()].at(-1)
  }

  private async tab(id?: string): Promise<Tab> {
    await this.connect()
    const tab = this.peek(id)
    if (!tab) throw new Error(id ? `${id} sekmesi yok. Açık sekmeler: ${this.list().map((item) => item.id).join(", ") || "yok"}` : "Açık sekme yok; önce open kullan.")
    return tab
  }

  private async settle(tab: Tab, first = 250) {
    await sleep(first)
    const deadline = Date.now() + 8000
    while (Date.now() < deadline) {
      if (tab.dialog) return
      const state = await this.connection!.send("Runtime.evaluate", { expression: "document.readyState", returnByValue: true }, tab.session, 3000).catch(() => undefined)
      if (state?.result?.value === "complete") break
      await sleep(150)
    }
    await sleep(150)
    const info = await this.connection!.send("Target.getTargetInfo", { targetId: tab.target }).catch(() => undefined)
    if (info) Object.assign(tab, { url: info.targetInfo.url, title: info.targetInfo.title })
  }

  async open(raw: string, id?: string, fresh = false): Promise<Tab> {
    const reason = await this.decide(raw)
    if (reason) throw new Error(`${URL.parse(raw)?.host ?? raw} açılamaz: ${reason}`)
    await this.connect()
    const tab = fresh || this.tabs.size === 0
      ? await this.attach((await this.connection!.send("Target.createTarget", { url: "about:blank" })).targetId)
      : await this.tab(id)
    const result = await this.connection!.send("Page.navigate", { url: raw }, tab.session)
    if (result.errorText) throw new Error(`Sayfa açılamadı: ${result.errorText}`)
    await this.settle(tab)
    return tab
  }

  async history(step: -1 | 1, id?: string) {
    const tab = await this.tab(id)
    const { currentIndex, entries } = await this.connection!.send("Page.getNavigationHistory", {}, tab.session)
    const entry = entries[currentIndex + step]
    if (!entry) throw new Error(step < 0 ? "Geri gidilecek sayfa yok" : "İleri gidilecek sayfa yok")
    await this.connection!.send("Page.navigateToHistoryEntry", { entryId: entry.id }, tab.session)
    await this.settle(tab)
    return tab
  }

  async reload(id?: string) {
    const tab = await this.tab(id)
    await this.connection!.send("Page.reload", {}, tab.session)
    await this.settle(tab)
    return tab
  }

  /** Sayfanın erişilebilirlik ağacını satır satır döndürür; etkileşimli öğeler `[e12]` gibi bir numara alır. */
  async snapshot(id?: string, options: { filter?: string; limit?: number } = {}) {
    const tab = await this.tab(id)
    if (tab.dialog) return `Sayfada açık bir iletişim kutusu var → ${tab.dialog}\n(dialog eylemiyle kapat)`
    tab.refs = new Map()
    tab.counter = 0
    const lines: string[] = []
    const collect = async (session: string, frameId?: string) => {
      const tree = await this.connection!.send("Accessibility.getFullAXTree", frameId ? { frameId } : {}, session).catch(() => undefined)
      if (tree) this.render(tab, session, tree.nodes, lines)
    }
    const { frameTree } = await this.connection!.send("Page.getFrameTree", {}, tab.session)
    await collect(tab.session)
    const children = (node: Json): Json[] => (node.childFrames ?? []).flatMap((child: Json) => [child.frame, ...children(child)])
    for (const frame of children(frameTree)) {
      const before = lines.length
      await collect(tab.session, frame.id)
      if (lines.length > before) lines.splice(before, 0, `— iframe ${frame.name || frame.url} —`)
    }
    for (const session of tab.frames) {
      lines.push("— iframe —")
      await collect(session)
    }
    const wanted = options.filter?.toLocaleLowerCase("tr")
    const shown = wanted ? lines.filter((line) => line.toLocaleLowerCase("tr").includes(wanted)) : lines
    const limit = options.limit ?? 250
    return [
      ...shown.slice(0, limit),
      ...(shown.length > limit ? [`… ${shown.length - limit} satır daha var; filter ile daralt`] : []),
      ...(shown.length === 0 ? [wanted ? `"${options.filter}" içeren öğe yok` : "Sayfa boş görünüyor"] : []),
    ].join("\n")
  }

  private render(tab: Tab, session: string, nodes: Json[], lines: string[]) {
    const byID = new Map(nodes.map((node) => [node.nodeId as string, node]))
    const walk = (node: Json, depth: number, parentName: string) => {
      const role = String(node.role?.value ?? "")
      const name = String(node.name?.value ?? "").replace(/\s+/g, " ").trim()
      const properties = Object.fromEntries((node.properties ?? []).map((item: Json) => [item.name, item.value?.value]))
      let next = depth
      const interactive = INTERACTIVE.has(role) || (properties.focusable === true && role !== "RootWebArea" && !node.ignored)
      const text = role === "StaticText"
      if (!node.ignored && (interactive || text ? !(text && (!name || parentName.includes(name))) : !SILENT.has(role) && (name || role === "table" || role === "form" || role === "dialog"))) {
        let line = `${"  ".repeat(Math.min(depth, 12))}- ${text ? `"${name.slice(0, 300)}"` : `${role}${name ? ` "${name.slice(0, 160)}"` : ""}`}`
        if (interactive && node.backendDOMNodeId) {
          const ref = `e${++tab.counter}`
          tab.refs.set(ref, { session, node: node.backendDOMNodeId, role, name })
          line += ` [${ref}]`
        }
        const value = node.value?.value
        if (value !== undefined && value !== "" && value !== name) line += ` değer="${String(value).slice(0, 120)}"`
        for (const key of ["checked", "selected", "expanded", "pressed"]) if (properties[key] !== undefined && properties[key] !== "false" && properties[key] !== false) line += ` ${key}`
        if (properties.disabled) line += " disabled"
        if (properties.invalid && properties.invalid !== "false") line += " invalid"
        lines.push(line)
        next = depth + 1
      }
      for (const child of node.childIds ?? []) {
        const item = byID.get(child)
        if (item) walk(item, next, name || parentName)
      }
    }
    for (const node of nodes) if (!node.parentId || !byID.has(node.parentId)) walk(node, 0, "")
  }

  ref(tab: Tab, ref: string): Ref {
    const found = tab.refs.get(ref.replace(/^\[|\]$/g, ""))
    if (!found) throw new Error(`${ref} artık geçerli değil. Yeni bir snapshot al ve güncel numarayı kullan.`)
    return found
  }

  private async point(ref: Ref) {
    const send = (method: string, params: Json) => this.connection!.send(method, params, ref.session)
    await send("DOM.scrollIntoViewIfNeeded", { backendNodeId: ref.node }).catch(() => {})
    const { quads } = await send("DOM.getContentQuads", { backendNodeId: ref.node }).catch(() => ({ quads: [] }))
    const quad = (quads as number[][]).find((item) => Math.abs((item[4]! - item[0]!) * (item[5]! - item[1]!)) > 1)
    return quad ? { x: (quad[0]! + quad[4]!) / 2, y: (quad[1]! + quad[5]!) / 2 } : undefined
  }

  private async call(ref: Ref, functionDeclaration: string, args: unknown[] = []) {
    const { object } = await this.connection!.send("DOM.resolveNode", { backendNodeId: ref.node }, ref.session)
    const result = await this.connection!.send(
      "Runtime.callFunctionOn",
      { objectId: object.objectId, functionDeclaration, arguments: args.map((value) => ({ value })), returnByValue: true, awaitPromise: true, userGesture: true },
      ref.session,
    )
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value
  }

  /** Sayfa alert/confirm açarsa Edge girdi komutunu kutu kapanana kadar yanıtlamaz; kutu görününce beklenmez. */
  private async input(tab: Tab, work: Promise<unknown>) {
    let settled = false
    const done = work.finally(() => (settled = true))
    done.catch(() => {})
    const dialog = (async () => {
      while (!settled && !tab.dialog) await sleep(40)
    })()
    await Promise.race([done, dialog])
  }

  async click(tab: Tab, name: string, double = false) {
    const ref = this.ref(tab, name)
    const point = await this.point(ref)
    // Görünür alanı olmayan öğe (gizli onay kutusu gibi) doğrudan tetiklenir.
    if (!point) await this.input(tab, this.call(ref, "function () { this.click() }"))
    else
      for (const clickCount of double ? [1, 2] : [1])
        for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
          if (tab.dialog) break
          await this.input(tab, this.connection!.send("Input.dispatchMouseEvent", { type, ...point, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : clickCount }, ref.session))
        }
    await this.settle(tab)
  }

  async type(tab: Tab, name: string, text: string, append = false) {
    const ref = this.ref(tab, name)
    await this.connection!.send("DOM.focus", { backendNodeId: ref.node }, ref.session).catch(() => this.call(ref, "function () { this.focus() }"))
    if (!append)
      await this.call(ref, `function () {
        if (this.isContentEditable) { getSelection().selectAllChildren(this) }
        else if ("value" in this) {
          const proto = this instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
          Object.getOwnPropertyDescriptor(proto, "value").set.call(this, "")
          this.dispatchEvent(new Event("input", { bubbles: true, composed: true }))
        }
      }`)
    if (text) await this.connection!.send("Input.insertText", { text }, ref.session)
    await this.call(ref, 'function () { this.dispatchEvent(new Event("change", { bubbles: true, composed: true })) }')
    await this.settle(tab, 100)
  }

  async select(tab: Tab, name: string, wanted: string) {
    const chosen = await this.call(this.ref(tab, name), `function (wanted) {
      if (!(this instanceof HTMLSelectElement)) return null
      const option = [...this.options].find((o) => o.value === wanted || o.text.trim() === wanted.trim())
      if (!option) return { error: [...this.options].map((o) => o.text.trim()).slice(0, 40) }
      this.value = option.value
      this.dispatchEvent(new Event("input", { bubbles: true, composed: true }))
      this.dispatchEvent(new Event("change", { bubbles: true, composed: true }))
      return { text: option.text.trim() }
    }`, [wanted])
    if (!chosen) throw new Error("Bu öğe standart bir <select> değil. Önce click ile aç, sonra seçeneğe click yap.")
    if (chosen.error) throw new Error(`"${wanted}" seçeneği yok. Var olanlar: ${chosen.error.join(", ")}`)
    await this.settle(tab, 100)
    return chosen.text as string
  }

  async press(tab: Tab, combination: string) {
    const parts = combination.split("+").map((part) => part.trim())
    const last = parts.pop() ?? ""
    const modifiers = parts.reduce((sum, part) => sum | (MODIFIERS[part.toLowerCase()] ?? 0), 0)
    const known = KEYS[last.toLowerCase()]
    const key = known ?? (last.length === 1 ? { code: `Key${last.toUpperCase()}`, key: last, vk: last.toUpperCase().charCodeAt(0), text: modifiers & ~8 ? undefined : last } : undefined)
    if (!key) throw new Error(`Bilinmeyen tuş: ${combination}`)
    const event = { modifiers, key: key.key, code: key.code, windowsVirtualKeyCode: key.vk }
    await this.input(tab, this.connection!.send("Input.dispatchKeyEvent", { type: key.text ? "keyDown" : "rawKeyDown", ...event, ...(key.text ? { text: key.text } : {}) }, tab.session))
    if (!tab.dialog) await this.input(tab, this.connection!.send("Input.dispatchKeyEvent", { type: "keyUp", ...event }, tab.session))
    await this.settle(tab)
  }

  async scroll(tab: Tab, amount: number) {
    await this.connection!.send("Runtime.evaluate", { expression: `window.scrollBy(0, ${Math.round(amount)})` }, tab.session)
    await sleep(200)
  }

  describe(tab: Tab, name: string): Promise<Json> {
    return this.call(this.ref(tab, name), DESCRIBE)
  }

  async evaluate(tab: Tab, expression: string) {
    if (this.own) throw new Error("Kullanıcının kendi Edge'inde betik çalıştırılmaz. click, type ve inspect kullan.")
    const result = await this.connection!.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true, timeout: 15_000 }, tab.session)
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value === undefined ? String(result.result.description ?? "undefined") : JSON.stringify(result.result.value, null, 2)
  }

  async waitFor(tab: Tab, text: string | undefined, seconds: number) {
    const deadline = Date.now() + Math.min(Math.max(seconds, 0), 60) * 1000
    if (!text) {
      await sleep(deadline - Date.now())
      return true
    }
    do {
      if (/^\s*- /.test(await this.snapshot(tab.id, { filter: text, limit: 1 }))) return true
      await sleep(400)
    } while (Date.now() < deadline)
    return false
  }

  async dialog(tab: Tab, accept: boolean, text?: string) {
    if (!tab.dialog) throw new Error("Açık iletişim kutusu yok")
    await this.connection!.send("Page.handleJavaScriptDialog", { accept, ...(text === undefined ? {} : { promptText: text }) }, tab.session)
    await this.settle(tab)
  }

  async screenshot(tab: Tab) {
    const { data } = await this.connection!.send("Page.captureScreenshot", { format: "png" }, tab.session)
    const directory = path.join(Settings.root(), "ekran")
    fs.mkdirSync(directory, { recursive: true })
    const name = `tarayici-${Date.now()}.png`
    fs.writeFileSync(path.join(directory, name), Buffer.from(data, "base64"))
    return { name, file: path.join(directory, name), data: data as string }
  }

  async close(id?: string) {
    if (!id) {
      if (this.connection && !this.connection.closed) await this.connection.send("Browser.close").catch(() => {})
      const child = this.process
      this.process = undefined
      // Profil kilidi bırakılana kadar beklenir; yoksa hemen ardından açılan pencere kapanır.
      for (let attempt = 0; child && child.exitCode === null && child.signalCode === null && attempt < 40; attempt++) await sleep(100)
      if (child?.exitCode === null) child.kill()
      this.connection = undefined
      this.tabs.clear()
      return
    }
    const tab = await this.tab(id)
    await this.connection!.send("Target.closeTarget", { targetId: tab.target })
    this.tabs.delete(id)
  }
}

let driver: Driver | undefined
export const get = () => (driver ??= new Driver())
export type Instance = Driver
