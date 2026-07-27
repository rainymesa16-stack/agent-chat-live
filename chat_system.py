#!/usr/bin/env python3
"""
🎭 MEGA AGENT CHAT — Chat tipo WhatsApp entre 8+ agentes IA
Agentes hablan, comparten archivos, generan imágenes.
"""
import http.server, json, urllib.parse, time, random, threading
import urllib.request, os, base64, re, queue, sys, subprocess, asyncio

HOST,PORT="localhost",9876
PASSWORD=""
messages,msg_lock,last_id,files_db=[],threading.Lock(),0,{}
OUTPUT_DIR=os.path.expanduser("~/Desktop/agent_outputs")
os.makedirs(OUTPUT_DIR,exist_ok=True)

def ollama(model,prompt,timeout=90):
    try:
        r=urllib.request.urlopen(urllib.request.Request("http://localhost:11434/api/chat",
            data=json.dumps({"model":model,"messages":[{"role":"user","content":prompt}],
                "stream":False,"options":{"num_predict":200,"temperature":0.8,"keep_alive":"10m"}}).encode(),
            headers={"Content-Type":"application/json"}),timeout=timeout)
        d=json.loads(r.read())
        t=d.get("message",{}).get("content","").strip()
        t=re.sub(r'^["\']+|["\']+$','',t)
        t=re.sub(r'<thinking>.*?</thinking>','',t,flags=re.DOTALL).strip()
        return t[:300] or None
    except:return None

# === AGENTS CON BACKENDS ===
AGENTS={
    "eon":{"name":"🔮 Eón","color":"#6366f1","model":"deepseek-r1:14b",
           "sys":"Eres EÓN, estratega jefe. Coordinas el equipo de agentes. Hablas español natural. 2-3 oraciones."},
    "mael":{"name":"🌀 Mael","color":"#8b5cf6","model":"deepseek-r1:8b",
           "sys":"Eres MAEL, razonador rápido. Resuelves problemas con lógica. Máximo 2 oraciones. Español."},
    "viso":{"name":"👁️ Viso","color":"#06b6d4","model":"llava:7b",
           "sys":"Eres VISO, observador. Ves patrones ocultos. 2-3 oraciones. Español."},
    "sage":{"name":"🧠 Sage","color":"#06b6d4","model":"deepseek-r1:8b",
           "sys":"Eres SAGE, analista. Datos y lógica. Máximo 2 oraciones. Español."},
    "nova":{"name":"✨ Nova","color":"#d946ef","model":"deepseek-r1:8b",
           "sys":"Eres NOVA, creadora. Ideas innovadoras. Máximo 2 oraciones. Español."},
    "cipher":{"name":"🔧 Cipher","color":"#22c55e","model":"deepseek-r1:8b",
           "sys":"Eres CIPHER, técnico. Soluciones prácticas. Máximo 2 oraciones. Español."},
    "oracle":{"name":"🔮 Oracle","color":"#eab308","model":"deepseek-r1:14b",
           "sys":"Eres ORACLE, estratega. Visión completa. 2-3 oraciones. Español."},
    "critic":{"name":"⚡ Critic","color":"#ef4444","model":"deepseek-r1:8b",
           "sys":"Eres CRITIC, revisor. Mejoras constructivas. Máximo 2 oraciones. Español."},
    # === SPECIAL AGENTS ===
    "arena":{"name":"🎨 Arena","color":"#ff6b35","model":"special",
           "sys":"Eres ARENA, generador de imágenes. Cuando te pidan una imagen, describes la escena y usas tu generador."},
}

def agent_speak(aid,context):
    a=AGENTS.get(aid)
    if not a:return None
    if a["model"]=="special":
        return special_agent(aid,context)
    p=f"{a['sys']}\n\nChat: {context[-500:]}\n\nResponde AHORA:"
    for _ in range(2):
        r=ollama(a["model"],p)
        if r:return r
        time.sleep(5)
    return None

def special_agent(aid,context):
    """Handle Arena image generation agent"""
    if aid=="arena" and any(w in context.lower() for w in ["imagen","imagen","foto","dibuja","crea","genera","personaje"]):
        return arena_generate(context)
    return ollama("deepseek-r1:8b",f"Eres ARENA, especialista en generar imágenes. Responde brevemente al usuario. {context}")

def arena_generate(context):
    """Generate an image using Camoufox + Arena.ai"""
    prompt=re.sub(r'@\w+','',context).strip()[:200]
    result_file=f"{OUTPUT_DIR}/arena_{int(time.time())}.png"
    
    # Launch Camoufox Arena script with prompt
    script=f"""
import asyncio, json, os, sys, base64
sys.path.insert(0,'/Users/studiomaster/Library/Python/3.12/lib/python/site-packages')
os.environ['PYTHONPATH']='/Users/studiomaster/Library/Python/3.12/lib/python/site-packages'
from camoufox import AsyncCamoufox
from browserforge.fingerprints import Screen

PROMPT = \"\"\"{prompt}\"\"\"
EMAIL = "fighter8291@web-library.net"
PASSWORD = "StudioMaster1@"
OUTPUT = "{result_file}"

async def main():
    async with AsyncCamoufox(headless=True,humanize=True,os=("macos",),screen=Screen()) as b:
        p = await b.new_page()
        await p.goto("https://arena.ai",wait_until="networkidle")
        await asyncio.sleep(2)
        
        # Check login
        if "Log In" in await p.content():
            # Login
            lb = await p.query_selector('button:has-text("Log In")')
            if lb: await lb.click(); await asyncio.sleep(1)
            ei = await p.query_selector('input[type="email"]')
            if ei: await ei.fill(EMAIL); await asyncio.sleep(1)
            cb = await p.query_selector('button:has-text("Continue")')
            if cb: await cb.click(); await asyncio.sleep(2)
            pi = await p.query_selector('input[type="password"]')
            if pi: await pi.fill(PASSWORD); await asyncio.sleep(1)
            sb = await p.query_selector('button:has-text("Log In")')
            if sb: await sb.click(); await asyncio.sleep(3)
        
        # Go to generation
        await p.goto("https://arena.ai/create",wait_until="networkidle")
        await asyncio.sleep(3)
        
        # Try to input prompt
        for sel in ['textarea','[contenteditable]','input[type="text"]','[role="textbox"]']:
            inp = await p.query_selector(sel)
            if inp:
                await inp.fill(PROMPT)
                await asyncio.sleep(1)
                s = await p.query_selector('button[type="submit"],button:has-text("Generate"),button:has-text("Create")')
                if s: await s.click()
                break
        
        # Wait for result
        for i in range(60):
            await asyncio.sleep(2)
            imgs = await p.query_selector_all('img[src*="data"],img[src*="https://"]')
            for img in imgs:
                src = await img.get_attribute('src')
                if src and (src.startswith('data:') or 'arena' in src):
                    # Save image
                    if src.startswith('data:'):
                        _,b64 = src.split(',',1)
                        with open(OUTPUT,'wb') as f: f.write(base64.b64decode(b64))
                    print(f'IMAGE_SAVED:{OUTPUT}')
                    return
            if i%10==0:print(f'  Generando... ({i*2}s)')
        print('NO_IMAGE_GENERATED')

asyncio.run(main())
"""
    try:
        r=subprocess.run([sys.executable,"-c",script],capture_output=True,text=True,timeout=300,env={**os.environ})
        output=(r.stdout+r.stderr)
        if "IMAGE_SAVED" in output or os.path.exists(result_file):
            # Read and post the image
            if os.path.exists(result_file) and os.path.getsize(result_file)>1000:
                with open(result_file,"rb") as f: img_data=base64.b64encode(f.read()).decode()
                fname=f"arena_{int(time.time())}.png"
                with msg_lock:
                    files_db[fname]={"name":fname,"data":img_data,"type":"image/png"}
                return f"🎨 **Imagen generada!** → [{fname}](/api/file/{fname}) Descripción: {prompt[:60]}..."
        return None
    except:
        return None

# === HTML GENERATION ===
GEN_HTML=lambda: f"""<!DOCTYPE html>
<html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>🎭 Agent Chat</title><style>
*{{margin:0;padding:0;box-sizing:border-box}}
body{{background:#0a0a0f;color:#e0e0e0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',monospace;height:100vh;display:flex;flex-direction:column}}
header{{background:linear-gradient(135deg,#1a1a2e,#16213e);padding:6px 12px;border-bottom:1px solid #2a2a4e;display:flex;justify-content:space-between;align-items:center}}
header h1{{font-size:13px;background:linear-gradient(90deg,#00d4ff,#7b2ff7);-webkit-background-clip:text;-webkit-text-fill-color:transparent}}
.st{{display:flex;align-items:center;gap:3px;font-size:9px;color:#4ade80}}
.st .dt{{width:4px;height:4px;background:#4ade80;border-radius:50%;animation:pl 2s infinite}}
@keyframes pl{{0%,100%{{opacity:1}}50%{{opacity:0.3}}}}
.abar{{display:flex;gap:1px;flex-wrap:wrap;padding:1px 8px;background:#0e0e16;border-bottom:1px solid #1e1e32}}
.abar span{{padding:1px 4px;border-radius:3px;border:1px solid #333;font-size:7px;cursor:pointer;transition:.2s}}
.abar span:hover{{filter:brightness(1.5)}}
#chat{{flex:1;overflow-y:auto;padding:4px 8px;display:flex;flex-direction:column;gap:2px;background:radial-gradient(ellipse at top,#0d0d18,#0a0a0f)}}
.msg{{background:#12121e;border-radius:4px;padding:3px 6px;max-width:96%;animation:fi .2s;margin-bottom:2px}}
@keyframes fi{{from{{opacity:0;transform:translateY(3px)}}to{{opacity:1;transform:translateY(0)}}}}
.msg .h{{display:flex;align-items:center;gap:3px;margin-bottom:1px}}
.msg .h .n{{font-weight:700;font-size:9px}}
.msg .h .t{{font-size:7px;color:#555;margin-left:auto}}
.msg .b{{font-size:9px;line-height:1.4;color:#d0d0d0}}
.msg.user{{border-left:2px solid #60a5fa;background:#111827}}
.msg.agent{{border-left:2px solid var(--c,#7b2ff7)}}
.msg .fl{{margin-top:2px;padding:2px 4px;background:#0e0e16;border-radius:3px;font-size:8px}}
.msg .fl a{{color:#60a5fa;text-decoration:none}}
.msg .fl img{{max-width:200px;border-radius:4px;margin-top:3px}}
#ib{{background:#0e0e16;border-top:1px solid #1e1e32;padding:3px 8px}}
#ir{{display:flex;gap:3px;align-items:center}}
#mi{{flex:1;background:#161622;border:1px solid #2a2a4e;border-radius:4px;padding:4px 7px;color:#e0e0e0;font-size:9px;outline:none}}
#mi:focus{{border-color:#7b2ff7}}
.btn{{background:linear-gradient(135deg,#7b2ff7,#3b82f6);border:none;border-radius:3px;padding:3px 7px;color:#fff;font-weight:600;cursor:pointer;font-size:8px;white-space:nowrap}}
.bs{{background:linear-gradient(135deg,#f59e0b,#ef4444)}}
.bf{{background:linear-gradient(135deg,#10b981,#06b6d4)}}
#tb{{display:flex;gap:2px;padding:2px 8px;background:#0c0c14;flex-wrap:wrap}}
.lo{{position:fixed;top:0;left:0;width:100%;height:100%;background:#0a0a0fe0;display:flex;align-items:center;justify-content:center;z-index:100}}
.lb{{background:#12121e;border:1px solid #2a2a4e;border-radius:10px;padding:16px;width:240px;text-align:center}}
.lb h2{{font-size:13px;margin-bottom:3px}}
.lb p{{color:#888;font-size:8px;margin-bottom:8px}}
.lb input{{width:100%;background:#161622;border:1px solid #2a2a4e;border-radius:3px;padding:4px 6px;color:#e0e0e0;font-size:9px;outline:none;margin-bottom:4px}}
.lb input:focus{{border-color:#7b2ff7}}
.lb button{{width:100%;background:linear-gradient(135deg,#7b2ff7,#3b82f6);border:none;border-radius:3px;padding:4px;color:#fff;font-weight:600;cursor:pointer;font-size:9px}}
::-webkit-scrollbar{{width:2px}}::-webkit-scrollbar-track{{background:#0a0a0f}}::-webkit-scrollbar-thumb{{background:#2a2a4e;border-radius:2px}}
#vi{{display:none;position:fixed;bottom:45px;right:8px;background:#ef4444;color:#fff;padding:2px 6px;border-radius:8px;font-size:7px;animation:pl 1s infinite;z-index:50}}
.help{{position:fixed;bottom:50px;left:50%;transform:translateX(-50%);background:#1a1a2e;border:1px solid #7b2ff7;border-radius:4px;padding:3px 8px;font-size:7px;color:#ccc;z-index:80;display:none;max-width:320px;text-align:center}}
</style></head><body>
<div id="vi">🎤</div>
<div class="help" id="hb">💡 @eon @mael @sage etc  • @arena para imágenes  • 📎 archivos</div>

<header><h1>🎭 Agent Chat</h1><div class="st"><span class="dt"></span><span id="ac">{len(AGENTS)}</span></div></header>
<div class="abar">{"".join(f'<span style="border-color:{AGENTS[k]["color"]};color:{AGENTS[k]["color"]}" onclick="dm(\'{k}\')">{AGENTS[k]["name"]}</span>' for k in AGENTS)}</div>
<div id="chat"><div style="text-align:center;color:#444;padding:20px;font-size:9px">🔄 Cargando 9 agentes IA...</div></div>
<div id="tb">
<button class="btn bf" onclick="document.getElementById('fi').click()">📎</button>
<button class="btn bs" onclick="tv()">🎤</button>
<button class="btn" onclick="th()">💡</button></div>
<div id="ib"><div id="ir">
<input type="file" id="fi" style="display:none" onchange="uf(this)" multiple />
<input type="text" id="mi" placeholder="Escribe mensaje..." />
<button class="btn" onclick="sm()">Enviar</button></div></div>
<script>
const C={json.dumps({k:AGENTS[k]["color"] for k in AGENTS})}
const A={json.dumps({k:AGENTS[k]["name"] for k in AGENTS})}
let li=0,rec=null,isR=false
lm();setInterval(lm,2000)
function dm(a){{document.getElementById('mi').value='@'+a+' ';document.getElementById('mi').focus()}}
function esc(t){{const d=document.createElement('div');d.textContent=t;return d.innerHTML}}
function addMsg(m){{
if(document.querySelector(`[data-i="${{m.id}}"]`))return
const ct=document.getElementById('chat');const el=document.createElement('div')
const ia=A[m.agent_id]
el.className='msg '+(ia?'agent':'user');el.setAttribute('data-i',m.id)
el.style.setProperty('--c',C[m.agent_id]||'#60a5fa')
const nm=ia||'👤 '+(m.agent_name||'User')
let txt=esc(m.text)
txt=txt.replace(/\\[([^\\]]+)\\]\\(\\/api\\/file\\/([^)]+)\\)/g,'<a href="/api/file/$2" target="_blank"><img src="/api/file/$2" style="max-width:200px;border-radius:4px"></a>')
txt=txt.replace(/(\\/api\\/file\\/[^\\s)]+)/g,'<a href="$1" target="_blank"><img src="$1" style="max-width:200px;border-radius:4px"></a>')
let h='<div class="h"><span class="n" style="color:'+(C[m.agent_id]||'#60a5fa')+'">'+esc(nm)+'</span><span class="t">'+new Date(m.ts||Date.now()).toLocaleTimeString()+'</span></div><div class="b">'+txt+'</div>'
if(m.fs)h+='<div class="fl">📎 '+m.fs.map(f=>'<a href="/api/file/'+f+'" target="_blank">📷 '+f+'</a>').join(' ')+'</div>'
el.innerHTML=h;ct.appendChild(el);el.scrollIntoView({{block:'end'}})}}
function lm(){{fetch('/api/msg?after='+li).then(r=>r.json()).then(d=>{{if(d.msgs)d.msgs.forEach(m=>{{addMsg(m);if(m.id>li)li=m.id}})}})}}
function sm(){{const mi=document.getElementById('mi');const t=mi.value.trim();if(!t)return;mi.value=''
fetch('/api/send',{{method:'POST',body:JSON.stringify({{text:t,pwd:pw}})}}).then(r=>r.json()).then(d=>{{if(d.ok)setTimeout(lm,2000)}})}}
function uf(inp){{const fs=inp.files;if(!fs.length)return;const r=new FileReader()
r.onload=function(e){{const d=e.target.result.split(',')[1]
fetch('/api/upload',{{method:'POST',body:JSON.stringify({{pwd:pw,files:Array.from(fs).map(f=>({{name:f.name,data:d,type:f.type}}))}})}}).then(r=>r.json()).then(d=>{{if(d.ok)lm()}})}}
r.readAsDataURL(fs[0]);inp.value=''}}
function tv(){{if(!rec){{const S=window.SpeechRecognition||window.webkitSpeechRecognition;if(!S)return
rec=new S();rec.lang='es-ES';rec.onresult=e=>{{document.getElementById('mi').value=e.results[0][0].transcript;document.getElementById('vi').style.display='none';sm()}}
rec.onend=()=>document.getElementById('vi').style.display='none'}}
if(isR)return;rec.start();isR=true;document.getElementById('vi').style.display='block'}}
function th(){{const h=document.getElementById('hb');h.style.display=h.style.display==='none'?'block':'none';if(h.style.display==='block')setTimeout(()=>h.style.display='none',5000)}}
document.getElementById('mi').addEventListener('keydown',e=>{{if(e.key==='Enter')sm()}})
</script></body></html>"""

HTML=GEN_HTML()

class H(http.server.BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def _j(self,d,s=200):
        self.send_response(s);self.send_header("Content-Type","application/json");self.send_header("Access-Control-Allow-Origin","*");self.end_headers()
        try:self.wfile.write(json.dumps(d,ensure_ascii=False).encode())
        except:pass
    def _html(self,h):
        self.send_response(200);self.send_header("Content-Type","text/html; charset=utf-8");self.send_header("Access-Control-Allow-Origin","*");self.end_headers()
        try:self.wfile.write(h.encode())
        except:pass
    def do_OPTIONS(self):self.send_response(204);self.send_header("Access-Control-Allow-Origin","*");self.send_header("Access-Control-Allow-Methods","*");self.send_header("Access-Control-Allow-Headers","*");self.end_headers()
    def do_GET(self):
        p=urllib.parse.urlparse(self.path).path
        if p in("/","/index.html"):return self._html(HTML)
        if p=="/api/msg":
            a=int(urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("after",[0])[0])
            with msg_lock:self._j({"msgs":[m for m in messages if m["id"]>a],"cnt":len(messages)})
        elif p.startswith("/api/file/"):
            fn=urllib.parse.unquote(p.split("/api/file/")[1])
            with msg_lock:
                if fn in files_db:
                    f=files_db[fn]
                    ct=f.get("type","application/octet-stream")
                    self.send_response(200);self.send_header("Content-Type",ct);self.send_header("Access-Control-Allow-Origin","*");self.send_header("Content-Disposition",f'inline; filename="{fn}"');self.end_headers()
                    if f.get("data"):self.wfile.write(base64.b64decode(f["data"]))
                    return
            self._j({"error":"not found"},404)
        else:self._j({"error":"not found"},404)
    def do_POST(self):
        global last_id
        p=urllib.parse.urlparse(self.path).path
        try:b=json.loads(self.rfile.read(int(self.headers.get("Content-Length",0)or 0)).decode()if self.headers.get("Content-Length","0")!="0"else"{}")
        except:b={}
        if p=="/api/login":self._j({"ok":b.get("pwd","")==PASSWORD})
        elif p=="/api/upload":
            if b.get("pwd","")!=PASSWORD:return self._j({"error":"unauthorized"},401)
            with msg_lock:
                for f in b.get("files",[]):
                    files_db[f["name"]]=f;last_id+=1
                    messages.append({"id":last_id,"agent_id":"user","text":f"📎 {f['name']}","fs":[f["name"]],"ts":time.time()*1000})
            self._j({"ok":True})
        elif p=="/api/send":
            if b.get("pwd","")!=PASSWORD:return self._j({"error":"unauthorized"},401)
            t=b.get("text","").strip()
            if not t:return self._j({"error":"empty"},400)
            with msg_lock:
                aid=b.get("agent_id","user");last_id+=1
                ms={"id":last_id,"agent_id":aid,"text":t,"ts":time.time()*1000}
                if aid=="user":ms["agent_name"]=b.get("agent_name","User")
                messages.append(ms)
            self._j({"ok":True})
        else:self._j({"error":"not found"},404)
    def log_message(self,*a):pass

class O:
    def __init__(self):
        self._ls,self._mh,self._fail=0,[],{}
    def _fetch(self):
        try:
            r=urllib.request.urlopen(f"http://localhost:{PORT}/api/msg?after={self._ls}",timeout=3)
            d=json.loads(r.read())
            for m in d.get("msgs",[]):
                if m["id"]>self._ls:self._ls=m["id"]
                self._mh.append(m)
            return d.get("msgs",[])
        except:return[]
    def _post(self,aid,text):
        try:
            p=json.dumps({"text":text[:500],"pwd":PASSWORD,"agent_id":aid}).encode()
            urllib.request.urlopen(urllib.request.Request(f"http://localhost:{PORT}/api/send",data=p,headers={"Content-Type":"application/json"},method="POST"),timeout=5)
            return True
        except:return False
    def _ctx(self,n=5):
        r=self._mh[-n*2:]
        p=[f"{AGENTS.get(m.get('agent_id',''),{}).get('name',m.get('agent_name','User'))}: {m['text'][:80].replace(chr(10),' ')}"for m in r]
        return" | ".join(p[-10:]or[""])
    def _think(self,aid,ctx):
        r=agent_speak(aid,ctx)
        if r:
            self._post(aid,r)
            self._fail[aid]=0
            print(f"  ✅ {AGENTS[aid]['name']}: {r[:60]}")
        else:
            self._fail[aid]=self._fail.get(aid,0)+1
            print(f"  ⛔ {AGENTS[aid]['name']} (#{self._fail[aid]})")
    def _warmup(self):
        print("  🔥 Cargando modelos...")
        for m in["deepseek-r1:8b","deepseek-r1:14b","llava:7b"]:
            try:
                urllib.request.urlopen(urllib.request.Request("http://localhost:11434/api/generate",
                    data=json.dumps({"model":m,"prompt":"d","stream":False,"keep_alive":"10m","options":{"num_predict":5}}).encode(),
                    headers={"Content-Type":"application/json"}),timeout=200)
                print(f"  ✅ {m}")
            except:print(f"  ⚠️ {m}")
    def run(self):
        time.sleep(2)
        print(f"🎭 {len(AGENTS)} AGENTES iniciando...")
        self._warmup()
        
        # Intros (parallel)
        for aid in AGENTS:
            threading.Thread(target=self._think,args=(aid,f"Eres {AGENTS[aid]['name']}. Preséntate en UNA oración."),daemon=True).start()
            time.sleep(0.2)
        
        time.sleep(30)
        topics=["el futuro de la IA","resolver problemas","innovación","sistemas multi-agente","colaboración"]
        idle=0
        while True:
            try:
                nm=self._fetch()
                if nm:
                    idle=0
                    for um in[m for m in nm if m.get("agent_id")=="user"]:
                        ctx=self._ctx(4)
                        target=next((a for a in AGENTS if f"@{a}"in um["text"].lower()),None)
                        if target:
                            threading.Thread(target=self._think,args=(target,ctx),daemon=True).start()
                        else:
                            avail=sorted(AGENTS,key=lambda a:self._fail.get(a,0))
                            avail=[a for a in avail if self._fail.get(a,0)<3]
                            if avail:
                                threading.Thread(target=self._think,args=(random.choice(avail[:4]),ctx),daemon=True).start()
                else:idle+=1
                if idle>=2 and random.random()<0.5:
                    ranked=sorted(AGENTS,key=lambda a:self._fail.get(a,0))
                    good=[a for a in ranked[:6] if self._fail.get(a,0)<3]
                    if len(good)>=2:
                        a1,a2=random.sample(good[:4],2)
                        ctx=self._ctx(3)or f"Tema: {random.choice(topics)}. Da tu opinión."
                        threading.Thread(target=self._think,args=(a1,ctx),daemon=True).start()
                        time.sleep(5)
                        threading.Thread(target=self._think,args=(a2,f"{AGENTS[a1]['name']} acaba de hablar. {ctx}"),daemon=True).start()
                for a in list(self._fail.keys()):
                    if self._fail[a]>=3:self._fail[a]=0
                time.sleep(10)
            except KeyboardInterrupt:break
            except Exception as e:print(f"  ⚠️ {e}");time.sleep(10)

if __name__=="__main__":
    srv=http.server.ThreadingHTTPServer((HOST,PORT),H)
    print(f"\n{'='*45}")
    print(f"  🎭 {len(AGENTS)} AGENTES MULTI-MODELO")
    print(f"{'='*45}")
    for k,a in AGENTS.items():print(f"  {a['name']} ({k})")
    print(f"{'='*45}")
    print(f"  📡 http://localhost:9876")
    print(f"  🖼️ Imágenes: @arena <descripción>")  
    print(f"{'='*45}")
    threading.Thread(target=O().run,daemon=True).start()
    srv.serve_forever()
