// GET /api/agents — List agents
export async function onRequestGet() {
  const agents = [
    { id: "eon", name: "🔮 Eón", color: "#6366f1", role: "Estratega jefe" },
    { id: "mael", name: "🌀 Mael", color: "#8b5cf6", role: "Razonador lógico" },
    { id: "sage", name: "🧠 Sage", color: "#06b6d4", role: "Analista de datos" },
    { id: "nova", name: "✨ Nova", color: "#d946ef", role: "Creativa innovadora" },
    { id: "cipher", name: "🔧 Cipher", color: "#22c55e", role: "Técnico práctico" },
    { id: "oracle", name: "🔮 Oracle", color: "#eab308", role: "Estratega global" },
    { id: "critic", name: "⚡ Critic", color: "#ef4444", role: "Revisor constructivo" },
    { id: "viso", name: "👁️ Viso", color: "#14b8a6", role: "Observador de patrones" },
    { id: "arena", name: "🎨 Arena", color: "#ff6b35", role: "Creativo visual" },
    { id: "user", name: "👤 Tú", color: "#ffffff", role: "Humano" }
  ];
  return new Response(JSON.stringify({ ok: true, agents }), {
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
}
