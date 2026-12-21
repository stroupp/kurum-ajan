// Tohum deposunu üretir: yalnızca geliştirme bilgisayarında, internetle. Kilit burada bilerek kullanılmaz.
import path from "node:path"; const T=import.meta.dirname
process.env.KURUM_MAVEN_AYAR=path.join(T,"tohum-ayar.xml")
(await import("node:fs")).writeFileSync(process.env.KURUM_MAVEN_AYAR,`<settings><localRepository>${T.replaceAll("\\","/")}/tohum-depo</localRepository></settings>`)
const { Java } = await import("../kaynak/packages/core/src/kurum/java")
for(const t of ["bos-jar","bos-war"]){const s:any=Java.get(path.join(T,t));const h=s.handle.bind(s);const r=s.request.bind(s),n=s.notify.bind(s);const ac=(p:any)=>{const j=p?.initializationOptions?.settings??p?.settings;if(j?.java){j.java.import.maven.offline.enabled=false;delete j.java.configuration.maven.globalSettings}return p};s.request=(m:string,p:any,x:any)=>r(m,ac(p),x);s.notify=(m:string,p:any)=>n(m,ac(p))
s.handle=(m:any)=>{if(m.method==="workspace/configuration"){m.params.items=[]}if(m.method==="textDocument/publishDiagnostics"&&m.params.diagnostics.length)console.log(t,path.basename(m.params.uri),m.params.diagnostics.map((d:any)=>d.message.slice(0,300)));h(m)}
await s.start();const z=Date.now();while(s.phase!=="hazir"&&Date.now()-z<40000)await Bun.sleep(200);await Bun.sleep(1500);console.log(t,s.phase,await s.check(path.join(T,t,"src/main/java/A.java")));await s.stop()}
process.exit(0)
