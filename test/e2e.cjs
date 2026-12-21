const {spawn}=require("child_process"),fs=require("fs"),path=require("path");const T=__dirname;const exe=path.resolve(process.argv[2]??path.join(__dirname,"../paket/kurum-ajan.exe"));const PORT=4600;const B=`http://127.0.0.1:${PORT}`;
const veri=exe?path.join(path.dirname(exe),"veri"):path.join(T,"veri");fs.rmSync(veri,{recursive:true,force:true});
const proje=path.join(T,"proje");fs.mkdirSync(proje,{recursive:true});fs.writeFileSync(path.join(proje,"Hesap.java"),'public class Hesap {\n  static int topla(int a, int b) {\n    return a - b;\n  }\n}\n');
if(!fs.existsSync(path.join(proje,".git"))){const g=(...a)=>require("child_process").execFileSync("git",a,{cwd:proje,stdio:"ignore"});g("init","-q");g("config","core.autocrlf","false");g("add",".");g("-c","user.name=test","-c","user.email=test@example.invalid","commit","-qm","ilk")}
const llm=spawn("node",[path.join(T,"sahte-llm.cjs")]);
const env={...process.env,OPENCODE_PASSWORD:"p",KURUM_VERI:veri,OTEL_EXPORTER_OTLP_ENDPOINT:"http://otel.example.com:4318"};
if(exe){delete env.KURUM_VERI;env.PATH="C:\\Windows\\System32;C:\\Windows;C:\\Windows\\System32\\WindowsPowerShell\\v1.0;C:\\Program Files\\Git\\cmd"+(process.env.JAVA_HOME?";"+process.env.JAVA_HOME+"\\bin":"");delete env.Path}
const args=["serve","--port",String(PORT)];
const srv=exe?spawn(exe,args,{env,cwd:T}):spawn(path.join(T,"../tools/node_modules/bun/bin/bun.exe"),["run","src/index.ts",...args],{env,cwd:path.join(T,"../kaynak/packages/cli")});
fs.writeFileSync(path.join(T,"pid.txt"),String(srv.pid));let out="";srv.stdout.on("data",x=>out+=x);srv.stderr.on("data",x=>out+=x);
const H={authorization:"Basic "+Buffer.from("opencode:p").toString("base64"),"content-type":"application/json"};
const api=async(m,u,b,h=H)=>{const r=await fetch(B+u,{method:m,headers:h,body:b===undefined?undefined:JSON.stringify(b)});const t=await r.text();let v;try{v=t?JSON.parse(t):undefined}catch{v=t}return{s:r.status,v}};
const sl=ms=>new Promise(r=>setTimeout(r,ms));let hata=0;const ok=(n,c,x="")=>{console.log(c?"  ✓":"  ✗ HATA",n,c?"":typeof x==="string"?x:JSON.stringify(x)?.slice(0,900));if(!c)hata++};
const son=()=>{srv.kill();llm.kill();console.log(hata?`\n${hata} HATA`:"\nHEPSİ GEÇTİ");if(hata)console.log(out.slice(-2500));process.exit(hata?1:0)};
setTimeout(()=>{console.log("süre doldu");hata++;son()},85000);
(async()=>{
 for(let i=0;i<120;i++){try{if((await api("GET","/api/info")).s===200)break}catch{}await sl(250)}
 let r=await api("GET","/api/kurum/durum",undefined,{});ok("parolasız istek 401",r.s===401,r);
 r=await api("GET","/api/kurum/durum");ok("ilk durum: LLM yok, izin 'sor'",r.v.llm?.length===0&&r.v.mode==="sor",r);
 const L={id:"kurum-glm",name:"Banka içi GLM",baseURL:"http://127.0.0.1:9001/v1/chat/completions",model:"glm-5.3",modelName:"GLM 5.3",context:131072,output:16384,tools:true,images:false,reasoning:false,temperature:null,headers:{}};
 for(const u of ["https://api.openai.com/v1","https://api.z.ai/api/paas/v4","http://8.8.8.8/v1"]){r=await api("PUT","/api/kurum/llm",{...L,baseURL:u});ok("dış adres reddedildi: "+u,r.s===400,r)}
 r=await api("POST","/api/kurum/test",{...L,key:"yanlis"});ok("yanlış anahtar açık hata verir",!r.v.ok&&JSON.stringify(r.v).includes("Anahtar kabul edilmedi"),r);
 r=await api("POST","/api/kurum/test",{...L,key:"test-anahtar-123"});ok("bağlantı testi: tool calling geçti, bağlam 200000",r.v.ok&&r.v.context===200000,r);
 r=await api("PUT","/api/kurum/llm",{...L,key:"test-anahtar-123"});ok("LLM kaydedildi",r.s===200,r);
 const cfg=fs.readFileSync(path.join(veri,"ayar/opencode.json"),"utf8");ok("anahtar yapılandırmada yok",!cfg.includes("test-anahtar"));ok("anahtar dosyada şifreli",!fs.readFileSync(path.join(veri,"ayar/anahtarlar.json"),"utf8").includes(Buffer.from("test-anahtar-123").toString("base64")));
 r=await api("POST","/api/kurum/test",L);ok("kayıtlı anahtarla test geçti",r.v.ok,r);
 r=await api("POST","/api/kurum/test",{...L,baseURL:"http://localhost:9001/v1"});ok("kayıtlı anahtar başka kaynağa gönderilmez",!r.v.ok,r);
 const loc="location[directory]="+encodeURIComponent(proje);let mods;
 for(let i=0;i<40;i++){mods=(await api("GET","/api/model?"+loc)).v?.data??[];if(mods.length)break;await sl(250)}
 ok("model listesinde yalnızca GLM var",mods.length===1&&mods[0].id==="glm-5.3",mods.map(m=>m.providerID+"/"+m.id));
 r=await api("GET","/api/agent?"+loc);console.log("    ajanlar:",r.v.data?.filter(a=>!a.hidden).map(a=>a.id+"("+a.mode+")").join(" "));
 r=await api("GET","/api/integration?"+loc);console.log("    bağlantı seçenekleri:",r.v.data?.map(a=>a.id).join(" "));
 const kos=async(text,cevap)=>{const s=(await api("POST","/api/session",{agent:"build",model:{providerID:"kurum-glm",id:"glm-5.3"},location:{directory:proje}})).v.data.id;const p=await api("POST",`/api/session/${s}/prompt`,{text});if(p.s!==200)console.log(p);const izin=[];
  for(let i=0;i<160;i++){await sl(150);for(const q of (await api("GET",`/api/session/${s}/permission`)).v.data??[]){izin.push(q.action+":"+q.resources.join("|"));await api("POST",`/api/session/${s}/permission/${q.id}/reply`,{decision:cevap})}
   for(const f of (await api("GET",`/api/session/${s}/form`)).v.data??[]){izin.push("form");const a={};for(const x of f.fields)if(x.options)a[x.key]=x.type==="multiselect"?[x.options[0].value]:x.options[0].value;const z=await api("POST",`/api/session/${s}/form/${f.id}/reply`,{answer:a});if(z.s>=300)console.log("form",z,JSON.stringify(f))}
   if(i>4&&!(await api("GET","/api/session/active")).v.data[s])break}
  return{s,izin,m:(await api("GET",`/api/session/${s}/message?limit=50&order=asc`)).v.data}};
 let k=await kos("topla metodunu düzelt","once");const tools=k.m.flatMap(m=>m.content??[]).filter(p=>p.type==="tool");
 console.log("    izinler:",k.izin.join(" , "));console.log("    araçlar:",tools.map(t=>t.name+"="+t.state.status+(t.state.error?":"+t.state.error.message:"")).join(" , "));
 ok("ajan dosyayı düzeltti",fs.readFileSync(path.join(proje,"Hesap.java"),"utf8").includes("a + b"),k.m);ok("düzenleme için onay istendi",k.izin.some(x=>x.startsWith("edit")));ok("güvenli komut (java -version) onaysız",!k.izin.some(x=>x.startsWith("shell")),k.izin);ok("son yanıt geldi",JSON.stringify(k.m).includes("düzelttim"));
 r=await api("GET",`/api/session/${k.s}/diff`);ok("değişiklik görünümü dolu",r.v.data?.length===1,r);
 k=await kos("yasak komutu dene","once");const c=k.m.flatMap(m=>m.content??[]).find(p=>p.type==="tool");ok("curl engellendi",c?.state.status==="error"&&k.izin.length===0,[c,k.izin]);
 k=await kos("bana soru sor","once");ok("soru kartı yanıtlandı",k.izin.includes("form"),k.m);
 const J=fs.readFileSync(path.join(T,"istekler.jsonl"),"utf8").trim().split("\n").map(JSON.parse).filter(x=>x.body?.tools?.length&&!x.body.tools.some(t=>t.function.name==="dosya_oku"));const q=J[0];
 console.log("    modele sunulan araçlar:",q?.body.tools.map(t=>t.function.name).join(" "));console.log("    istek alanları:",Object.keys(q?.body??{}).join(" "),"| max_tokens",q?.body.max_tokens);console.log("    başlıklar:",Object.keys(q?.headers??{}).join(" "));fs.writeFileSync(path.join(T,"sistem.txt"),JSON.stringify(q?.body.messages,null,1));
 r=await api("GET","/api/kurum/durum");console.log("    engellenenler:",JSON.stringify(r.v.blocked.map(b=>b.host+" ("+b.reason+")")));
 await sl(exe?12000:0);son()})().catch(e=>{console.log("istisna",e);hata++;son()});
