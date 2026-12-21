// İndirilip doğrulanmış JDT LS ve JRE'den Windows'ta gereken dosyaları paket/java-destegi klasörüne kopyalar. Bir şey silmez.
const fs=require("fs"),path=require("path");const K=path.join(__dirname,"cikan"),H=path.join(__dirname,"../../paket/java-destegi");
const atla=/^(bin|config_(?!win$).*|features)$/;
fs.cpSync(path.join(K,"jdtls"),path.join(H,"jdtls"),{recursive:true,filter:(s)=>{const g=path.relative(path.join(K,"jdtls"),s).split(path.sep);return !atla.test(g[0])&&!/equinox\.launcher\.(cocoa|gtk)/.test(s)}});
fs.cpSync(path.join(K,"jre"),path.join(H,"jre"),{recursive:true});
fs.writeFileSync(path.join(H,"LISANSLAR.txt"),`Bu klasör kurum-ajan.exe'den bağımsız açık kaynak bileşenler içerir; değiştirilmeden dağıtılır.

Eclipse JDT Language Server 1.64.0
  Lisans: Eclipse Public License 2.0 (https://www.eclipse.org/legal/epl-2.0/)
  Kaynak: https://github.com/eclipse-jdtls/eclipse.jdt.ls
  İçindeki öteki bileşenlerin lisansları jdtls/plugins altındaki .jar dosyalarının içindedir.

Eclipse Temurin JRE 25.0.5
  Lisans: GNU GPL v2, Classpath Exception ile (jre/legal klasörü)
  Kaynak: https://github.com/adoptium/temurin25-binaries

`+mavenLisans());
let n=0,b=0;const say=(d)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())say(p);else{n++;b+=fs.statSync(p).size}}};say(H);console.log(n+" dosya, "+(b/1e6).toFixed(0)+" MB",fs.readdirSync(path.join(H,"jdtls")));
/** Pakete konan standart Maven eklentileri: Apache 2.0 olanlar kendi jar'larında, ASM (BSD-3) ve SLF4J (MIT) metinleri burada. */
function mavenLisans(){
 const {execFileSync}=require("child_process");const E=path.join(H,"maven-eklentileri");const jarlar=fs.readdirSync(E,{recursive:true}).map(String).filter(f=>f.endsWith(".jar")).map(f=>path.basename(f,".jar")).sort();
 const asm=fs.readFileSync(path.join(__dirname,"asm-lisans.txt"),"utf8").trim();const P=path.join(H,"jdtls/plugins");const slf=path.join(P,fs.readdirSync(P).find(f=>f.startsWith("slf4j.api_")));
 const mit=execFileSync("tar",["-xOf",slf,"META-INF/LICENSE.txt"],{encoding:"utf8"}).trim();if(!/Permission is hereby granted/.test(mit)||!/Redistribution/.test(asm))throw new Error("lisans metni okunamadı");
 return "Standart Maven eklentileri ve bağımlılıkları (maven-eklentileri klasörü, Maven Central'dan değiştirilmeden)\n  Lisans: Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0.txt); asm BSD-3-Clause, slf4j-api MIT\n"+jarlar.map(j=>"  - "+j).join("\n")+"\n\n---- asm (https://asm.ow2.io/license.html) ----\n"+asm+"\n\n---- slf4j-api ----\n"+mit+"\n";
}
