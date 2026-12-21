const $ = (id) => document.getElementById(id)
const LABEL = { bagli: "Kurum Ajan'a bağlı.", bekliyor: "Kurum Ajan açık değil; açılınca kendiliğinden bağlanır.", kapali: "Henüz eşleştirilmedi." }
let tab
let sharing = false

const ask = (message) => chrome.runtime.sendMessage(message)
function show(answer) {
  sharing = answer.paylasilan.includes(tab?.id)
  $("durum").textContent = LABEL[answer.durum]
  $("esleme").hidden = answer.durum !== "kapali"
  $("unut").hidden = answer.durum === "kapali"
  $("paylas").hidden = answer.durum !== "bagli"
  $("paylas").textContent = sharing ? "Bu sekmenin paylaşımını durdur" : "Bu sekmeyi ajanla paylaş"
  $("hata").textContent = answer.hata ?? ""
}

$("esles").onclick = async () => show(await ask({ tur: "esles", kod: $("kod").value }))
$("unut").onclick = async () => show(await ask({ tur: "unut" }))
$("paylas").onclick = async () => show(await ask({ tur: sharing ? "birak" : "paylas", tabId: tab.id }))

chrome.tabs.query({ active: true, currentWindow: true }).then(async ([active]) => {
  tab = active
  show(await ask({ tur: "durum" }))
})
