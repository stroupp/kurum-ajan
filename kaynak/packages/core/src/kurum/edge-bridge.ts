export * as EdgeBridge from "./edge-bridge.js"

import { Keys } from "@opencode/util/kurum/keys"
import type { ServerWebSocket } from "bun"
import { createHash, randomBytes, timingSafeEqual } from "node:crypto"

/**
 * Edge uzantısının bağlandığı loopback WebSocket sunucusu. Yalnızca bilinen uzantı kimliğinden ve eşleştirme anahtarını
 * bilen bağlantıyı kabul eder. Bağlantı kurulunca iki yönde DevTools iletileri taşır.
 */

/** `manifest.json` içindeki açık anahtardan türeyen sabit kimlik; BT izin listesine bu yazılır. */
export const EXTENSION_ID = "blfbmdoepjaeeamimhbmieojhdkmohfk"
const FIRST_PORT = 4766
const KEY_ID = "edge-uzantisi"

export interface Channel {
  readonly send: (text: string) => void
  readonly onMessage: (listener: (text: string) => void) => void
  readonly onClose: (listener: () => void) => void
}

interface State {
  accepted: boolean
}

let server: ReturnType<typeof Bun.serve> | undefined
let active: ServerWebSocket<State> | undefined
let messages = new Set<(text: string) => void>()
let closes = new Set<() => void>()
const arrivals = new Set<() => void>()

const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest())

async function key() {
  const stored = await Keys.get(KEY_ID)
  if (stored) return stored
  const created = randomBytes(32).toString("base64url")
  await Keys.set(KEY_ID, created)
  return created
}

export async function start() {
  if (server) return server.port!
  const secret = await key()
  for (let port = FIRST_PORT; port <= FIRST_PORT + 10; port++) {
    try {
      server = Bun.serve<State>({
        hostname: "127.0.0.1",
        port,
        fetch(request, self) {
          if (request.headers.get("origin") !== `chrome-extension://${EXTENSION_ID}`) return new Response(null, { status: 403 })
          return self.upgrade(request, { data: { accepted: false } }) ? undefined : new Response(null, { status: 400 })
        },
        websocket: {
          maxPayloadLength: 64 * 1024 * 1024,
          idleTimeout: 120,
          message(socket, raw) {
            const text = String(raw)
            if (!socket.data.accepted) {
              const hello: unknown = JSON.parse(text)?.merhaba
              if (typeof hello !== "string" || !same(hello, secret)) return socket.close()
              socket.data.accepted = true
              active?.close()
              active = socket
              messages = new Set()
              closes = new Set()
              socket.send('{"tamam":true}')
              for (const arrival of arrivals) arrival()
              return
            }
            if (socket !== active || text === '{"ping":true}') return
            for (const listener of messages) listener(text)
          },
          close(socket) {
            if (socket !== active) return
            active = undefined
            for (const listener of closes) listener()
          },
        },
      })
      return port
    } catch (error) {
      if (!/EADDRINUSE|in use/i.test(String((error as NodeJS.ErrnoException).code ?? error))) throw error
    }
  }
  throw new Error("Edge köprüsü için boş bağlantı noktası yok (4766-4776).")
}

export async function code() {
  return `${await start()}.${await key()}`
}

export const connected = () => active !== undefined

/** Uzantı bağlanana kadar kısa süre bekler. */
export async function channel(): Promise<Channel> {
  await start()
  if (!active)
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        clearTimeout(timer)
        arrivals.delete(done)
        resolve()
      }
      const timer = setTimeout(() => {
        arrivals.delete(done)
        reject(new Error("Edge uzantısı bağlı değil. Kullanıcıdan Edge'i açmasını ve Ayarlar → Edge bölümündeki eşleştirmeyi denetlemesini iste."))
      }, 8000)
      arrivals.add(done)
    })
  const socket = active!
  const [incoming, ending] = [messages, closes]
  return {
    send: (text) => void socket.send(text),
    onMessage: (listener) => void incoming.add(listener),
    onClose: (listener) => void ending.add(listener),
  }
}

export function stop() {
  active?.close()
  void server?.stop(true)
  server = undefined
  active = undefined
}
