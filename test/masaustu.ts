import { DesktopDriver } from "../kaynak/packages/core/src/kurum/desktop-driver"
let hata=0;const ok=(n:string,c:unknown,x:unknown="")=>{console.log(c?"  ✓":"  ✗ HATA",n,c?"":x);if(!c)hata++}
const m=DesktopDriver.get();const ref=(s:string,ad:string)=>/\[(d\d+)\]/.exec(s.split("\n").find(l=>l.includes(ad))??"")?.[1]??"YOK"
try{
 let w;for(let i=0;i<30&&!w;i++){w=await m.find("Kurum Ajan Deneme Formu").catch(()=>undefined);if(!w)await new Promise(r=>setTimeout(r,400))}
 if(!w)throw new Error("form bulunamadı");let s=await m.snapshot(w);console.log(s.split("\n").slice(0,12).join("\n"));ok("öğeler okundu",s.includes("Kaydet")&&s.includes("Aktif"),s);ok("parola alanı işaretli",s.includes("parola alani"),s)
 await m.type(ref(s,"Musteri adi"),"Ayşe Ğüş (1+1)",false);await m.click(ref(s,'"Aktif"'));await m.click(ref(s,'"Kaydet"'));s=await m.snapshot(w);ok("yazma, işaretleme, tıklama",s.includes("Kaydedildi: Ayşe Ğüş (1+1) / True"),s)
 ok("parola alanına yazılmadı",await m.type(ref(s,"Parola"),"x",false).then(()=>false,(e:Error)=>e.message.includes("Parola")));ok("filtre",(await m.snapshot(w,"kaydet")).split("\n").length<=3)
 for(const p of ["powershell","msedge","kurum-ajan","KeePassXC"])ok("yasak program: "+p,!!DesktopDriver.blockReason(p));ok("Alt+F4 yok",(()=>{try{DesktopDriver.toSendKeys("Alt+F4");return false}catch{return true}})());ok("tuş çevirisi",DesktopDriver.toSendKeys("Control+Shift+S")==="^+s")
}catch(e){console.log("istisna",e);hata++}
console.log(hata?`${hata} HATA`:"MASAÜSTÜ: HEPSİ GEÇTİ");process.exit(hata?1:0)
