const store = require("./store");
const { compose } = require("./compose");
const config = require("./config");
let convCounter = 0;

async function handleTick({ now, available_triggers }) {
  const started = Date.now();
  const deadline = started + config.tickBudgetMs;
  const nowDate = new Date(now || Date.now());
  const candidates = pickCandidates(available_triggers, nowDate);
  const results = await Promise.all(
    candidates.map(async (bundle) => {
      try {
        const msg = await compose(bundle, { deadline, now });
        return toAction(bundle, msg);
      } catch (err) {
        console.error(`[tick] compose crashed for ${bundle.trigger.id}: ${err.stack || err}`);
        return null;
      }
    })
  );
  const actions = results.filter(Boolean);
  for (const action of actions) store.sentSuppressionKeys.add(action.suppression_key);
  console.log(`[tick] ${actions.length} action(s) in ${Date.now() - started}ms`);
  return { actions };
}

function pickCandidates(availableIds, nowDate) {
  let ids = Array.isArray(availableIds) ? [...new Set(availableIds)] : [];
  if (!ids.length) {
    ids = [...store.contexts.keys()].filter((k) => k.startsWith("trigger:")).map((k) => k.slice("trigger:".length)).filter((id) => {
      const t = store.getContext("trigger", id);
      return !t.expires_at || new Date(t.expires_at) > nowDate;
    });
  }
  const bundles = ids.map((id) => store.bundleForTrigger(id)).filter(Boolean).filter((b) => !store.sentSuppressionKeys.has(b.trigger.suppression_key)).filter((b) => !store.optedOutMerchants.has(b.merchant.merchant_id)).sort(
    (a, b) => (b.trigger.urgency || 0) - (a.trigger.urgency || 0) || String(a.trigger.expires_at || "").localeCompare(String(b.trigger.expires_at || ""))
  );
  const seen = new Set();
  const picked = [];
  for (const b of bundles) {
    const audience = b.customer ? `cust:${b.customer.customer_id}` : `merch:${b.merchant.merchant_id}`;
    if (seen.has(audience)) continue;
    seen.add(audience);
    picked.push(b);
    if (picked.length >= config.maxActionsPerTick) break;
  }
  return picked;
}

function toAction(bundle, msg) {
  const { merchant, trigger, customer } = bundle;
  const conversationId = newConversationId(merchant, trigger, customer);
  store.conversations.set(conversationId, {
    id: conversationId,
    merchantId: merchant.merchant_id,
    customerId: customer?.customer_id || null,
    triggerId: trigger.id,
    history: [{ from: "bot", text: msg.body }],
    botBodies: [msg.body],
    autoReplies: 0,
    hostile: 0,
    stage: "pitch",
    ended: false
  });
  return {
    conversation_id: conversationId,
    merchant_id: merchant.merchant_id,
    customer_id: customer?.customer_id || null,
    send_as: msg.send_as,
    trigger_id: trigger.id,
    template_name: msg.template_name,
    template_params: msg.template_params,
    body: msg.body,
    cta: msg.cta,
    suppression_key: msg.suppression_key,
    rationale: msg.rationale
  };
}

function newConversationId(merchant, trigger, customer) {
  convCounter += 1;
  const m = merchant.merchant_id.split("_").slice(0, 3).join("_");
  const c = customer ? "_" + customer.customer_id.split("_").slice(0, 3).join("_") : "";
  return `conv_${m}_${trigger.kind}${c}_${convCounter}`;
}

module.exports = { handleTick };
