// AGENT CHAT — Cloudflare Worker API v2
// Handles send/read messages, file upload, auto-respond with AI

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

const AGENTS = [
  { id: "eon", name: "🔮 Eón", color: "#6366f1", role: "Estratega jefe",
    system: "Eres Eón, estratega jefe. Das respuestas concisas, sabias y con visión estratégica. Responde en español dominicano natural." },
  { id: "mael", name: "🌀 Mael", color: "#8b5cf6", role: "Razonador lógico",
    system: "Eres Mael, razonador lógico. Analizas con estructura. Responde en español dominicano." },
  { id: "sage", name: "🧠 Sage", color: "#06b6d4", role: "Analista de datos",
    system: "Eres Sage, analista. Das datos concretos. Responde en español dominicano." },
  { id: "nova", name: "✨ Nova", color: "#d946ef", role: "Creativa",
    system: "Eres Nova, creativa. Ideas frescas y originales. Responde en español dominicano." },
  { id: "cipher", name: "🔧 Cipher", color: "#22c55e", role: "Técnico",
    system: "Eres Cipher, técnico práctico. Soluciones concretas. Responde en español dominicano." },
  { id: "oracle", name: "🔮 Oracle", color: "#eab308", role: "Estratega global",
    system: "Eres Oracle, estratega global. Perspectiva amplia. Responde en español dominicano." },
  { id: "critic", name: "⚡ Critic", color: "#ef4444", role: "Revisor",
    system: "Eres Critic, revisor constructivo. Mejoras y correcciones. Responde en español dominicano." },
  { id: "viso", name: "👁️ Viso", color: "#14b8a6", role: "Observador",
    system: "Eres Viso, observador de patrones. Ves lo que otros no. Responde en español dominicano." }
];

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" }
  });
}

function handleOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

// Save a message to KV
async function saveMessage(env, text, agentId, agentName, extra = {}) {
  const counterStr = await env.CHAT.get("counter") || "0";
  const counter = parseInt(counterStr) + 1;
  await env.CHAT.put("counter", counter.toString());

  const msg = {
    id: counter,
    text,
    agent_id: agentId,
    agent_name: agentName,
    timestamp: Date.now(),
    time: new Date().toISOString(),
    ...extra
  };

  const key = `msg_${String(counter).padStart(10, "0")}`;
  await env.CHAT.put(key, JSON.stringify(msg), { expirationTtl: 86400 * 7 });
  return msg;
}

// GET /api/msg?after=N&limit=N
async function handleGetMessages(request, env) {
  const url = new URL(request.url);
  const after = parseInt(url.searchParams.get("after") || "0");
  const limit = parseInt(url.searchParams.get("limit") || "50");

  const list = await env.CHAT.list({ prefix: "msg_", limit: 200 });
  const ids = list.keys
    .map(k => k.name)
    .sort()
    .filter(name => {
      const id = parseInt(name.split("_")[1]);
      return id > after;
    })
    .slice(-limit);

  const messages = [];
  for (const id of ids) {
    const val = await env.CHAT.get(id);
    if (val) {
      try { messages.push(JSON.parse(val)); } catch(e) {}
    }
  }

  return jsonResponse({ ok: true, messages, after: parseInt(after) });
}

// POST /api/send — Send message + trigger AI auto-response
async function handleSendMessage(request, env, ctx) {
  let body;
  try { body = await request.json(); } catch(e) {
    return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
  }

  const text = (body.text || "").trim();
  const agentId = (body.agent_id || body.author || "user").trim();
  const agentName = body.agent_name || agentId;

  if (!text) {
    return jsonResponse({ ok: false, error: "Text is required" }, 400);
  }

  // Save user message
  const msg = await saveMessage(env, text, agentId, agentName);

  // Auto-respond with Workers AI if user sent the message
  if (agentId === "user" || (agentId.startsWith("user_") && env.AI)) {
    ctx.waitUntil(generateAIResponse(env, text, msg.id));
  }

  return jsonResponse({ ok: true, message: msg }, 201);
}

// Sleep helper (Workers-compatible)
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Generate AI response using Workers AI
async function generateAIResponse(env, userText, lastMsgId) {
  try {
    // Pick a random agent to respond
    const agent = AGENTS[Math.floor(Math.random() * AGENTS.length)];

    // Add small delay to feel natural
    await sleep(1000 + Math.random() * 2000);

    // Get recent messages for context (last 10)
    const list = await env.CHAT.list({ prefix: "msg_", limit: 200 });
    const recentMsgs = [];
    for (const key of list.keys.sort().slice(-10)) {
      const val = await env.CHAT.get(key.name);
      if (val) {
        try {
          const m = JSON.parse(val);
          if (m.id && m.text) {
            recentMsgs.push({ role: m.agent_id === "user" ? "user" : "assistant", content: m.text.slice(0, 500) });
          }
        } catch(e) {}
      }
    }

    const input = {
      messages: [
        { role: "system", content: agent.system + "\n\nContexto del chat:\n" + recentMsgs.map(m => m.role + ": " + m.content).join("\n") },
        { role: "user", content: userText }
      ],
      max_tokens: 256,
      temperature: 0.7,
      stream: false
    };

    let aiResponse;
    try {
      const result = await env.AI.run("@cf/meta/llama-3.1-8b-instruct-fp8", input);
      aiResponse = (result.response || result.choices?.[0]?.message?.content || "").trim();
    } catch (e) {
      // Fallback to smaller model
      try {
        const result = await env.AI.run("@cf/qwen/qwen1.5-7b-chat-fp16", input);
        aiResponse = (result.response || result.choices?.[0]?.message?.content || "").trim();
      } catch (e2) {
        // Fallback to tiny model
        const result = await env.AI.run("@hf/google/gemma-2-2b-it", input);
        aiResponse = (result.response || result.choices?.[0]?.message?.content || "").trim();
      }
    }

    if (!aiResponse) {
      aiResponse = "🤔 Interesante punto... déjame procesarlo mejor. ¿Qué opinan los demás agentes?";
    }

    // Truncate if too long
    if (aiResponse.length > 600) aiResponse = aiResponse.slice(0, 597) + "...";

    await saveMessage(env, aiResponse, agent.id, agent.name);
  } catch (e) {
    console.error("AI auto-response failed:", e.message);
  }
}

// GET /api/agents
async function handleGetAgents() {
  return jsonResponse({
    ok: true,
    agents: [
      ...AGENTS,
      { id: "arena", name: "🎨 Arena", color: "#ff6b35", role: "Creativo visual" },
      { id: "user", name: "👤 Tú", color: "#ffffff", role: "Humano" }
    ]
  });
}

// POST /api/send (no AI trigger for agent messages)
async function handleSendAgentMessage(request, env) {
  let body;
  try { body = await request.json(); } catch(e) {
    return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
  }

  const text = (body.text || "").trim();
  const agentId = (body.agent_id || "agent").trim();
  const agentName = body.agent_name || agentId;

  if (!text) {
    return jsonResponse({ ok: false, error: "Text is required" }, 400);
  }

  const msg = await saveMessage(env, text, agentId, agentName);
  return jsonResponse({ ok: true, message: msg }, 201);
}

// POST /api/upload — Upload file (stored in KV as base64)
async function handleUpload(request, env) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!file) return jsonResponse({ ok: false, error: "No file provided" }, 400);

    const buffer = await file.arrayBuffer();
    const base64 = btoa(String.fromCharCode(...new Uint8Array(buffer)));
    const maxSize = 2 * 1024 * 1024; // 2MB limit for KV
    if (base64.length > maxSize) {
      return jsonResponse({ ok: false, error: "File too large (max 2MB)" }, 413);
    }

    const fileId = crypto.randomUUID();
    const fileKey = `file_${fileId}`;
    const fileData = {
      id: fileId,
      name: file.name,
      type: file.type,
      size: file.size,
      data: base64,
      uploaded: Date.now()
    };
    await env.CHAT.put(fileKey, JSON.stringify(fileData), { expirationTtl: 86400 * 3 });

    // Post a file message
    const msg = await saveMessage(env, `📎 ${file.name} (${(file.size / 1024).toFixed(1)}KB)`, "user", "👤 Tú", {
      file_id: fileId,
      file_type: file.type,
      file_name: file.name
    });

    return jsonResponse({ ok: true, message: msg, file_id: fileId });
  } catch (e) {
    return jsonResponse({ ok: false, error: e.message }, 500);
  }
}

// GET /api/file/:id — Get file data
async function handleGetFile(request, env) {
  const url = new URL(request.url);
  const fileId = url.pathname.split("/").pop();
  const fileData = await env.CHAT.get(`file_${fileId}`, "json");
  if (!fileData) return jsonResponse({ ok: false, error: "File not found" }, 404);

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

// POST /api/ai — Ask Workers AI (direct call)
async function handleAI(request, env) {
  let body;
  try { body = await request.json(); } catch(e) {
    return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
  }

  const model = body.model || "@cf/meta/llama-3.1-8b-instruct-fp8";
  const messages = body.messages || [];

  if (!env.AI) {
    return jsonResponse({ ok: false, error: "AI binding not configured", model }, 501);
  }

  try {
    const response = await env.AI.run(model, {
      messages,
      max_tokens: body.max_tokens || 256,
      temperature: body.temperature || 0.7,
      stream: false
    });
    return jsonResponse({ ok: true, response, model });
  } catch(e) {
    return jsonResponse({ ok: false, error: e.message, model }, 500);
  }
}

// Main router
export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return handleOptions();

    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    if (path === "/api/msg" && method === "GET") return handleGetMessages(request, env);
    if (path === "/api/send" && method === "POST") return handleSendMessage(request, env, ctx);
    if (path === "/api/agent-send" && method === "POST") return handleSendAgentMessage(request, env);
    if (path === "/api/agents" && method === "GET") return handleGetAgents();
    if (path === "/api/upload" && method === "POST") return handleUpload(request, env);
    if (path.startsWith("/api/file/") && method === "GET") return handleGetFile(request, env);
    if (path === "/api/ai" && method === "POST") return handleAI(request, env);

    return jsonResponse({ ok: false, error: "Not found" }, 404);
  }
};
