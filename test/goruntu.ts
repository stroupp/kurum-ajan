import { BrowserDriver } from "../kaynak/packages/core/src/kurum/browser-driver"; import fs from "node:fs"
const b=BrowserDriver.get();const t=await b.open("http://localhost:4610/");const js=(s:string)=>b.evaluate(t,`(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms)),$=s=>document.querySelector(s);${s}})()`)
await js(`sessionStorage.setItem("kurum-token",btoa("opencode:p"));setTimeout(()=>location.reload(),50)`);await Bun.sleep(4000)
await js(`for(const y of ["src","src/main","src/main/java","src/main/java/ornek"]){const x=[...document.querySelectorAll("#agac .oge")].find(o=>o.dataset.yol===y);if(x&&x.getAttribute("aria-expanded")!=="true")x.click();await w(400)}[...document.querySelectorAll("#agac .oge")].find(o=>o.dataset.yol==="src/main/java/ornek/Uygulama.java").click();await w(1500)`)
await js(`$("#sekmeler .ac")?.click()`);console.log(await js(`const once=getComputedStyle($("#is")).display;$("#ayarlar").click();await w(900);const a=getComputedStyle($("#is")).display;$("#ayarlar").click();await w(900);return [once,a,getComputedStyle($("#is")).display]`))
await js(`if($("#terminal").hidden){$("#terminalDugme").click();await w(2500)}const g=$("#girdi");g.value="topla metodunu düzelt";g.dispatchEvent(new Event("input"));$("#gonder").click();for(let i=0;i<60&&!$(".kart");i++)await w(200);await w(600)`)
fs.copyFileSync((await b.screenshot(t)).file,"../ide-onay.png")
await js(`[...document.querySelectorAll(".kart button")][0].click();await w(4500);$("[data-panel=git]").click();await w(900);[...document.querySelectorAll(".gitoge .ad")].find(x=>x.title==="Hesap.java").click();await w(1800)`)
fs.copyFileSync((await b.screenshot(t)).file,"../ide-fark.png");await b.close();process.exit(0)
