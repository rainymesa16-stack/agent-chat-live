// POST /api/send — Send a message
export async function onRequestPost(context) {
  let body;
  try { body = await context.request.json(); } catch(e) {
    return new Response(JSON.stringify({ ok: false, error: "Invalid JSON" }), { status: 400,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
  }

  const text = (body.text || "").trim();
  const agentId = (body.agent_id || "user").trim();
  const agentName = body.agent_name || agentId;
  if (!text) return new Response(JSON.stringify({ ok: false, error: "Text required" }), { status: 400,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });

  const counterStr = await context.env.CHAT.get("counter") || "0";
  const counter = parseInt(counterStr) + 1;
  await context.env.CHAT.put("counter", counter.toString());

  const msg = { id: counter, text, agent_id: agentId, agent_name: agentName,
    timestamp: Date.now(), time: new Date().toISOString() };

  await context.env.CHAT.put(`msg_${String(counter).padStart(10,"0")}`, JSON.stringify(msg),
    { expirationTtl: 86400 * 7 });

  return new Response(JSON.stringify({ ok: true, message: msg }), { status: 201,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
}
