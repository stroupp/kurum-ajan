// Kurum Ajan Köprüsü: ajanın yalnızca paylaşılan sekmeleri yönetmesini sağlar.
// Yalnızca bu bilgisayardaki (127.0.0.1) Kurum Ajan'a, eşleştirme anahtarıyla bağlanır. Dışarıya istek yapmaz.

const PORTS = Array.from({ length: 11 }, (_, i) => 4766 + i)
const TITLE = "Kurum Ajan"

/** Paylaşılan sekmeler. created: sekmeyi ajan açtı; iş bitince kapatılabilir. Kullanıcının sekmesi asla kapatılmaz. */
const shared = new Map()
/** iframe oturumu -> sekme */
const children = new Map()
let socket
let connecting = false
let state = "kapali"

const send = (message) => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message))
const targetID = (tabId) => `tab-${tabId}`
const tabOf = (value) => Number(String(value).replace("tab-", ""))
const info = (tab) => ({ targetId: targetID(tab.id), type: "page", title: tab.title ?? "", url: tab.url ?? "", attached: true })
const allowedURL = (url) => /^https?:/i.test(url ?? "") || url === "about:blank"

function setState(next) {
  state = next
  chrome.action.setBadgeText({ text: next === "bagli" ? (shared.size ? String(shared.size) : "") : next === "kapali" ? "" : "!" })
  chrome.action.setBadgeBackgroundColor({ color: next === "bagli" ? "#0f5c63" : "#b3261e" })
}

async function share(tabId, created) {
  if (shared.has(tabId)) return
  const tab = await chrome.tabs.get(tabId)
  if (!allowedURL(tab.url || tab.pendingUrl || "about:blank")) throw new Error("Bu sayfa paylaşılamaz (yalnızca http/https).")
  await chrome.debugger.attach({ tabId }, "1.3")
  shared.set(tabId, { created })
  try {
    const existing = (await chrome.tabGroups.query({ title: TITLE, windowId: tab.windowId }))[0]
    const groupId = await chrome.tabs.group({ tabIds: tabId, ...(existing ? { groupId: existing.id } : { createProperties: { windowId: tab.windowId } }) })
    await chrome.tabGroups.update(groupId, { title: TITLE, color: "cyan" })
  } catch {
    // Sabitlenmiş sekme gruplanamaz; paylaşım yine geçerlidir.
  }
  setState(state)
  send({ method: "Target.targetCreated", params: { targetInfo: info(await chrome.tabs.get(tabId)) } })
}

async function unshare(tabId, detach = true) {
  if (!shared.delete(tabId)) return
  for (const [session, owner] of children) if (owner === tabId) children.delete(session)
  if (detach) await chrome.debugger.detach({ tabId }).catch(() => {})
  await chrome.tabs.ungroup(tabId).catch(() => {})
  setState(state)
  send({ method: "Target.targetDestroyed", params: { targetId: targetID(tabId) } })
}

async function closeOrRelease(tabId) {
  const created = shared.get(tabId)?.created
  await unshare(tabId)
  if (created) await chrome.tabs.remove(tabId).catch(() => {})
}

/** DevTools'un tarayıcı düzeyindeki komutlarının sekme karşılıkları. */
const HANDLERS = {
  "Browser.setDownloadBehavior": async () => ({}),
  "Target.setDiscoverTargets": async () => ({}),
  "Target.getTargets": async () => ({ targetInfos: (await Promise.all([...shared.keys()].map((id) => chrome.tabs.get(id)))).map(info) }),
  "Target.attachToTarget": async ({ targetId }) => {
    if (!shared.has(tabOf(targetId))) throw new Error("Sekme paylaşılmamış")
    return { sessionId: targetId }
  },
  "Target.createTarget": async () => {
    const tab = await chrome.tabs.create({ url: "about:blank", active: true })
    await share(tab.id, true)
    return { targetId: targetID(tab.id) }
  },
  "Target.getTargetInfo": async ({ targetId }) => ({ targetInfo: info(await chrome.tabs.get(tabOf(targetId))) }),
  "Target.closeTarget": async ({ targetId }) => (await closeOrRelease(tabOf(targetId)), { success: true }),
  "Browser.close": async () => {
    for (const tabId of [...shared.keys()]) await closeOrRelease(tabId)
    return {}
  },
}

async function command({ method, params, sessionId }) {
  if (!sessionId) {
    if (!HANDLERS[method]) throw new Error(`${method} desteklenmiyor`)
    return HANDLERS[method](params ?? {})
  }
  const child = children.get(sessionId)
  const tabId = child ?? tabOf(sessionId)
  if (!shared.has(tabId)) throw new Error("Sekme artık paylaşılmıyor")
  return (await chrome.debugger.sendCommand(child === undefined ? { tabId } : { tabId, sessionId }, method, params ?? {})) ?? {}
}

function open(port, key) {
  return new Promise((resolve) => {
    const candidate = new WebSocket(`ws://127.0.0.1:${port}/kopru`)
    const timer = setTimeout(() => candidate.close(), 3000)
    let accepted = false
    candidate.onopen = () => candidate.send(JSON.stringify({ merhaba: key }))
    candidate.onmessage = (event) => {
      const message = JSON.parse(event.data)
      if (!accepted) {
        if (!message.tamam) return candidate.close()
        accepted = true
        clearTimeout(timer)
        return resolve(candidate)
      }
      if (message.ping) return
      command(message).then(
        (result) => candidate.send(JSON.stringify({ id: message.id, result, sessionId: message.sessionId })),
        (error) => candidate.send(JSON.stringify({ id: message.id, error: { message: error?.message ?? String(error) }, sessionId: message.sessionId })),
      )
    }
    candidate.onclose = () => {
      clearTimeout(timer)
      if (!accepted) return resolve(undefined)
      if (socket === candidate) {
        socket = undefined
        // Ajan kapandı: hiçbir sekme bağlı kalmaz.
        for (const tabId of [...shared.keys()]) void unshare(tabId)
        setState("bekliyor")
      }
    }
    candidate.onerror = () => {}
  })
}

async function connect() {
  if (connecting || socket) return
  const { esleme } = await chrome.storage.local.get("esleme")
  if (!esleme) return setState("kapali")
  connecting = true
  try {
    for (const port of [esleme.port, ...PORTS.filter((item) => item !== esleme.port)]) {
      const found = await open(port, esleme.anahtar)
      if (!found) continue
      socket = found
      if (port !== esleme.port) await chrome.storage.local.set({ esleme: { ...esleme, port } })
      setState("bagli")
      for (const tabId of shared.keys()) send({ method: "Target.targetCreated", params: { targetInfo: info(await chrome.tabs.get(tabId)) } })
      return
    }
    setState("bekliyor")
  } finally {
    connecting = false
  }
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (!shared.has(source.tabId)) return
  if (method === "Target.attachedToTarget") children.set(params.sessionId, source.tabId)
  if (method === "Target.detachedFromTarget") children.delete(params.sessionId)
  send({ method, params, sessionId: source.sessionId ?? targetID(source.tabId) })
})
// Kullanıcı Edge'in "hata ayıklanıyor" çubuğunda İptal'e basarsa paylaşım hemen biter.
chrome.debugger.onDetach.addListener((source) => source.tabId && !source.sessionId && void unshare(source.tabId, false))
chrome.tabs.onRemoved.addListener((tabId) => void unshare(tabId, false))
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (shared.has(tabId) && (change.url || change.title)) send({ method: "Target.targetInfoChanged", params: { targetInfo: info(tab) } })
})
// Paylaşılan sekmenin açtığı yeni sekme (target=_blank) da işin parçasıdır.
chrome.tabs.onCreated.addListener((tab) => {
  if (tab.openerTabId === undefined || !shared.has(tab.openerTabId)) return
  setTimeout(() => void share(tab.id, true).catch(() => {}), 300)
})

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  const work = {
    durum: async () => ({}),
    esles: async () => {
      const match = /^(\d{4,5})\.([\w-]{20,})$/.exec(String(message.kod).trim())
      if (!match) throw new Error("Kod hatalı. Kurum Ajan ayarlarındaki kodu olduğu gibi yapıştırın.")
      socket?.close()
      socket = undefined
      await chrome.storage.local.set({ esleme: { port: Number(match[1]), anahtar: match[2] } })
      await connect()
      if (!socket) throw new Error("Kurum Ajan'a bağlanılamadı. Uygulama açık mı ve “Kendi Edge'im” seçili mi?")
    },
    unut: async () => {
      await chrome.storage.local.remove("esleme")
      socket?.close()
      setState("kapali")
    },
    paylas: async () => share(message.tabId, false),
    birak: async () => unshare(message.tabId),
  }[message.tur]
  if (!work) return
  work()
    .then(() => reply({ durum: state, paylasilan: [...shared.keys()] }))
    .catch((error) => reply({ durum: state, paylasilan: [...shared.keys()], hata: error.message }))
  return true
})

// Hizmet çalışanı uyutulabilir; alarm bağlantıyı yeniden kurar, ping bağlantı varken uyanık tutar.
chrome.alarms.create("baglan", { periodInMinutes: 0.5 })
chrome.alarms.onAlarm.addListener(() => void connect())
chrome.runtime.onStartup.addListener(() => void connect())
chrome.runtime.onInstalled.addListener(() => void connect())
setInterval(() => send({ ping: true }), 20_000)
void connect()
