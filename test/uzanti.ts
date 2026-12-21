import { EdgeBridge } from "../kaynak/packages/core/src/kurum/edge-bridge"
import { BrowserDriver } from "../kaynak/packages/core/src/kurum/browser-driver"
import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path"
let hata=0;const ok=(n:string,c:unknown,x:unknown="")=>{console.log(c?"  ✓":"  ✗ HATA",n,c?"":x);if(!c)hata++};const T=import.meta.dirname
const son=setTimeout(()=>{console.log("süre doldu");edge.kill();process.exit(1)},50000)
const profil=path.join(T,"veri-t3/edge-profil");fs.mkdirSync(profil,{recursive:true})
const edge=spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",["--headless=new","--remote-debugging-pipe","--enable-unsafe-extension-debugging",`--user-data-dir=${profil}`,"--no-first-run","about:blank"],{stdio:["ignore","ignore","ignore","pipe","pipe"]})
let no=1;const bek=new Map<number,any>();let tam="";(edge.stdio[4] as any).on("data",(c:Buffer)=>{tam+=c;const p=tam.split("\0");tam=p.pop()!;for(const x of p){const m=JSON.parse(x);bek.get(m.id)?.(m)}})
const cdp=(method:string,params:any={},sessionId?:string)=>new Promise<any>((r,j)=>{const id=no++;bek.set(id,(m:any)=>m.error?j(new Error(method+": "+m.error.message)):r(m.result));(edge.stdio[3] as any).write(JSON.stringify({id,method,params,sessionId})+"\0")})
try{
 const kod=await EdgeBridge.code();
 // Yabancı kaynak ve yanlış anahtar reddedilmeli.
 const port=kod.split(".")[0];ok("yabancı kaynak reddedildi",(await fetch(`http://127.0.0.1:${port}/kopru`,{headers:{origin:"https://kotu.example"}})).status===403)
 const {id}=await cdp("Extensions.loadUnpacked",{path:path.resolve(T,"../kaynak/packages/kurum-uzanti")});ok("uzantı kimliği sabit",id===EdgeBridge.EXTENSION_ID,id)
 const {targetId}=await cdp("Target.createTarget",{url:`chrome-extension://${id}/pencere.html`});const {sessionId}=await cdp("Target.attachToTarget",{targetId,flatten:true});await Bun.sleep(1200)
 const js=async(e:string)=>{const r=await cdp("Runtime.evaluate",{expression:e,awaitPromise:true,returnByValue:true},sessionId);if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description);return r.result.value}
 let r=await js(`chrome.runtime.sendMessage({tur:"esles",kod:"${port}.${"x".repeat(43)}"})`);ok("yanlış anahtar reddedildi",r.hata&&!EdgeBridge.connected(),r)
 await js(`document.getElementById("kod").value=${JSON.stringify(kod)};document.getElementById("esles").click()`);await Bun.sleep(1500);ok("pencereden eşleştirildi",EdgeBridge.connected()&&(await js(`document.getElementById("durum").textContent`)).includes("bağlı"),await js("document.body.innerText"))
 const b=BrowserDriver.get();const t=await b.open("http://localhost:9101/");let s=await b.snapshot(t.id);ok("kendi Edge'inde sekme açtı ve okudu",s.includes("Gölge Düğmesi")&&s.includes("Çerçeve Düğmesi"),s)
 const ref=(ad:string)=>/\[(e\d+)\]/.exec(s.split("\n").find(l=>l.includes(`"${ad}"`)&&l.includes("["))??"")?.[1]??"YOK"
 await b.type(t,ref("Ad"),"Ali");s=await b.snapshot(t.id);await b.click(t,ref("Kaydet"));s=await b.snapshot(t.id);ok("yazma ve tıklama",s.includes("Merhaba Ali / Ankara"),s);ok("betik çalıştırma kapalı",await b.evaluate(t,"1").then(()=>false,()=>true));ok("dış adres açılmadı",await b.open("https://example.com").then(()=>false,()=>true))
 const {targetId:kul}=await cdp("Target.createTarget",{url:"http://localhost:9101/ic"});await Bun.sleep(800);ok("paylaşılmayan sekme görünmüyor",!b.list().some(x=>x.url.endsWith("/ic")),b.list())
 r=await js(`(async()=>{const t=(await chrome.tabs.query({})).find(t=>t.url.endsWith("/ic"));return chrome.runtime.sendMessage({tur:"paylas",tabId:t.id})})()`);await Bun.sleep(800);const p=b.list().find(x=>x.url.endsWith("/ic"));ok("paylaşılan sekme göründü",p,[r,b.list()])
 await b.close(p!.id);await Bun.sleep(500);const {targetInfos}=await cdp("Target.getTargets");ok("kullanıcının sekmesi kapatılmadı, bırakıldı",targetInfos.some((x:any)=>x.targetId===kul)&&!b.list().some(x=>x.id===p!.id))
 await b.close();await Bun.sleep(500);ok("ajanın açtığı sekme kapandı",!(await cdp("Target.getTargets")).targetInfos.some((x:any)=>x.type==="page"&&x.url==="http://localhost:9101/"))
}catch(e){console.log("istisna",e);hata++}
clearTimeout(son);edge.kill();console.log(hata?`${hata} HATA`:"UZANTI: HEPSİ GEÇTİ");process.exit(hata?1:0)
