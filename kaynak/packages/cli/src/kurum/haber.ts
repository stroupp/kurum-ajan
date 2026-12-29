export * as Haber from "./haber"

/**
 * Arka planda süren işlerin kullanıcıya haberleri. Arayüz hangi sayfada olursa olsun bunları okur; pencere önde değilse
 * bildirim olarak gösterir.
 */

export interface Kayit {
  readonly id: number
  readonly zaman: string
  readonly baslik: string
  readonly metin: string
  /** Test projesinin klasörü; bildirime basınca o projenin sayfası açılır. */
  readonly klasor: string
}

const kayitlar: Kayit[] = []
let son = 0

export function ver(klasor: string, baslik: string, metin: string) {
  kayitlar.push({ id: ++son, zaman: new Date().toISOString(), baslik, metin: metin.slice(0, 300), klasor })
  if (kayitlar.length > 50) kayitlar.shift()
}

/** İlk soruda yalnızca sayaç döner: arayüz açılmadan önceki haberler bildirim olarak yağmaz. */
export const sonrakiler = (id: number | undefined) => ({ son, haberler: id === undefined ? [] : kayitlar.filter((item) => item.id > id) })
