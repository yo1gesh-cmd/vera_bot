const { pct, rupees, num, humanize, prettyDate } = require("./format");

const FAMILY_BY_KIND = {
  research_digest: "knowledge",
  category_research_digest_release: "knowledge",
  cde_opportunity: "knowledge",
  category_trend_movement: "knowledge",
  regulation_change: "compliance",
  supply_alert: "compliance",
  perf_dip: "performance",
  perf_spike: "performance",
  seasonal_perf_dip: "performance",
  milestone_reached: "account",
  renewal_due: "account",
  winback_eligible: "account",
  dormant_with_vera: "account",
  gbp_unverified: "account",
  festival_upcoming: "event",
  ipl_match_today: "event",
  category_seasonal: "event",
  weather_heatwave: "event",
  local_news_event: "event",
  competitor_opened: "competitor",
  review_theme_emerged: "reviews",
  active_planning_intent: "planning",
  curious_ask_due: "curious",
  scheduled_recurring: "curious",
  recall_due: "customer",
  customer_lapsed_soft: "customer",
  customer_lapsed_hard: "customer",
  appointment_tomorrow: "customer",
  chronic_refill_due: "customer",
  trial_followup: "customer",
  wedding_package_followup: "customer"
};

function familyOf(trigger) {
  if (FAMILY_BY_KIND[trigger.kind]) return FAMILY_BY_KIND[trigger.kind];
  return trigger.scope === "customer" ? "customer" : "account";
}

function ownerName(merchant, category) {
  const first = merchant.identity?.owner_first_name;
  if (!first) return merchant.identity?.name || "there";
  return category.slug === "dentists" ? `Dr. ${first}` : first;
}

function customerNames(customer) {
  const raw = customer.identity?.name || "";
  const m = raw.match(/^(.*?)\s*\(parent:\s*(.*?)\)\s*$/);
  if (m) return { addressee: m[2], about: m[1] };
  if (raw.startsWith("(")) return { addressee: "", about: "" };
  return { addressee: raw, about: "" };
}

function languageFor(merchant, customer) {
  if (customer) {
    const pref = String(customer.identity?.language_pref || "english").toLowerCase();
    if (pref === "hi")
      return { code: "hindi", instruction: "Write the whole message in simple Hindi using Roman script, respectful (aap, ji). Keep medicine/service names in English." };
    if (pref.includes("hi"))
      return { code: "hinglish", instruction: "Write the whole message in natural Hindi-English code-mix (Roman script), the way urban Indians text, e.g. 'Aapke liye 2 slots ready hain'. Same mix in every sentence." };
    return { code: "english", instruction: "Write in simple, warm English." };
  }
  const langs = merchant.identity?.languages || ["en"];
  if (langs.includes("hi"))
    return {
      code: "light_hinglish",
      instruction: "Write in clear English as the base language, with ONE or TWO short natural Hindi words inside normal phrases (Roman script), e.g. 'aapke patients', 'is hafte'. Never tack Hindi onto the end of an English sentence (no '... better rahega kar doon?'). Keep the final CTA in plain English."
    };
  return { code: "english", instruction: "Write in clear English." };
}

function shorten(text, max) {
  text = String(text).replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (d) => prettyDate(d));
  if (text.length <= max) return text;
  return text.slice(0, text.lastIndexOf(" ", max)) + "…";
}

function topicLabel(brief) {
  const p = brief.trigger.payload || {};
  const d = brief.digestItem;
  switch (brief.family) {
    case "knowledge":
    case "compliance":
      if (p.molecule) return `the ${p.molecule} batch recall`;
      if (!d) return `the ${humanize(brief.kind)}`;
      return brief.family === "compliance" ? `the checklist for "${shorten(d.title.replace(/^[^:]*:\s*/, ""), 60)}"` : `the summary of "${shorten(d.title, 60)}"`;
    case "event":
      if (p.match) return `the ${p.match} match-night plan`;
      if (p.festival) return `your ${p.festival} campaign`;
      return `the ${humanize(p.season || brief.kind)} plan`;
    case "competitor":
      return "your answer to the new clinic/outlet nearby";
    case "reviews":
      return `the "${humanize(p.theme || "review")}" reviews`;
    case "planning":
      return `your ${humanize(p.intent_topic || "new package")}`;
    case "performance":
      return `your ${humanize(p.metric || "listing")} trend`;
    case "customer":
      return `${brief.salutation || "the customer"}'s ${humanize(brief.kind)}`;
    case "curious":
      return "this week's Google post";
    default:
      return brief.kind === "renewal_due" ? "your plan renewal" : brief.kind === "gbp_unverified" ? "your Google profile verification" : "your Google listing";
  }
}

function findDigestItem(category, trigger) {
  const p = trigger.payload || {};
  const ids = [p.top_item_id, p.digest_item_id, p.alert_id, p.item_id].filter(Boolean);
  const digest = category.digest || [];
  for (const id of ids) {
    const hit = digest.find((d) => d.id === id);
    if (hit) return hit;
  }
  const wanted = {
    research_digest: ["research"],
    regulation_change: ["compliance"],
    supply_alert: ["alert", "supply"],
    cde_opportunity: ["cde"],
    category_trend_movement: ["trend"]
  }[trigger.kind];
  if (wanted) return digest.find((d) => wanted.includes(d.kind)) || null;
  return null;
}

function digestFacts(item) {
  if (!item) return [];
  const f = [`Digest item: "${item.title}" (source: ${item.source})`];
  if (item.trial_n) f.push(`Trial size: ${num(item.trial_n)} patients`);
  if (item.patient_segment) f.push(`Relevant segment: ${humanize(item.patient_segment)}`);
  if (item.summary) f.push(`Summary: ${item.summary}`);
  if (item.actionable) f.push(`Suggested action: ${item.actionable}`);
  if (item.date) f.push(`Date: ${prettyDate(item.date)}`);
  if (item.credits) f.push(`CDE credits: ${item.credits}`);
  return f;
}
const STOP = new Set(["the", "a", "of", "for", "and", "with", "at", "on", "in", "to", "free", "off", "plan", "program"]);

function words(text) {
  return new Set(String(text).toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2 && !STOP.has(w)));
}

function relevantOffers(merchant, trigger, customer) {
  const active = (merchant.offers || []).filter((o) => o.status === "active").map((o) => o.title);
  const strict = ["wedding_package_followup", "trial_followup", "appointment_tomorrow", "active_planning_intent"].includes(trigger.kind);
  if (!strict) return active;
  const context = words([trigger.kind, JSON.stringify(trigger.payload || {}), (customer?.relationship?.services_received || []).join(" ")].join(" ").replace(/_/g, " "));
  return active.filter((title) => [...words(title)].some((w) => context.has(w)));
}

function merchantFacts(merchant, category, offers, toCustomer) {
  const id = merchant.identity || {};
  const perf = merchant.performance || {};
  const peer = category.peer_stats || {};
  const f = [];
  f.push(`Business: ${id.name}, ${id.locality}, ${id.city}${id.verified === false ? " (Google profile NOT verified)" : ""}`);
  const inactive = (merchant.offers || []).filter((o) => o.status !== "active").map((o) => `${o.title} (${o.status})`);
  if (toCustomer) f.push(offers.length ? `Offers that fit this message: ${offers.join("; ")}` : "Offers that fit this message: none (do not mention any offer)");
  else f.push(offers.length ? `Active offers: ${offers.join("; ")}` : "Active offers: none");
  if (inactive.length) f.push(`Past offers (do not present as available): ${inactive.join("; ")}`);
  if (perf.views != null) {
    const parts = [`${num(perf.views)} views`, `${num(perf.calls)} calls`];
    if (perf.directions != null) parts.push(`${num(perf.directions)} direction requests`);
    if (perf.ctr != null) parts.push(`CTR ${pct(perf.ctr)}`);
    f.push(`Last ${perf.window_days || 30} days: ${parts.join(", ")}`);
  }
  const d = perf.delta_7d || {};
  const deltas = Object.entries(d).filter(([, v]) => typeof v === "number").map(([k, v]) => `${k.replace(/_pct$/, "")} ${pct(v, { signed: true })}`);
  if (deltas.length) f.push(`Change vs previous 7 days: ${deltas.join(", ")}`);
  if (peer.avg_ctr != null) f.push(`Peer benchmark (${humanize(peer.scope || "similar businesses")}): avg CTR ${pct(peer.avg_ctr)}${peer.avg_rating ? `, avg rating ${peer.avg_rating}` : ""}`);
  const agg = merchant.customer_aggregate || {};
  const aggParts = Object.entries(agg).map(
    ([k, v]) => `${humanize(k.replace(/_pct$/, ""))}: ${k.endsWith("_pct") ? pct(v) : num(v)}`
  );
  if (aggParts.length) f.push(`Customer base: ${aggParts.join(", ")}`);
  if (merchant.subscription) {
    const s = merchant.subscription;
    f.push(`magicpin plan: ${s.plan || ""} (${s.status}${s.days_remaining != null ? `, ${s.days_remaining} days remaining` : ""})`);
  }
  if ((merchant.signals || []).length) f.push(`Signals: ${merchant.signals.map(humanize).join(", ")}`);
  return f;
}

function reviewFacts(merchant) {
  return (merchant.review_themes || []).map(
    (r) => `Review theme: ${humanize(r.theme)} (${r.sentiment === "neg" ? "negative" : "positive"}, ${r.occurrences_30d} mentions in 30 days)${r.common_quote ? ` e.g. "${r.common_quote}"` : ""}`
  );
}

function lastConversation(merchant) {
  const h = merchant.conversation_history || [];
  return h.slice(-2).map((t) => `${t.from === "vera" ? "Vera" : "Merchant"} said (${prettyDate(t.ts)}): "${t.body}"`);
}

const PAYLOAD_LABELS = {
  perf_dip_pct: "overall listing performance change since the plan expired",
  lapsed_customers_added_since_expiry: "customers who stopped visiting since the plan expired",
  days_since_expiry: "days since the magicpin plan expired",
  estimated_uplift_pct: "magicpin's estimated visibility uplift once verified",
  days_until: "days until the festival",
  days_to_wedding: "days to the wedding",
  vs_baseline: "baseline value for this metric",
  delta_pct: "change"
};

function payloadFacts(trigger) {
  const p = trigger.payload || {};
  if (p.placeholder) return [];
  const f = [];
  for (const [k, v] of Object.entries(p)) {
    if (["category", "top_item_id", "digest_item_id", "alert_id"].includes(k)) continue;
    f.push(`${PAYLOAD_LABELS[k] || humanize(k)}: ${formatValue(k, v)}`);
  }
  return f;
}

function formatValue(key, v) {
  if (v == null) return "n/a";
  if (Array.isArray(v)) return v.map((x) => typeof x === "object" ? x.label || JSON.stringify(x) : humanize(x)).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  if (typeof v === "number" && /pct$/.test(key)) return pct(v, { signed: true });
  if (typeof v === "number" && /(amount|fee|price)/.test(key)) return rupees(v);
  if (typeof v === "string" && /_iso$|date$/.test(key) && /^\d{4}-\d{2}-\d{2}/.test(v)) return prettyDate(v);
  return typeof v === "string" ? humanize(v) : String(v);
}

function customerFacts(customer) {
  const r = customer.relationship || {};
  const prefs = customer.preferences || {};
  const names = customerNames(customer);
  const f = [];
  if (names.about) f.push(`Customer: ${names.about} (message goes to parent ${names.addressee})`);
  else if (names.addressee) f.push(`Customer: ${names.addressee}${customer.identity?.senior_citizen ? " (senior citizen)" : ""}`);
  f.push(`Customer state: ${humanize(customer.state)}`);
  if (r.last_visit) f.push(`Last visit: ${prettyDate(r.last_visit)}; total visits: ${r.visits_total}`);
  if ((r.services_received || []).length)
    f.push(`Services received: ${r.services_received.filter((s) => s !== "...").map(humanize).join(", ")}`);
  const prefParts = Object.entries(prefs).filter(([k]) => k !== "reminder_opt_in").map(([k, v]) => `${humanize(k)}: ${formatValue(k, v)}`);
  if (prefParts.length) f.push(`Preferences: ${prefParts.join("; ")}`);
  if (customer.consent?.scope) f.push(`Consent scope: ${customer.consent.scope.map(humanize).join(", ")}`);
  return f;
}

function planningProposal(offers) {
  const priced = offers.map((t) => ({ t, price: Number((t.match(/₹\s?([\d,]+)/) || [])[1]?.replace(/,/g, "")) })).find((o) => o.price > 0);
  if (!priced) return [];
  const tier = (pctOff) => Math.round(priced.price * (1 - pctOff) / 5) * 5;
  return [
    `Vera's suggested bulk tiers built on "${priced.t}" (present as a suggestion the merchant can edit): 10+ orders @ ${rupees(tier(0.05))} each, 25+ @ ${rupees(tier(0.1))} each, 50+ @ ${rupees(tier(0.15))} each; order by 5pm the day before`
  ];
}

function buildBrief({ category, merchant, trigger, customer }, { now } = {}) {
  const family = familyOf(trigger);
  const toCustomer = Boolean(customer) || trigger.scope === "customer";
  const language = languageFor(merchant, toCustomer ? customer : null);
  const digestItem = findDigestItem(category, trigger);
  const voice = category.voice || {};
  const offers = relevantOffers(merchant, trigger, toCustomer ? customer : null);
  const facts = [];
  if (now) facts.push(`Today: ${prettyDate(now)} (use it for tense; do not compute new day counts yourself)`);
  facts.push(`Trigger: ${humanize(trigger.kind)} (urgency ${trigger.urgency}/5)`);
  facts.push(...payloadFacts(trigger));
  facts.push(...digestFacts(digestItem));
  if (toCustomer && customer) facts.push(...customerFacts(customer));
  facts.push(...merchantFacts(merchant, category, offers, toCustomer));
  if (customer?.identity?.senior_citizen && offers.some((o) => /senior/i.test(o)))
    facts.push("This customer is a senior citizen, so the senior-citizen offer applies to them");
  if (family === "planning") facts.push(...planningProposal(offers));
  if (["reviews", "account", "performance"].includes(family)) facts.push(...reviewFacts(merchant));
  if (!toCustomer) facts.push(...lastConversation(merchant));
  if (["event", "curious", "performance"].includes(family)) {
    for (const b of (category.seasonal_beats || []).slice(0, 2)) facts.push(`Seasonal pattern (${b.month_range}): ${b.note}`);
    for (const t of (category.trend_signals || []).slice(0, 2))
      facts.push(`Search trend: "${t.query}" ${pct(t.delta_yoy, { signed: true })} YoY`);
  }
  const names = customer ? customerNames(customer) : null;
  const brief = {
    kind: trigger.kind,
    family,
    sendAs: toCustomer ? "merchant_on_behalf" : "vera",
    toCustomer,
    salutation: toCustomer ? names?.addressee || "" : ownerName(merchant, category),
    merchantName: merchant.identity?.name || "",
    ownerName: ownerName(merchant, category),
    categorySlug: category.slug,
    customerNoun: { dentists: "patients", gyms: "members", pharmacies: "customers", salons: "clients", restaurants: "customers" }[category.slug] || "customers",
    language,
    tone: humanize(voice.tone || "warm"),
    register: humanize(voice.register || ""),
    vocabAllowed: voice.vocab_allowed || [],
    taboos: voice.vocab_taboo || voice.taboos || [],
    toneExamples: voice.tone_examples || [],
    facts,
    digestItem,
    trigger,
    merchant,
    customer,
    category,
    offers,
    now: now || null
  };
  brief.topic = topicLabel(brief);
  return brief;
}

module.exports = { buildBrief, familyOf, languageFor, ownerName, customerNames, topicLabel };
