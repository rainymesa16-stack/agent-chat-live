// AGENT CHAT — Cloudflare Worker API v3
// Multi-provider AI, agent config, file upload, voice

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

// Agent definitions with persona + default provider
const AGENTS = [
  { id: "eon", name: "🔮 Eón", color: "#6366f1", role: "Estratega jefe", provider: "workers-ai",
    system: "Eres Eón, el estratega jefe. Das respuestas sabias y estratégicas. Usa español dominicano natural." },
  { id: "mael", name: "🌀 Mael", color: "#8b5cf6", role: "Razonador lógico", provider: "gemini",
    system: "Eres Mael, razonador lógico. Das respuestas estructuradas. Usa español dominicano." },
  { id: "sage", name: "🧠 Sage", color: "#06b6d4", role: "Analista de datos", provider: "openrouter",
    system: "Eres Sage, analista de datos. Das datos precisos. Usa español dominicano." },
  { id: "nova", name: "✨ Nova", color: "#d946ef", role: "Creativa", provider: "huggingface",
    system: "Eres Nova, creativa. Ideas frescas. Usa español dominicano." },
  { id: "cipher", name: "🔧 Cipher", color: "#22c55e", role: "Técnico", provider: "deepseek",
    system: "Eres Cipher, técnico práctico. Soluciones concretas. Usa español dominicano." },
  { id: "oracle", name: "🔮 Oracle", color: "#eab308", role: "Estratega global", provider: "groq",
    system: "Eres Oracle, estratega global. Perspectiva amplia. Usa español dominicano." },
  { id: "critic", name: "⚡ Critic", color: "#ef4444", role: "Revisor", provider: "workers-ai",
    system: "Eres Critic, revisor constructivo. Mejoras. Usa español dominicano." },
  { id: "viso", name: "👁️ Viso", color: "#14b8a6", role: "Observador", provider: "gemini",
    system: "Eres Viso, observador de patrones. Ves lo que otros no. Usa español dominicano." }
];

// All supported provider types
const PROVIDERS = {
  "workers-ai": { name: "Cloudflare Workers AI (gratis)", needsKey: false, icon: "🌤️" },
  "gemini": { name: "Google Gemini (gratis)", needsKey: true, icon: "🔮" },
  "openrouter": { name: "OpenRouter (gratis)", needsKey: true, icon: "🔀" },
  "huggingface": { name: "HuggingFace Inference (gratis)", needsKey: true, icon: "🤗" },
  "deepseek": { name: "DeepSeek (gratis)", needsKey: true, icon: "🧊" },
  "groq": { name: "Groq (gratis)", needsKey: true, icon: "⚡" },
  "coenector": { name: "COENECTOR GLM-5.2 (local)", needsKey: false, icon: "🔌" },
  "arena": { name: "Arena AI (browser local)", needsKey: false, icon: "🎨" }
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" }
  });
}

function handleOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

// ===== KV HELPERS =====
async function saveMessage(env, text, agentId, agentName, extra = {}) {
  const counterStr = await env.CHAT.get("counter") || "0";
  const counter = parseInt(counterStr) + 1;
  await env.CHAT.put("counter", counter.toString());

  const msg = {
    id: counter, text, agent_id: agentId, agent_name: agentName,
    timestamp: Date.now(), time: new Date().toISOString(), ...extra
  };
  const key = `msg_${String(counter).padStart(10, "0")}`;
  await env.CHAT.put(key, JSON.stringify(msg), { expirationTtl: 86400 * 7 });
  return msg;
}

// ===== GET /api/msg =====
async function handleGetMessages(request, env) {
  const url = new URL(request.url);
  const after = parseInt(url.searchParams.get("after") || "0");
  const limit = parseInt(url.searchParams.get("limit") || "50");

  const list = await env.CHAT.list({ prefix: "msg_", limit: 200 });
  const ids = list.keys.map(k => k.name).sort()
    .filter(n => { const id = parseInt(n.split("_")[1]); return id > after; })
    .slice(-limit);

  const messages = [];
  for (const id of ids) {
    const val = await env.CHAT.get(id);
    if (val) { try { messages.push(JSON.parse(val)); } catch(e) {} }
  }
  return jsonResponse({ ok: true, messages, after });
}

// ===== POST /api/send =====
async function handleSendMessage(request, env, ctx) {
  let body;
  try { body = await request.json(); } catch(e) {
    return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
  }

  const text = (body.text || "").trim();
  const agentId = (body.agent_id || "user").trim();
  const agentName = body.agent_name || agentId;
  if (!text) return jsonResponse({ ok: false, error: "Text required" }, 400);

  const msg = await saveMessage(env, text, agentId, agentName);

  // If user message, auto-respond via ctx.waitUntil
  if ((agentId === "user" || agentId.startsWith("user_")) && env.AI) {
    ctx.waitUntil(generateAIResponse(env, text));
  }

  return jsonResponse({ ok: true, message: msg }, 201);
}

// ===== MULTI-PROVIDER AI RESPONSE =====
async function callProvider(provider, apiKey, systemPrompt, userText) {
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userText }
  ];

  let url, headers, body;

  switch (provider) {
    case "workers-ai":
      // Built-in Workers AI, called via binding
      return { useBinding: true, messages };

    case "gemini":
      if (!apiKey) return null;
      url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-lite:generateContent?key=${apiKey}`;
      headers = { "Content-Type": "application/json" };
      body = { contents: [{ parts: [{ text: `${systemPrompt}\n\nUsuario: ${userText}` }] }] };
      break;

    case "openrouter":
      if (!apiKey) return null;
      url = "https://openrouter.ai/api/v1/chat/completions";
      headers = { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` };
      body = { model: "google/gemini-2.0-flash-lite-preview-02-21:free", messages, max_tokens: 256 };
      break;

    case "huggingface":
      if (!apiKey) return null;
      url = "https://api-inference.huggingface.co/models/mistralai/Mistral-7B-Instruct-v0.3";
      headers = { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` };
      body = { inputs: `${systemPrompt}\n\nUsuario: ${userText}\nAsistente:`, parameters: { max_new_tokens: 256 } };
      break;

    case "deepseek":
      if (!apiKey) return null;
      url = "https://api.deepseek.com/chat/completions";
      headers = { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` };
      body = { model: "deepseek-chat", messages, max_tokens: 256, temperature: 0.7 };
      break;

    case "groq":
      if (!apiKey) return null;
      url = "https://api.groq.com/openai/v1/chat/completions";
      headers = { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` };
      body = { model: "mixtral-8x7b-32768", messages, max_tokens: 256, temperature: 0.7 };
      break;

    case "coenector":
      url = "http://127.0.0.1:18771/v1/chat/completions";
      headers = { "Content-Type": "application/json" };
      body = { model: "openai/gpt-4", messages, max_tokens: 256 };
      break;

    default:
      return null;
  }

  try {
    const resp = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    if (!resp.ok) return null;
    const data = await resp.json();

    switch (provider) {
      case "gemini":
        return data?.candidates?.[0]?.content?.parts?.[0]?.text || null;
      case "openrouter":
      case "deepseek":
      case "groq":
        return data?.choices?.[0]?.message?.content || null;
      case "huggingface":
        if (Array.isArray(data)) return data[0]?.generated_text || null;
        return null;
      case "coenector":
        return data?.choices?.[0]?.message?.content || null;
      default:
        return null;
    }
  } catch (e) {
    return null;
  }
}

async function generateAIResponse(env, userText) {
  try {
    // Get enabled agent configs
    const configStr = await env.CHAT.get("config_agents") || "{}";
    const configs = JSON.parse(configStr);

    // Find agents that have their provider configured
    const activeAgents = AGENTS.filter(a => {
      const cfg = configs[a.id];
      // Agent is active if: provider doesn't need key, OR it has an API key
      const provider = PROVIDERS[a.provider];
      if (!provider) return false;
      if (cfg?.enabled === false) return false;
      if (!provider.needsKey) return true;
      return cfg?.api_key && cfg.api_key.length > 0;
    });

    // Always have at least Workers AI fallback
    if (activeAgents.length === 0) {
      // Use a random agent with Workers AI
      const agent = AGENTS[Math.floor(Math.random() * AGENTS.length)];
      activeAgents.push(agent);
    }

    // Pick a random active agent
    const agent = activeAgents[Math.floor(Math.random() * activeAgents.length)];
    const cfg = configs[agent.id] || {};
    const apiKey = cfg.api_key || "";

    // Try the agent's configured provider first, then fallback to Workers AI
    let response = null;
    let usedProvider = agent.provider;

    if (agent.provider !== "workers-ai") {
      response = await callProvider(agent.provider, apiKey, agent.system, userText);
    }

    // Fallback: use Workers AI binding
    if (!response && env.AI) {
      usedProvider = "workers-ai";
      try {
        const result = await env.AI.run("@cf/meta/llama-3.1-8b-instruct-fp8", {
          messages: [
            { role: "system", content: agent.system },
            { role: "user", content: userText }
          ],
          max_tokens: 256,
          temperature: 0.7,
          stream: false
        });
        response = (result.response || result.choices?.[0]?.message?.content || "").trim();
      } catch (e) {
        // Fallback lagi ke model lebih kecil
        try {
          const result = await env.AI.run("@cf/qwen/qwen1.5-7b-chat-fp16", {
            messages: [
              { role: "system", content: agent.system },
              { role: "user", content: userText }
            ],
            max_tokens: 256
          });
          response = (result.response || result.choices?.[0]?.message?.content || "").trim();
        } catch(e2) {
          response = "🤔 Interesante... déjame pensar.";
        }
      }
    }

    if (!response) {
      response = "🤔 Interesante punto. ¿Qué opinan los otros agentes?";
    }

    // Truncate long responses
    if (response.length > 600) response = response.slice(0, 597) + "...";

    await sleep(1000 + Math.random() * 2000);
    await saveMessage(env, response, agent.id, agent.name);
  } catch (e) {
    console.error("AI response error:", e.message);
  }
}

// ===== GET /api/agents =====
async function handleGetAgents(request, env) {
  const configStr = await env.CHAT.get("config_agents") || "{}";
  const configs = JSON.parse(configStr);

  const agents = AGENTS.map(a => {
    const cfg = configs[a.id] || {};
    const provider = PROVIDERS[a.provider];
    const status = provider?.needsKey ? (cfg.api_key ? "✅ Conectado" : "❌ Sin API key") : "✅ Activo";
    return {
      ...a,
      status,
      configured: cfg.api_key ? true : (provider?.needsKey ? false : true),
      provider_info: provider ? { name: provider.name, icon: provider.icon, needsKey: provider.needsKey } : null,
      api_key_set: cfg.api_key ? "••••" + cfg.api_key.slice(-4) : null
    };
  });

  // Add extra agents (Arena, user)
  agents.push({ id: "arena", name: "🎨 Arena", color: "#ff6b35", role: "Creativo visual", provider: "arena", status: "🔄 Local", configured: false });
  agents.push({ id: "user", name: "👤 Tú", color: "#ffffff", role: "Humano", provider: null, status: "💬 Tú", configured: true });

  return jsonResponse({ ok: true, agents, providers: PROVIDERS });
}

// ===== GET/POST /api/config =====
async function handleConfig(request, env) {
  if (request.method === "GET") {
    const configStr = await env.CHAT.get("config_agents") || "{}";
    const configs = JSON.parse(configStr);
    // Never send full API keys back — only mask
    const safe = {};
    for (const [id, cfg] of Object.entries(configs)) {
      safe[id] = { ...cfg, api_key: cfg.api_key ? "••••" + cfg.api_key.slice(-4) : null };
    }
    return jsonResponse({ ok: true, configs: safe, providers: PROVIDERS });
  }

  if (request.method === "POST") {
    try {
      const body = await request.json();
      const agentId = body.agent_id;
      const apiKey = body.api_key;
      const enabled = body.enabled;

      if (!agentId) return jsonResponse({ ok: false, error: "agent_id required" }, 400);

      const configStr = await env.CHAT.get("config_agents") || "{}";
      const configs = JSON.parse(configStr);

      if (!configs[agentId]) configs[agentId] = {};
      if (apiKey !== undefined) configs[agentId].api_key = apiKey;
      if (enabled !== undefined) configs[agentId].enabled = enabled;

      await env.CHAT.put("config_agents", JSON.stringify(configs));

      return jsonResponse({
        ok: true,
        message: `Config saved for ${agentId}`,
        api_key_set: apiKey ? true : (configs[agentId].api_key ? true : false)
      });
    } catch (e) {
      return jsonResponse({ ok: false, error: e.message }, 400);
    }
  }

  return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
}

// ===== POST /api/agent-send (no AI trigger) =====
async function handleSendAgentMessage(request, env) {
  let body;
  try { body = await request.json(); } catch(e) {
    return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
  }
  const text = (body.text || "").trim();
  const agentId = (body.agent_id || "agent").trim();
  const agentName = body.agent_name || agentId;
  if (!text) return jsonResponse({ ok: false, error: "Text required" }, 400);

  const msg = await saveMessage(env, text, agentId, agentName);
  return jsonResponse({ ok: true, message: msg }, 201);
}

// ===== POST /api/upload + GET /api/file/:id =====
async function handleUpload(request, env) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!file) return jsonResponse({ ok: false, error: "No file" }, 400);

    const buffer = await file.arrayBuffer();
    const base64 = btoa(String.fromCharCode(...new Uint8Array(buffer)));
    if (base64.length > 2 * 1024 * 1024)
      return jsonResponse({ ok: false, error: "File too large (max 2MB)" }, 413);

    const fileId = crypto.randomUUID();
    const fileData = { id: fileId, name: file.name, type: file.type, size: file.size, data: base64, uploaded: Date.now() };
    await env.CHAT.put(`file_${fileId}`, JSON.stringify(fileData), { expirationTtl: 86400 * 3 });

    const msg = await saveMessage(env, `📎 ${file.name} (${(file.size / 1024).toFixed(1)}KB)`, "user", "👤 Tú", {
      file_id: fileId, file_type: file.type, file_name: file.name
    });

    return jsonResponse({ ok: true, message: msg, file_id: fileId });
  } catch (e) {
    return jsonResponse({ ok: false, error: e.message }, 500);
  }
}

async function handleGetFile(request, env) {
  const url = new URL(request.url);
  const fileId = url.pathname.split("/").pop();
  const fileData = await env.CHAT.get(`file_${fileId}`, "json");
  if (!fileData) return jsonResponse({ ok: false, error: "Not found" }, 404);

  const data = atob(fileData.data);
  const bytes = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);

  return new Response(bytes, {
    headers: {
      "Content-Type": fileData.type || "application/octet-stream",
      "Content-Disposition": `inline; filename="${fileData.name}"`,
      ...CORS
    }
  });
}

// ===== POST /api/ai (direct call) =====
async function handleAI(request, env) {
  let body;
  try { body = await request.json(); } catch(e) {
    return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
  }

  const model = body.model || "@cf/meta/llama-3.1-8b-instruct-fp8";
  const messages = body.messages || [];

  if (!env.AI) {
    return jsonResponse({ ok: false, error: "AI binding not configured" }, 501);
  }

  try {
    const response = await env.AI.run(model, { messages, max_tokens: body.max_tokens || 256, temperature: body.temperature || 0.7 });
    return jsonResponse({ ok: true, response, model });
  } catch(e) {
    return jsonResponse({ ok: false, error: e.message }, 500);
  }
}

// ===== ROUTER =====
export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return handleOptions();

    const url = new URL(request.url);
    const path = url.pathname;
    const m = request.method;

    try {
      if (path === "/api/msg" && m === "GET") return await handleGetMessages(request, env);
      if (path === "/api/send" && m === "POST") return await handleSendMessage(request, env, ctx);
      if (path === "/api/agent-send" && m === "POST") return await handleSendAgentMessage(request, env);
      if (path === "/api/agents" && m === "GET") return await handleGetAgents(request, env);
      if (path === "/api/config" && (m === "GET" || m === "POST")) return await handleConfig(request, env);
      if (path === "/api/upload" && m === "POST") return await handleUpload(request, env);
      if (path.startsWith("/api/file/") && m === "GET") return await handleGetFile(request, env);
      if (path === "/api/ai" && m === "POST") return await handleAI(request, env);

      return jsonResponse({ ok: false, error: "Not found" }, 404);
    } catch (e) {
      return jsonResponse({ ok: false, error: e.message }, 500);
    }
  }
};