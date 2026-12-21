// OpenAI uyumlu sahte LLM: gelen istekleri kaydeder, senaryoya göre araç çağırır.
const http=require("http"),fs=require("fs"),path=require("path");const KEY="test-anahtar-123";const log=path.join(__dirname,"istekler.jsonl");fs.writeFileSync(log,"");
http.createServer((q,r)=>{let b="";q.on("data",c=>b+=c).on("end",()=>{
 const rec={url:q.url,auth:q.headers.authorization??null,headers:q.headers,body:b?JSON.parse(b):null};fs.appendFileSync(log,JSON.stringify(rec)+"\n");
 if(q.headers.authorization!=="Bearer "+KEY){r.writeHead(401,{"content-type":"application/json"});return r.end('{"error":{"message":"invalid key"}}')}
 if(q.url.endsWith("/models")){r.setHeader("content-type","application/json");return r.end(JSON.stringify({object:"list",data:[{id:"glm-5.3",max_model_len:200000}]}))}
 const M=rec.body.messages,tools=(rec.body.tools??[]).map(t=>t.function.name),last=M.at(-1),nTool=M.slice(M.findLastIndex(m=>m.role==="user")).filter(m=>m.role==="tool").length;
 const user=JSON.stringify(M.filter(m=>m.role==="user").at(-1)?.content??"");
 const call=(n,a)=>({call:[n,JSON.stringify(a)]});let out;
 if(tools.includes("dosya_oku"))out=last.role==="tool"?{text:String(last.content)}:call("dosya_oku",{yol:"ornek.txt"});
 else if(!tools.length)out={text:"Hesap hatası düzeltmesi"};
 else if(/planla/.test(user))out=[call("todowrite",{todos:[{content:"Hesap.java dosyasını oku",status:"completed",priority:"high"},{content:"topla metodunu düzelt",status:"in_progress",priority:"high"},{content:"Testi çalıştır",status:"pending",priority:"medium"}]}),call("browser",{action:"open",url:"http://localhost:9101/"}),call("browser",{action:"screenshot"}),call("edit",{path:"Hesap.java",oldString:"a - b",newString:"a + b"}),{text:"Düzelttim."}][nTool]??{text:"bitti"};
 else if(/yasak/.test(user))out=[call("shell",{command:"curl https://example.com",description:"d"}),{text:"Komut engellendi."}][nTool]??{text:"bitti"};
 else if(/soru/.test(user))out=[call("question",{questions:[{question:"Hangi sürüm?",header:"Sürüm",options:[{label:"Java 17",description:"LTS"},{label:"Java 21",description:"LTS"}]}]}),{text:"Tamam."}][nTool]??{text:"bitti"};
 else out=[call("read",{path:"Hesap.java"}),call("edit",{path:"Hesap.java",oldString:"a - b",newString:"a + b"}),call("shell",{command:"java -version",description:"Java sürümü"}),{text:"## Sonuç\n\n`topla` metodu **çıkarma** yapıyordu, düzelttim.\n\n- Dosya: `Hesap.java`\n- Değişen satır: 3\n\n```java\nreturn a + b;\n```"}][nTool]??{text:"bitti"};
 r.setHeader("content-type","text/event-stream");const S=(delta,f=null)=>r.write("data: "+JSON.stringify({id:"c1",object:"chat.completion.chunk",model:"glm-5.3",choices:[{index:0,delta,finish_reason:f}]})+"\n\n");
 (async()=>{S({role:"assistant",content:""});const w=()=>new Promise(k=>setTimeout(k,25));
 if(out.call){S({tool_calls:[{index:0,id:"call_"+Date.now(),type:"function",function:{name:out.call[0],arguments:""}}]});for(const p of out.call[1].match(/.{1,18}/gs)){await w();S({tool_calls:[{index:0,function:{arguments:p}}]})}S({}, "tool_calls")}
 else{for(const p of out.text.match(/.{1,9}/gs)){await w();S({content:p})}S({}, "stop")}
 r.write('data: {"id":"c1","object":"chat.completion.chunk","choices":[],"usage":{"prompt_tokens":100,"completion_tokens":20,"total_tokens":120}}\n\ndata: [DONE]\n\n');r.end()})()
})}).listen(9001,"127.0.0.1",()=>console.log("sahte llm 9001"));
