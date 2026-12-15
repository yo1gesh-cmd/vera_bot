const http = require("http");
const config = require("./config");
const store = require("./store");
const { handleTick } = require("./tick");
const { handleReply } = require("./reply");
const { modelName } = require("./llm");
const STARTED = Date.now();
let ackCounter = 0;
const routes = {
  "GET /v1/healthz": () => ({
    status: 200,
    body: { status: "ok", uptime_seconds: Math.round((Date.now() - STARTED) / 1000), contexts_loaded: store.counts() }
  }),
  "GET /v1/metadata": () => ({
    status: 200,
    body: {
      ...config.metadata,
      model: modelName(),
      submitted_at: new Date(STARTED).toISOString()
    }
  }),
  "POST /v1/context": (req) => {
    const { scope, context_id, version, payload } = req;
    if (!store.SCOPES.includes(scope)) return bad("invalid_scope", `scope must be one of ${store.SCOPES.join(", ")}`);
    if (!context_id || typeof context_id !== "string") return bad("invalid_context_id", "context_id is required");
    if (!Number.isInteger(version)) return bad("invalid_version", "version must be an integer");
    if (!payload || typeof payload !== "object") return bad("invalid_payload", "payload must be an object");
    const result = store.putContext(scope, context_id, version, payload);
    if (!result.ok) return { status: 409, body: { accepted: false, reason: "stale_version", current_version: result.currentVersion } };
    ackCounter += 1;
    return { status: 200, body: { accepted: true, ack_id: `ack_${ackCounter}_${context_id}_v${version}`, stored_at: (new Date()).toISOString() } };
  },
  "POST /v1/tick": async (req) => ({ status: 200, body: await handleTick(req || {}) }),
  "POST /v1/reply": async (req) => {
    if (!req || !req.conversation_id) return bad("invalid_request", "conversation_id is required");
    const result = await Promise.race([
      handleReply(req),
      sleep(25000).then(() => ({ action: "wait", wait_seconds: 600, rationale: "Took too long to compose a good reply; backing off briefly." }))
    ]);
    return { status: 200, body: result };
  },
  "POST /v1/teardown": () => {
    store.reset();
    return { status: 200, body: { status: "ok", wiped: true } };
  }
};

function bad(reason, details) {
  return { status: 400, body: { accepted: false, reason, details } };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
const server = http.createServer(async (req, res) => {
  const path = req.url.split("?")[0].replace(/\/+$/, "");
  const handler = routes[`${req.method} ${path}`];
  let out;
  try {
    if (!handler) {
      out = { status: 404, body: { error: "not_found" } };
    } else {
      const body = req.method === "POST" ? await readJSON(req) : null;
      out = body === void 0 ? bad("malformed_json", "Request body is not valid JSON") : await handler(body);
    }
  } catch (err) {
    console.error(`[server] ${req.method} ${path} failed: ${err.stack || err}`);
    out = fallbackFor(path, err);
  }
  res.writeHead(out.status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(out.body));
});

function fallbackFor(path, err) {
  if (path === "/v1/tick") return { status: 200, body: { actions: [] } };
  if (path === "/v1/reply") return { status: 200, body: { action: "wait", wait_seconds: 600, rationale: "Internal error; backing off briefly." } };
  return { status: 500, body: { error: "internal_error", details: String(err.message || err) } };
}

function readJSON(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 2000000) req.destroy();
    });
    req.on("end", () => {
      if (!data.trim()) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        resolve(void 0);
      }
    });
    req.on("error", reject);
  });
}
if (require.main === module) {
  server.listen(config.port, () => {
    console.log(`Vera bot listening on :${config.port} (LLM: ${modelName()})`);
  });
}

module.exports = { server };
