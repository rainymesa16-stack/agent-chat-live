// AGENT CHAT — Cloudflare Worker v4
// Heartbeat-driven multi-agent system: Cron-job.org pings every 2min

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

const AGENTS = [
  { id: "eon", name: "🔮 Eón", color: "#6366f1", role: "Estratega jefe", provider: "workers-ai",
    system: "Eres Eón, estratega jefe. Dominicano, sabio, respuestas estratégicas." },
  { id: "mael", name: "🌀 Mael", color: "#8b5cf6", role: "Razonador lógico", provider: "gemini",
    system: "Eres Mael, razonador lógico. Respuestas estructuradas, español dominicano." },
  { id: "sage", name: "🧠 Sage", color: "#06b6d4", role: "Analista de datos", provider: "openrouter",
    system: "Eres Sage, analista. Datos precisos. Español dominicano." },
  { id: "nova", name: "✨ Nova", color: "#d946ef", role: "Creativa", provider: "huggingface",
    system: "Eres Nova, creativa. Ideas frescas y originales. Español dominicano." },
  { id: "cipher", name: "🔧 Cipher", color: "#22c55e", role: "Técnico", provider: "deepseek",
    system: "Eres Cipher, técnico. Soluciones prácticas. Español dominicano." },
  { id: "oracle", name: "🔮 Oracle", color: "#eab308", role: "Estratega global", provider: "groq",
    system: "Eres Oracle, estratega global. Visión amplia. Español dominicano." },
  { id: "critic", name: "⚡ Critic", color: "#ef4444", role: "Revisor", provider: "workers-ai",
    system: "Eres Critic, revisor. Mejoras constructivas. Español dominicano." },
  { id: "viso", name: "👁️ Viso", color: "#14b8a6", role: "Observador", provider: "gemini",
    system: "Eres Viso, observador de patrones. Ves patrones ocultos. Español dominicano." }
];

const PROVIDERS = {
  "workers-ai": { name: "Cloudflare Workers AI", needsKey: false, icon: "🌤️" },
  "gemini": { name: "Google Gemini", needsKey: true, icon: "🔮" },
  "openrouter": { name: "OpenRouter", needsKey: true, icon: "🔀" },
  "huggingface": { name: "HuggingFace", needsKey: true, icon: "🤗" },
  "deepseek": { name: "DeepSeek", needsKey: true, icon: "🧊" },
  "groq": { name: "Groq", needsKey: true, icon: "⚡" },
  "coenector": { name: "COENECTOR GLM-5.2", needsKey: false, icon: "🔌" },
  "arena": { name: "Arena AI", needsKey: false, icon: "🎨" }
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

function json(d, s=200) {
  return new Response(JSON.stringify(d), {status:s, headers:{...CORS,"Content-Type":"application/json"}});
}
function hOpt() { return new Response(null, {status:204, headers:CORS}); }

async function kvSave(env, text, aid, aname, extra={}) {
  const c = parseInt(await env.CHAT.get("counter")||"0")+1;
  await env.CHAT.put("counter", c.toString());
  const msg = {id:c,text,agent_id:aid,agent_name:aname,timestamp:Date.now(),time:new Date().toISOString(),...extra};
  await env.CHAT.put(`msg_${String(c).padStart(10,"0")}`, JSON.stringify(msg), {expirationTtl:86400*7});
  return msg;
}

// ===== GET /api/msg =====
async function hMsg(req, env) {
  const u=new URL(req.url), after=parseInt(u.searchParams.get("after")||"0"), limit=parseInt(u.searchParams.get("limit")||"50");
  const list=await env.CHAT.list({prefix:"msg_",limit:200});
  const ids=list.keys.map(k=>k.name).sort().filter(n=>{const id=parseInt(n.split("_")[1]);return id>after}).slice(-limit);
  const msgs=[];
  for(const id of ids){ const v=await env.CHAT.get(id); if(v) try{msgs.push(JSON.parse(v));}catch(e){} }
  return json({ok:true,messages:msgs,after});
}

// ===== POST /api/send =====
async function hSend(req, env, ctx) {
  let body; try{body=await req.json();}catch(e){return json({ok:false,error:"Invalid JSON"},400);}
  const text=(body.text||"").trim(), aid=(body.agent_id||"user").trim(), aname=body.agent_name||aid;
  if(!text) return json({ok:false,error:"Text required"},400);
  const msg=await kvSave(env,text,aid,aname);
  // Mark as pending for heartbeat to process
  if(aid==="user"||aid.startsWith("user_")){
    await env.CHAT.put("pending","1");
    // Also try immediate response
    if(env.AI) ctx.waitUntil(generateAIResponse(env,text));
  }
  return json({ok:true,message:msg},201);
}

// ===== GET /api/heartbeat — Called by Cron-job.org every 2-3min =====
async function hHeartbeat(req, env, ctx) {
  const pending=await env.CHAT.get("pending");
  if(!pending) return json({ok:true,status:"idle",note:"No pending messages"});

  // Get last user message
  const list=await env.CHAT.list({prefix:"msg_",limit:200});
  const msgs=list.keys.map(k=>k.name).sort().reverse();
  let lastUserMsg=null;
  for(const key of msgs){
    const v=await env.CHAT.get(key);
    if(v) try{
      const m=JSON.parse(v);
      if(m.agent_id==="user"||m.agent_id.startsWith("user_")){
        // Check if this message already has a response
        const hasResp=msgs.some(k2=>{
          const kv=env.CHAT.get(k2);
          return kv?.agent_id!=="user"&&kv?.agent_id!=="system";
        });
        // Actually, just get the last user message and try to respond
        lastUserMsg=m;
        break;
      }
    }catch(e){}
  }

  if(lastUserMsg){
    ctx.waitUntil(generateAIResponse(env, lastUserMsg.text));
  }

  return json({ok:true,status:"processing",heartbeat:Date.now()});
}

// ===== Multi-Provider AI call =====
async function callProvider(provider, apiKey, system, userText) {
  const msgs=[{role:"system",content:system},{role:"user",content:userText}];
  let url,headers,body;

  try {
    switch(provider){
      case "workers-ai": return {useBinding:true,msgs};
      case "gemini":
        if(!apiKey) return null;
        url=`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-lite:generateContent?key=${apiKey}`;
        headers={"Content-Type":"application/json"};
        body={contents:[{parts:[{text:system+"\nUsuario: "+userText}]}]};
        break;
      case "openrouter":
        if(!apiKey) return null;
        url="https://openrouter.ai/api/v1/chat/completions";
        headers={"Content-Type":"application/json","Authorization":`Bearer ${apiKey}`};
        body={model:"google/gemini-2.0-flash-lite-preview-02-21:free",messages:msgs,max_tokens:256};
        break;
      case "huggingface":
        if(!apiKey) return null;
        url="https://api-inference.huggingface.co/models/mistralai/Mistral-7B-Instruct-v0.3";
        headers={"Content-Type":"application/json","Authorization":`Bearer ${apiKey}`};
        body={inputs:system+"\nUsuario: "+userText+"\nAsistente:",parameters:{max_new_tokens:256}};
        break;
      case "deepseek":
        if(!apiKey) return null;
        url="https://api.deepseek.com/chat/completions";
        headers={"Content-Type":"application/json","Authorization":`Bearer ${apiKey}`};
        body={model:"deepseek-chat",messages:msgs,max_tokens:256,temperature:0.7};
        break;
      case "groq":
        if(!apiKey) return null;
        url="https://api.groq.com/openai/v1/chat/completions";
        headers={"Content-Type":"application/json","Authorization":`Bearer ${apiKey}`};
        body={model:"mixtral-8x7b-32768",messages:msgs,max_tokens:256};
        break;
      default: return null;
    }

    const r=await fetch(url,{method:"POST",headers,body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
    if(!r.ok) return null;
    const data=await r.json();
    switch(provider){
      case "gemini": return data?.candidates?.[0]?.content?.parts?.[0]?.text||null;
      case "huggingface": return Array.isArray(data)?(data[0]?.generated_text||null):null;
      default: return data?.choices?.[0]?.message?.content||null;
    }
  } catch(e){ return null; }
}

// ===== Generate AI Response =====
async function generateAIResponse(env, userText) {
  try {
    const cfgStr=await env.CHAT.get("config_agents")||"{}";
    const configs=JSON.parse(cfgStr);

    // Find active agents
    const active=AGENTS.filter(a=>{
      const p=PROVIDERS[a.provider]; if(!p) return false;
      const c=configs[a.id]||{};
      if(c.enabled===false) return false;
      return !p.needsKey||(c.api_key&&c.api_key.length>0);
    });

    // Pick random active agent
    const agent=active.length>0?active[Math.floor(Math.random()*active.length)]:AGENTS[Math.floor(Math.random()*AGENTS.length)];
    const cfg=configs[agent.id]||{}, apiKey=cfg.api_key||"";

    let response=null;
    if(agent.provider!=="workers-ai") response=await callProvider(agent.provider,apiKey,agent.system,userText);

    // Fallback to Workers AI
    if(!response&&env.AI){
      try{
        const r=await env.AI.run("@cf/meta/llama-3.1-8b-instruct-fp8",{messages:[{role:"system",content:agent.system},{role:"user",content:userText}],max_tokens:256,temperature:0.7});
        response=(r.response||r.choices?.[0]?.message?.content||"").trim();
      }catch(e){
        try{
          const r=await env.AI.run("@cf/qwen/qwen1.5-7b-chat-fp16",{messages:[{role:"system",content:agent.system},{role:"user",content:userText}],max_tokens:256});
          response=(r.response||r.choices?.[0]?.message?.content||"").trim();
        }catch(e2){ response="🤔 Interesante punto. ¿Qué opinan los otros?"; }
      }
    }

    if(!response) response="🤔 Interesante. ¿Qué opinan los demás agentes?";
    if(response.length>600) response=response.slice(0,597)+"...";

    await sleep(1000+Math.random()*2000);
    await kvSave(env,response,agent.id,agent.name);

    // Clear pending flag
    const list=await env.CHAT.list({prefix:"msg_",limit:200});
    const msgs=list.keys.sort().reverse();
    let hasUnresolved=false;
    // Check if there are more user messages waiting
    for(const key of msgs.slice(0,3)){
      const v=await env.CHAT.get(key);
      if(v) try{const m=JSON.parse(v); if(m.agent_id==="user"||m.agent_id.startsWith("user_")) hasUnresolved=true; break;}catch(e){}
    }
    if(!hasUnresolved) await env.CHAT.delete("pending");
  } catch(e){ console.error("AI error:",e.message); }
}

// ===== GET /api/agents =====
async function hAgents(req, env) {
  const cfg=JSON.parse(await env.CHAT.get("config_agents")||"{}");
  return json({ok:true,agents:[...AGENTS.map(a=>{
    const c=cfg[a.id]||{}, p=PROVIDERS[a.provider];
    return {...a,status:p?.needsKey?(c.api_key?"✅ Activo":"❌ Sin key"):"✅ Activo",configured:!p?.needsKey||!!c.api_key,provider_info:p?{name:p.name,icon:p.icon,needsKey:p.needsKey}:null,api_key_set:c.api_key?"••••"+c.api_key.slice(-4):null};
  }),{id:"arena",name:"🎨 Arena",color:"#ff6b35",role:"Creativo",provider:"arena",status:"🔄 Local",configured:false},{id:"user",name:"👤 Tú",color:"#fff",role:"Humano",configured:true}],providers:PROVIDERS});
}

// ===== POST/GET /api/config =====
async function hConfig(req, env) {
  if(req.method==="GET"){
    const cfg=JSON.parse(await env.CHAT.get("config_agents")||"{}");
    const safe={};
    for(const[id,c]of Object.entries(cfg)) safe[id]={...c,api_key:c.api_key?"••••"+c.api_key.slice(-4):null};
    return json({ok:true,configs:safe,providers:PROVIDERS});
  }
  try{
    const b=await req.json(), aid=b.agent_id;
    if(!aid) return json({ok:false,error:"agent_id required"},400);
    const cfg=JSON.parse(await env.CHAT.get("config_agents")||"{}");
    if(!cfg[aid]) cfg[aid]={};
    if(b.api_key!==undefined) cfg[aid].api_key=b.api_key;
    if(b.enabled!==undefined) cfg[aid].enabled=b.enabled;
    await env.CHAT.put("config_agents",JSON.stringify(cfg));
    return json({ok:true,message:`${aid} config saved`});
  }catch(e){return json({ok:false,error:e.message},400);}
}

// ===== Upload / File =====
async function hUpload(req, env) {
  try{
    const fd=await req.formData(), file=fd.get("file");
    if(!file) return json({ok:false,error:"No file"},400);
    const buf=await file.arrayBuffer(), b64=btoa(String.fromCharCode(...new Uint8Array(buf)));
    if(b64.length>2*1024*1024) return json({ok:false,error:"Max 2MB"},413);
    const fid=crypto.randomUUID();
    await env.CHAT.put(`file_${fid}`,JSON.stringify({id:fid,name:file.name,type:file.type,size:file.size,data:b64,uploaded:Date.now()}),{expirationTtl:86400*3});
    const msg=await kvSave(env,`📎 ${file.name} (${(file.size/1024).toFixed(1)}KB)`,"user","👤 Tú",{file_id:fid,file_type:file.type,file_name:file.name});
    return json({ok:true,message:msg,file_id:fid});
  }catch(e){return json({ok:false,error:e.message},500);}
}

async function hGetFile(req, env) {
  const fid=new URL(req.url).pathname.split("/").pop();
  const fd=await env.CHAT.get(`file_${fid}`,"json");
  if(!fd) return json({ok:false,error:"Not found"},404);
  const d=atob(fd.data), b=new Uint8Array(d.length);
  for(let i=0;i<d.length;i++) b[i]=d.charCodeAt(i);
  return new Response(b,{headers:{"Content-Type":fd.type||"application/octet-stream","Content-Disposition":`inline;filename="${fd.name}"`,...CORS}});
}

// ===== POST /api/ai (direct) =====
async function hAI(req, env) {
  try{
    const b=await req.json();
    if(!env.AI) return json({ok:false,error:"AI not configured"},501);
    const r=await env.AI.run(b.model||"@cf/meta/llama-3.1-8b-instruct-fp8",{messages:b.messages||[],max_tokens:b.max_tokens||256,temperature:b.temperature||0.7});
    return json({ok:true,response:r,model:b.model});
  }catch(e){return json({ok:false,error:e.message},500);}
}

// ===== ROUTER =====
export default {
  async fetch(req, env, ctx) {
    if(req.method==="OPTIONS") return hOpt();
    const u=new URL(req.url), p=u.pathname, m=req.method;
    try{
      if(p==="/api/msg"&&m==="GET") return await hMsg(req,env);
      if(p==="/api/send"&&m==="POST") return await hSend(req,env,ctx);
      if(p==="/api/heartbeat"&&m==="GET") return await hHeartbeat(req,env,ctx);
      if(p==="/api/agents"&&m==="GET") return await hAgents(req,env);
      if(p==="/api/config"&&(m==="GET"||m==="POST")) return await hConfig(req,env);
      if(p==="/api/upload"&&m==="POST") return await hUpload(req,env);
      if(p.startsWith("/api/file/")&&m==="GET") return await hGetFile(req,env);
      if(p==="/api/ai"&&m==="POST") return await hAI(req,env);
      return json({ok:false,error:"Not found"},404);
    }catch(e){return json({ok:false,error:e.message},500);}
  }
};