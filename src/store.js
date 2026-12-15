const SCOPES = ["category", "merchant", "customer", "trigger"];
const contexts = new Map();
const conversations = new Map();
const sentSuppressionKeys = new Set();
const optedOutMerchants = new Set();
const inboundByMerchant = new Map();

function putContext(scope, id, version, payload) {
  const key = `${scope}:${id}`;
  const current = contexts.get(key);
  if (current && current.version >= version) {
    return { ok: false, currentVersion: current.version };
  }
  contexts.set(key, { version, payload });
  return { ok: true };
}

function getContext(scope, id) {
  if (!id) return null;
  return contexts.get(`${scope}:${id}`)?.payload || null;
}

function counts() {
  const out = { category: 0, merchant: 0, customer: 0, trigger: 0 };
  for (const key of contexts.keys()) out[key.split(":")[0]] += 1;
  return out;
}

function bundleForTrigger(triggerId) {
  const trigger = getContext("trigger", triggerId);
  if (!trigger) return null;
  const merchant = getContext("merchant", trigger.merchant_id);
  if (!merchant) return null;
  const category = getContext("category", merchant.category_slug);
  if (!category) return null;
  const customer = trigger.customer_id ? getContext("customer", trigger.customer_id) : null;
  if (trigger.customer_id && !customer) return null;
  return { category, merchant, trigger, customer };
}

function reset() {
  contexts.clear();
  conversations.clear();
  sentSuppressionKeys.clear();
  optedOutMerchants.clear();
  inboundByMerchant.clear();
}

module.exports = {
  SCOPES,
  contexts,
  conversations,
  sentSuppressionKeys,
  optedOutMerchants,
  inboundByMerchant,
  putContext,
  getContext,
  counts,
  bundleForTrigger,
  reset
};
