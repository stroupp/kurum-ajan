/**
 * Geri alınması zor bir işleme benzeyen düğmeler. Bunlar için "hep izin ver" sunulmaz; her seferinde sorulur.
 * Liste bir güvenlik sınırı değil, ikinci bir onay adımıdır.
 */
const WORDS =
  /(^|[^\p{L}])(sil|kaldır|iptal et|gönder|ilet|yayınla|onayla|onay ver|kabul et|öde|ödeme yap|transfer|havale|eft|fast|virman|satın al|imzala|reddet|delete|remove|send|submit|publish|approve|accept|confirm|pay|purchase|buy|sign|deploy|merge)(?=$|[^\p{L}])/u

// "SUBMIT" Türkçe kuralla "submıt", "SİL" İngilizce kuralla "si̇l" olur; ikisine de bakılır.
export const critical = (label: string) => WORDS.test(label.toLocaleLowerCase("tr")) || WORDS.test(label.toLocaleLowerCase("en"))
