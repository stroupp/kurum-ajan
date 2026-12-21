export * as GuardProxy from "./proxy.js"

import net from "node:net"
import { Egress } from "./egress.js"

/**
 * Loopback'te çalışan küçük bir HTTP/CONNECT vekil sunucusu. Tarayıcı ve ajanın komutları buradan geçer; yalnızca özel
 * ağa çözülen ya da yönetici listesindeki adreslere bağlanır. Bağlantı, denetlenen IP'ye kurulur; adın denetimden sonra
 * başka bir adrese çözülmesi sonucu değiştirmez.
 */

/** Edge'in kendi arka plan hizmetleri. DNS sorgusu bile yapılmadan reddedilir ve kayda yazılmaz. */
const EDGE_SERVICES = /(^|\.)(microsoft|msn|bing|office|live|skype|msedge|windows|microsoftonline|azureedge|edgekey|s-microsoft)\.(com|net)$/i

const MAX_HEAD = 64 * 1024

const refuse = (client: net.Socket, status: string, message: string) => {
  const body = `Kurum Ajan: ${message}\n`
  client.end(
    `HTTP/1.1 ${status}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
  )
}

const splitHost = (value: string, port: number) => {
  const match = /^\[([^\]]+)\](?::(\d+))?$/.exec(value) ?? /^([^:]+)(?::(\d+))?$/.exec(value)
  return match ? { host: match[1]!, port: match[2] ? Number(match[2]) : port } : undefined
}

function join(client: net.Socket, upstream: net.Socket) {
  const abort = () => {
    client.destroy()
    upstream.destroy()
  }
  client.on("error", abort)
  upstream.on("error", abort)
  // Bir taraf kapanınca öteki hemen yok edilmez: tamponda bekleyen son baytlar da gönderildikten sonra kapanır.
  upstream.on("close", () => client.end())
  client.on("close", () => upstream.destroy())
  client.pipe(upstream)
  upstream.pipe(client)
}

async function route(client: net.Socket, head: string, rest: Buffer) {
  const [first = "", ...headers] = head.split("\r\n")
  const [method = "", target = ""] = first.split(" ")
  const connect = method.toUpperCase() === "CONNECT"
  const url = connect ? undefined : URL.parse(target)
  const place = connect
    ? splitHost(target, 443)
    : url?.protocol === "http:"
      ? { host: url.hostname, port: Number(url.port || 80) }
      : undefined
  if (!place) return refuse(client, "400 Bad Request", "istek anlaşılamadı")
  if (EDGE_SERVICES.test(place.host) && !Egress.managed().hosts.includes(place.host.toLowerCase()))
    return refuse(client, "403 Forbidden", `${place.host} dış adres`)
  const address = await Egress.resolveAllowed(place.host).catch((error: Error) => error)
  if (address instanceof Error) return refuse(client, "403 Forbidden", address.message)
  const upstream = net.connect(place.port, address)
  upstream.once("error", (error) => {
    if (!client.destroyed && client.bytesWritten === 0) refuse(client, "502 Bad Gateway", `${place.host} adresine ulaşılamadı (${error.message})`)
  })
  upstream.once("connect", () => {
    if (connect) client.write("HTTP/1.1 200 Connection Established\r\n\r\n")
    else {
      // Bağlantı başına tek istek: sonraki istek başka bir ana makineye gidebilir ve yeniden denetlenmelidir.
      const kept = headers.filter((line) => !/^(proxy-|connection:|keep-alive:)/i.test(line))
      upstream.write(`${method} ${url!.pathname}${url!.search} HTTP/1.1\r\n${kept.join("\r\n")}\r\nConnection: close\r\n\r\n`)
    }
    if (rest.length > 0) upstream.write(rest)
    join(client, upstream)
    client.resume()
  })
}

let started: Promise<number> | undefined

/** Vekil sunucuyu bir kez başlatır ve bağlantı noktasını döndürür. */
export const port = () =>
  (started ??= new Promise<number>((resolve, reject) => {
    const server = net.createServer((client) => {
      let head = Buffer.alloc(0)
      const onData = (chunk: Buffer) => {
        head = Buffer.concat([head, chunk])
        const end = head.indexOf("\r\n\r\n")
        if (end < 0) {
          if (head.length > MAX_HEAD) client.destroy()
          return
        }
        client.off("data", onData)
        client.pause()
        route(client, head.subarray(0, end).toString("latin1"), head.subarray(end + 4)).catch(() => client.destroy())
      }
      client.on("data", onData)
      client.on("error", () => client.destroy())
    })
    server.once("error", (error) => {
      started = undefined
      reject(error)
    })
    server.listen(0, "127.0.0.1", () => {
      server.unref()
      resolve((server.address() as net.AddressInfo).port)
    })
  }))
