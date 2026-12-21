import { BrowserDriver } from "../kaynak/packages/core/src/kurum/browser-driver"
import { GuardProxy } from "../kaynak/packages/util/src/kurum/proxy"
import { execFileSync } from "node:child_process"
let hata=0;const ok=(n:string,c:unknown,x:unknown="")=>{console.log(c?"  ✓":"  ✗ HATA",n,c?"":x);if(!c)hata++}
const b=BrowserDriver.get();const ref=(s:string,ad:string)=>/\[(e\d+)\]/.exec(s.split("\n").find(l=>l.includes(`"${ad}"`)&&l.includes("["))??"")?.[1]??"YOK:"+ad
try{
 const t=await b.open("http://localhost:9101/");let s=await b.snapshot(t.id);
 ok("sayfa metin olarak okundu",s.includes("Müşteri İşlemleri"),s);ok("Shadow DOM içi görünüyor",s.includes("Gölge Düğmesi"),s);ok("iframe içi görünüyor",s.includes("Çerçeve Düğmesi"),s)
 const d=await b.describe(t,ref(s,"Gölge Düğmesi"));console.log("    ",d.selenide,JSON.stringify(d.shadowHosts));ok("Selenide seçicisi doğru",d.selenide===`$(shadowCss("[data-test-id='onay-dugme']", "[data-test-id='kabuk']", "#onay"))`,d)
 await b.type(t,ref(s,"Ad"),"Ayşe Ğüş");s=await b.snapshot(t.id);await b.select(t,ref(s,"Şube"),"İzmir");s=await b.snapshot(t.id);await b.click(t,ref(s,"Kaydet"));s=await b.snapshot(t.id);ok("yazma, seçme ve tıklama",s.includes("Merhaba Ayşe Ğüş / İzmir"),s)
 await b.click(t,ref(s,"Gölge Düğmesi"));s=await b.snapshot(t.id);ok("Shadow DOM içinde tıklama",s.includes("Gölgeye tıklandı"),s)
 await b.click(t,ref(s,"Sil"));s=await b.snapshot(t.id);ok("iletişim kutusu bildirildi",s.includes("Emin misiniz?"),s);await b.dialog(t,true);s=await b.snapshot(t.id);ok("iletişim kutusu onaylandı",s.includes("Silindi"),s)
 ok("sayfanın dış istekleri engellendi",t.network.some(x=>x.includes("ENGELLENDİ")&&x.includes("example.com"))&&t.network.some(x=>x.includes("api.openai.com"))&&!t.network.some(x=>/^200.*(example|openai)/.test(x)),t.network);ok("konsol okundu",t.console.some(x=>x.includes("kaydedildi")),t.console)
 for(const u of ["https://example.com/","file:///C:/Windows/win.ini","edge://settings"])ok("açılmadı: "+u,await b.open(u).then(()=>false,()=>true))
 ok("bekleme",await b.waitFor(t,"Silindi",3));ok("eski ref reddedilir",await b.click(t,"e999").then(()=>false,()=>true));const shot=await b.screenshot(t);ok("ekran görüntüsü",shot.data.length>5000)
 await b.close();const t2=await b.open("http://localhost:9101/");ok("kapandıktan sonra yeniden açılır",t2.url.includes("9101"))
 for(let i=0;i<2;i++){await b.close();ok("art arda kapat-aç "+(i+1),(await b.open("http://localhost:9101/")).url.includes("9101"))}
 // çökme: başka bir süreç aynı profille Edge açıp temizlemeden ölür.
 await b.close();const c=Bun.spawn([process.execPath,"run",import.meta.dirname+"/cokme-alt.ts"],{stdout:"pipe",env:process.env});
 await c.stdout.getReader().read();c.kill(9);await c.exited;ok("çökmeden sonra profil devralınır",(await b.open("http://localhost:9101/")).url.includes("9101"))
}catch(e){console.log("istisna",e);hata++}
await b.close().catch(()=>{})
const p=await GuardProxy.port();const curl=(u:string)=>{try{return execFileSync("curl",["-s","-m","8","-x",`http://127.0.0.1:${p}`,"-o","NUL","-w","%{http_code}/%{http_connect}",u],{encoding:"utf8"})}catch(e:any){return e.stdout}}
const sonuc=await Promise.all([1].map(async()=>{const {promisify}=await import("node:util");const {execFile}=await import("node:child_process");const r=promisify(execFile);const c=(u:string)=>r("curl",["-s","-m","8","-x",`http://127.0.0.1:${p}`,"-o","NUL","-w","%{http_code}/%{http_connect}",u]).then(x=>x.stdout,(e:any)=>e.stdout);return [await c("https://example.com/"),await c("http://example.com/"),await c("http://127.0.0.1:9101/")]}));
ok("vekil: https dış adres reddedildi",sonuc[0][0]==="000/403",sonuc);ok("vekil: http dış adres reddedildi",sonuc[0][1].startsWith("403"),sonuc);ok("vekil: iç adres geçti",sonuc[0][2].startsWith("200"),sonuc)
console.log(hata?`${hata} HATA`:"TARAYICI: HEPSİ GEÇTİ");process.exit(hata?1:0)
