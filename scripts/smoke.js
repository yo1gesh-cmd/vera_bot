const fs = require("fs");
const path = require("path");
const DATASET = process.argv[2] || "./dataset";
const BOT = (process.argv[3] || process.env.BOT_URL || "http://localhost:8080").replace(/\/$/, "");
let failures = 0;

async function call(method, p, body) {
  const t = Date.now();
  const res = await fetch(BOT + p, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : void 0 });
  const json = await res.json();
  return { status: res.status, json, ms: Date.now() - t };
}

function check(cond, msg) {
  if (!cond) {
    failures++;
    console.log(`  ✗ ${msg}`);
  }
}

function load(file, key) {
  return JSON.parse(fs.readFileSync(path.join(DATASET, file), "utf8"))[key];
}

async function main() {
  const categories = fs.readdirSync(path.join(DATASET, "categories")).map((f) => JSON.parse(fs.readFileSync(path.join(DATASET, "categories", f), "utf8")));
  const merchants = load("merchants_seed.json", "merchants");
  const customers = load("customers_seed.json", "customers");
  const triggers = load("triggers_seed.json", "triggers");
  await call("POST", "/v1/teardown");
  const push = (scope, id, payload, version = 1) => call("POST", "/v1/context", { scope, context_id: id, version, payload, delivered_at: (new Date()).toISOString() });
  for (const c of categories) await push("category", c.slug, c);
  for (const m of merchants) await push("merchant", m.merchant_id, m);
  for (const c of customers) await push("customer", c.customer_id, c);
  for (const t of triggers) await push("trigger", t.id, t);
  const stale = await push("merchant", merchants[0].merchant_id, merchants[0], 1);
  check(stale.status === 409 && stale.json.reason === "stale_version", "re-pushing same version should 409");
  const badScope = await call("POST", "/v1/context", { scope: "nope", context_id: "x", version: 1, payload: {} });
  check(badScope.status === 400, "invalid scope should 400");
  const health = await call("GET", "/v1/healthz");
  console.log("healthz:", JSON.stringify(health.json.contexts_loaded));
  console.log("\n=== TICKS ===");
  const ids = triggers.map((t) => t.id);
  const required = ["conversation_id", "merchant_id", "send_as", "trigger_id", "template_name", "template_params", "body", "cta", "suppression_key", "rationale"];
  const sent = [];
  for (let i = 0; i < ids.length; i += 5) {
    const r = await call("POST", "/v1/tick", { now: "2026-04-26T10:30:00Z", available_triggers: ids.slice(i, i + 5) });
    console.log(`
-- tick ${i / 5 + 1}: ${r.json.actions.length} actions in ${r.ms}ms`);
    check(r.ms < 15000, "tick should answer within 15s");
    for (const a of r.json.actions) {
      for (const k of required) check(a[k] !== void 0, `action missing ${k}`);
      console.log(`
[${a.trigger_id}] (${a.send_as}, ${a.cta})
${a.body}
  ↳ ${a.rationale}`);
      sent.push(a);
    }
  }
  const again = await call("POST", "/v1/tick", { now: "2026-04-26T10:35:00Z", available_triggers: ids.slice(0, 5) });
  const sentIds = new Set(sent.map((a) => a.trigger_id));
  check(again.json.actions.every((a) => !sentIds.has(a.trigger_id)), "already-sent triggers must not be re-sent");
  for (const a of again.json.actions) {
    console.log(`
[${a.trigger_id}] (held back earlier, sent now)
${a.body}`);
    sent.push(a);
  }
  console.log("\n=== REPLIES ===");
  const conv = sent.find((a) => a.send_as === "vera");
  const scenario = async (name, convId, merchantId, msgs) => {
    console.log(`
-- ${name}`);
    for (let i = 0; i < msgs.length; i++) {
      const r = await call("POST", "/v1/reply", { conversation_id: convId, merchant_id: merchantId, customer_id: null, from_role: "merchant", message: msgs[i], received_at: (new Date()).toISOString(), turn_number: i + 2 });
      console.log(`  merchant: ${msgs[i]}
  bot [${r.json.action}${r.json.wait_seconds ? " " + r.json.wait_seconds + "s" : ""}] ${r.json.body || ""}  (${r.ms}ms)`);
      check(["send", "wait", "end"].includes(r.json.action), "reply action must be send/wait/end");
      if (r.json.action === "send") check(r.json.body, "send must have a body");
      if (r.json.action === "end") break;
    }
  };
  const auto = "Thank you for contacting us! Our team will respond shortly.";
  await scenario("auto-reply hell", conv.conversation_id, conv.merchant_id, [auto, auto, auto, auto]);
  const conv2 = sent.filter((a) => a.send_as === "vera")[1];
  await scenario("intent transition", conv2.conversation_id, conv2.merchant_id, ["Interesting, tell me more", "How long will it take?", "Ok lets do it. Whats next?", "CONFIRM"]);
  const conv3 = sent.filter((a) => a.send_as === "vera")[2];
  await scenario("hostile + off-topic", conv3.conversation_id, conv3.merchant_id, ["This is useless, why are you bothering me", "Can you also help me file my GST?"]);
  const conv4 = sent.filter((a) => a.send_as === "vera")[3];
  await scenario("hard no", conv4.conversation_id, conv4.merchant_id, ["Not interested. Stop messaging me."]);
  const cust = sent.find((a) => a.send_as === "merchant_on_behalf");
  if (cust) {
    console.log("\n-- customer booking");
    const r = await call("POST", "/v1/reply", { conversation_id: cust.conversation_id, merchant_id: cust.merchant_id, customer_id: cust.customer_id, from_role: "customer", message: "1", received_at: (new Date()).toISOString(), turn_number: 2 });
    console.log(`  customer: 1
  bot [${r.json.action}] ${r.json.body || ""}`);
  }
  const unk = await call("POST", "/v1/reply", { conversation_id: "conv_unknown", merchant_id: merchants[0].merchant_id, from_role: "merchant", message: "Ok lets do it. Whats next?", turn_number: 2 });
  console.log(`
-- unknown conversation
  bot [${unk.json.action}] ${unk.json.body || ""}`);
  console.log(`
${failures ? `✗ ${failures} check(s) failed` : "✓ all contract checks passed"}`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
