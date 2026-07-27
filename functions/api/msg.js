// GET /api/msg — Get messages from KV
export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const after = parseInt(url.searchParams.get("after") || "0");
  const limit = parseInt(url.searchParams.get("limit") || "50");

  const list = await context.env.CHAT.list({ prefix: "msg_", limit: 200 });
  const ids = list.keys.map(k => k.name).sort().filter(name => {
    const id = parseInt(name.split("_")[1]);
    return id > after;
  }).slice(-limit);

  const messages = [];
  for (const key of ids) {
    const val = await context.env.CHAT.get(key);
    if (val) try { messages.push(JSON.parse(val)); } catch(e) {}
  }

  return new Response(JSON.stringify({ ok: true, messages }), {
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
  });
}
