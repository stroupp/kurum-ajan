export * as EdgeBridge from "./edge-bridge.js"

import { Keys } from "@opencode/util/kurum/keys"
import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import http from "node:http"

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

interface Socket {
  accepted: boolean
  readonly send: (text: string) => void
  readonly close: () => void
}
interface Handlers {
  readonly message: (socket: Socket, text: string) => void
  readonly close: (socket: Socket) => void
}
interface Listening {
  readonly port: number
  readonly stop: () => void
}

const MAX_PAYLOAD = 64 * 1024 * 1024
const ORIGIN = `chrome-extension://${EXTENSION_ID}`

function listenBun(port: number, handlers: Handlers): Listening {
  const sockets = new WeakMap<object, Socket>()
  const instance = Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch(request, self) {
      if (request.headers.get("origin") !== ORIGIN) return new Response(null, { status: 403 })
      return self.upgrade(request, { data: undefined }) ? undefined : new Response(null, { status: 400 })
    },
    websocket: {
      maxPayloadLength: MAX_PAYLOAD,
      idleTimeout: 120,
      open: (raw) => void sockets.set(raw, { accepted: false, send: (text) => void raw.send(text), close: () => raw.close() }),
      message: (raw, data) => handlers.message(sockets.get(raw)!, String(data)),
      close: (raw) => handlers.close(sockets.get(raw)!),
    },
  })
  return { port, stop: () => void instance.stop(true) }
}

interface RawSocket {
  send(text: string): void
  close(): void
  terminate(): void
  on(event: "message" | "close" | "error", listener: (data: unknown) => void): void
}
interface RawServer {
  readonly clients: Iterable<RawSocket>
  handleUpgrade(request: http.IncomingMessage, connection: unknown, head: Buffer, done: (socket: RawSocket) => void): void
}

async function listenNode(port: number, handlers: Handlers): Promise<Listening> {
  // @ts-ignore ws, core paketinin değil derleyen cli paketinin bağımlılığıdır.
  const { WebSocketServer } = (await import("ws")) as { WebSocketServer: new (options: object) => RawServer }
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD })
  const instance = http.createServer((_, response) => void response.writeHead(403).end())
  instance.on("upgrade", (request, connection, head) => {
    if (request.headers.origin !== ORIGIN) return void connection.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
    sockets.handleUpgrade(request, connection, head, (raw) => {
      const socket: Socket = { accepted: false, send: (text) => raw.send(text), close: () => raw.close() }
      raw.on("message", (data) => {
        try {
          handlers.message(socket, String(data))
        } catch {
          raw.close()
        }
      })
      raw.on("close", () => handlers.close(socket))
      raw.on("error", () => raw.terminate())
    })
  })
  await new Promise<void>((resolve, reject) => {
    instance.once("error", reject)
    instance.listen(port, "127.0.0.1", () => resolve())
  })
  return {
    port,
    stop: () => {
      for (const client of sockets.clients) client.terminate()
      instance.close()
    },
  }
}

let server: Listening | undefined
let active: Socket | undefined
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
  if (server) return server.port
  const secret = await key()
  for (let port = FIRST_PORT; port <= FIRST_PORT + 10; port++) {
    try {
      const handlers: Handlers = {
        message(socket, text) {
          if (!socket.accepted) {
            const hello: unknown = JSON.parse(text)?.merhaba
            if (typeof hello !== "string" || !same(hello, secret)) return socket.close()
            socket.accepted = true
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
      }
      server = typeof Bun === "undefined" ? await listenNode(port, handlers) : listenBun(port, handlers)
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
  server?.stop()
  server = undefined
  active = undefined
}
