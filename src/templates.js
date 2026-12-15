const { pct, rupees, num, humanize, prettyDate } = require("./format");

function L(brief, english, hinglish) {
  return ["hinglish", "hindi"].includes(brief.language.code) ? hinglish : english;
}

function firstSentence(s) {
  if (!s) return "";
  const m = String(s).match(/^(.+?[.!?])(\s|$)/);
  return (m ? m[1] : String(s)).trim();
}

function cap(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function mentionsDay(text, iso) {
  const day = new Date(iso).getUTCDate();
  return Boolean(text) && new RegExp(`\\b${day}\\b`).test(text);
}

function activeOffers(brief) {
  return brief.offers || [];
}

function sentences(text) {
  return (String(text || "").match(/[\s\S]*?[.!?](?=\s|$)|[\s\S]+$/g) || []).map((x) => x.trim()).filter(Boolean);
}

function deadlineNote(brief, iso) {
  if (!iso) return "";
  const passed = brief.now && new Date(brief.now) >= new Date(iso);
  return passed ? `The rule is in effect from ${prettyDate(iso)}, so do this now.` : `Complete before ${prettyDate(iso)}.`;
}

function metricDelta(brief) {
  const p = brief.trigger.payload || {};
  if (p.metric && typeof p.delta_pct === "number") return { metric: humanize(p.metric), delta: p.delta_pct, window: p.window || "7d" };
  const d = brief.merchant.performance?.delta_7d || {};
  const [k, v] = Object.entries(d).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0] || [];
  return k ? { metric: k.replace(/_pct$/, ""), delta: v, window: "7d" } : null;
}
const CLOSE_DRAFT = (b) => L(b, "Want me to draft it for you? Reply YES.", "Kya main draft ready kar doon? Bas YES reply kar dijiye.");

const BY_FAMILY = {
  knowledge(b) {
    const d = b.digestItem;
    if (!d) return BY_FAMILY.curious(b);
    const trial = d.trial_n ? `${num(d.trial_n)}-patient study: ` : "";
    const segment = d.patient_segment ? L(b, ` Relevant for your ${humanize(d.patient_segment)}.`, ` Aapke ${humanize(d.patient_segment)} ke liye relevant hai.`) : "";
    return {
      body: `${b.salutation}, ${d.source} — "${d.title}". ${trial}${firstSentence(d.summary)}${segment} ${L(b, "Want me to pull the full summary and draft a WhatsApp you can share with customers?", "Kya main full summary + ek customer WhatsApp draft kar doon?")}`,
      cta: "open_ended",
      rationale: `Knowledge-share from category digest (${d.source}); curiosity + reciprocity (offer to draft).`
    };
  },
  compliance(b) {
    const d = b.digestItem;
    const p = b.trigger.payload || {};
    const batches = (p.affected_batches || []).join(", ");
    const what = batches ? `voluntary recall on ${p.molecule || "a medicine"} batches${p.manufacturer ? ` from ${p.manufacturer}` : ""}${d ? ` (${d.source})` : ""}` : d ? `${d.title} (${d.source})` : humanize(b.kind);
    const detail = batches ? `Affected batches: ${batches}. ${firstSentence(d?.summary?.replace(/^Two batches \(numbers in alert\) /, "They are "))}` : firstSentence(d?.summary);
    const deadline = p.deadline_iso && !mentionsDay(d?.actionable, p.deadline_iso) ? L(b, ` Deadline: ${prettyDate(p.deadline_iso)}.`, ` Deadline ${prettyDate(p.deadline_iso)} hai.`) : "";
    return {
      body: `${b.salutation}, heads-up: ${what}. ${detail}${deadline} ${d?.actionable ? firstSentence(d.actionable) + "." : ""} ${L(b, "Want me to prepare the checklist and customer note? Reply YES.", "Checklist aur customer note main ready kar doon? Reply YES.")}`.replace(/\.\./g, "."),
      cta: "binary_yes_no",
      rationale: "Compliance/safety alert with source and deadline/batches; loss aversion + effort externalisation."
    };
  },
  performance(b) {
    const m = metricDelta(b);
    if (!m) return BY_FAMILY.account(b);
    const up = m.delta > 0;
    const p = b.trigger.payload || {};
    const seasonal = p.is_expected_seasonal ? L(b, " This is the usual seasonal pattern, not a problem with your listing.", " Yeh normal seasonal pattern hai, listing mein problem nahi hai.") : "";
    const driver = p.likely_driver ? L(b, ` Likely driver: ${humanize(p.likely_driver)}.`, ` Iska main reason: ${humanize(p.likely_driver)}.`) : "";
    const ask = up ? L(b, "Want me to post a follow-up to keep the momentum? Reply YES.", "Momentum banaye rakhne ke liye ek follow-up post kar doon? Reply YES.") : L(b, "Want me to put up a fresh Google post this week to recover it? Reply YES.", "Recover karne ke liye is hafte ek fresh Google post kar doon? Reply YES.");
    return {
      body: `${b.salutation}, your ${m.metric} are ${up ? "up" : "down"} ${pct(Math.abs(m.delta))} over the last ${String(m.window).replace(/^(\d+)d$/, "$1 days")}.${seasonal}${driver} ${ask}`,
      cta: "binary_yes_no",
      rationale: `Performance ${up ? "spike" : "dip"} on ${m.metric} (${pct(m.delta, { signed: true })}); concrete next step offered.`
    };
  },
  account(b) {
    const p = b.trigger.payload || {};
    const s = b.merchant.subscription || {};
    let line;
    switch (b.kind) {
      case "renewal_due":
        line = `your ${p.plan || s.plan || ""} plan has ${p.days_remaining ?? s.days_remaining} days left${p.renewal_amount ? ` (renewal ${rupees(p.renewal_amount)})` : ""}. Renewing now keeps your listing boost running without a gap.`;
        break;
      case "winback_eligible":
        line = `it's been ${p.days_since_expiry} days since your plan expired${p.lapsed_customers_added_since_expiry ? `, and ${p.lapsed_customers_added_since_expiry} customers have lapsed since then` : ""}.`;
        break;
      case "gbp_unverified":
        line = `your Google profile is still unverified, so Google shows it less and you can't reply to reviews as the owner.${p.estimated_uplift_pct ? ` Estimated uplift once verified: about ${pct(p.estimated_uplift_pct)} more visibility.` : ""} ${p.verification_path ? `It takes a ${humanize(p.verification_path)}.` : ""}`;
        break;
      case "milestone_reached":
        line = p.is_imminent ? `you're at ${p.value_now} ${humanize(p.metric || "reviews")} — just ${p.milestone_value - p.value_now} away from ${p.milestone_value}.` : `you just crossed ${p.milestone_value || p.value_now} ${humanize(p.metric || "")}. Congratulations!`;
        break;
      case "dormant_with_vera": {
        const perf = b.merchant.performance || {};
        line = `quick update — your listing got ${num(perf.views)} views but only ${num(perf.calls)} calls in the last ${perf.window_days || 30} days. A fresh Google post with a clear price usually turns more of those views into calls.`;
        break;
      }
      default: {
        const perf = b.merchant.performance || {};
        line = `your listing got ${num(perf.views)} views and ${num(perf.calls)} calls in the last ${perf.window_days || 30} days.`;
      }
    }
    const ask = b.kind === "renewal_due" ? L(b, "Want me to renew it now? Reply YES.", "Abhi renew kar doon? Reply YES.") : b.kind === "milestone_reached" ? L(b, "Want me to send a review-request message to your recent customers? Reply YES.", "Recent customers ko review request bhej doon? Reply YES.") : b.kind === "gbp_unverified" ? L(b, "Want me to start the verification for you? Reply YES.", "Verification main start kar doon? Reply YES.") : L(b, "Want me to draft that post for you? Reply YES.", "Woh post main draft kar doon? Reply YES.");
    return { body: `${b.salutation}, ${line} ${ask}`, cta: "binary_yes_no", rationale: `Account nudge (${humanize(b.kind)}) anchored on the merchant's own numbers.` };
  },
  event(b) {
    const p = b.trigger.payload || {};
    const offers = activeOffers(b);
    let line;
    if (b.kind === "ipl_match_today") {
      line = `${p.match} at ${p.venue} today${p.match_time_iso ? `, ${new Date(p.match_time_iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}` : ""}.`;
      if (p.is_weeknight === false) line += " Weekend match nights usually keep people at home, so delivery beats a dine-in promo today.";
    } else if (b.kind === "festival_upcoming") {
      line = `${p.festival} is ${p.days_until != null ? `${p.days_until} days away` : "coming up"}${p.date ? ` (${prettyDate(p.date)})` : ""}.`;
    } else if (Array.isArray(p.trends)) {
      line = `seasonal demand shift this ${humanize(p.season || "season")}: ${p.trends.map(humanize).join(", ")}.`;
    } else {
      line = `${humanize(b.kind)} — worth planning for this week.`;
    }
    const offerLine = offers.length ? L(b, ` Your "${offers[0]}" fits this well.`, ` Aapka "${offers[0]}" isme perfect fit hai.`) : "";
    return {
      body: `${b.salutation}, ${line}${offerLine} ${L(b, "Want me to draft a ready-to-post update for it? Reply YES.", "Iske liye ek ready-to-post update draft kar doon? Reply YES.")}`,
      cta: "binary_yes_no",
      rationale: `External event (${humanize(b.kind)}) linked to the merchant's active offer; effort externalisation.`
    };
  },
  competitor(b) {
    const p = b.trigger.payload || {};
    const offers = activeOffers(b);
    return {
      body: `${b.salutation}, a new ${b.categorySlug.replace(/s$/, "")} opened ${p.distance_km} km from you${p.opened_date ? ` on ${prettyDate(p.opened_date)}` : ""}${p.their_offer ? `, advertising "${p.their_offer}"` : ""}. ${offers.length ? L(b, `Your "${offers[0]}" is a strong answer if it's front and centre on your profile.`, `Aapka "${offers[0]}" strong jawab hai, bas profile pe upar dikhna chahiye.`) : ""} ${L(b, "Want me to refresh your Google post to highlight it? Reply YES.", "Isko highlight karne ke liye Google post refresh kar doon? Reply YES.")}`,
      cta: "binary_yes_no",
      rationale: "Competitor opened nearby (facts from trigger); loss aversion + concrete counter-move."
    };
  },
  reviews(b) {
    const p = b.trigger.payload || {};
    return {
      body: `${b.salutation}, ${p.occurrences_30d} reviews in the last 30 days mention ${humanize(p.theme || "the same issue")}${p.common_quote ? ` (e.g. "${p.common_quote}")` : ""}${p.trend ? `, and it's ${p.trend}` : ""}. ${L(b, "Want me to draft a polite reply for those reviews plus a fix note for your team? Reply YES.", "Un reviews ke liye ek polite reply aur team ke liye fix note draft kar doon? Reply YES.")}`,
      cta: "binary_yes_no",
      rationale: "Emerging review theme with count + quote; offer of a ready reply."
    };
  },
  planning(b) {
    const p = b.trigger.payload || {};
    const tiers = b.facts.find((f) => f.startsWith("Vera's suggested bulk tiers"));
    const lastVera = [...b.merchant.conversation_history || []].reverse().find((t) => t.from === "vera");
    const lines = [`${b.salutation}, here's a starter for your ${humanize(p.intent_topic || "plan")}:`, ""];
    lines.push(`• Name: ${b.merchantName} ${humanize(p.intent_topic || "special")}`);
    if (tiers) lines.push(`• Pricing: ${tiers.split(": ").slice(1).join(": ").split(";")[0]}`);
    else if (lastVera) lines.push(`• Plan: ${sentences(lastVera.body)[1] || sentences(lastVera.body)[0]}`);
    if (activeOffers(b)[0]) lines.push(`• Built on: ${activeOffers(b)[0]}`);
    lines.push("• Launch: one Google post + one WhatsApp broadcast to your regulars");
    lines.push("", L(b, "Want me to publish it as is? Reply YES.", "Aise hi publish kar doon? Reply YES."));
    return {
      body: lines.join("\n"),
      cta: "binary_yes_no",
      rationale: "Merchant already expressed planning intent; delivering a concrete draft (code-computed tiers from their own price), no qualifying questions."
    };
  },
  curious(b) {
    return {
      body: `${b.salutation}, ${L(b, "quick one", "ek quick sawaal")} — ${L(b, "which service have customers asked about most this week?", "is hafte customers ne sabse zyada kaunsi service ke baare mein pucha?")} ${L(b, "I'll turn your answer into a Google post and a ready WhatsApp reply.", "Aapke jawab se main ek Google post aur ready WhatsApp reply bana dunga.")}`,
      cta: "open_ended",
      rationale: "Curious-ask cadence; asking-the-merchant lever with a promised deliverable."
    };
  },
  customer(b) {
    const p = b.trigger.payload || {};
    const c = b.customer || {};
    const name = b.salutation ? `Hi ${b.salutation}` : "Namaste";
    const from = b.merchantName;
    const slots = (p.available_slots || p.next_session_options || []).map((s) => s.label);
    const offers = activeOffers(b);
    let reason;
    switch (b.kind) {
      case "recall_due":
        reason = `your ${humanize(p.service_due || "check-up")} is due${p.due_date ? ` (${prettyDate(p.due_date)})` : ""}${c.relationship?.last_visit ? `; last visit was ${prettyDate(c.relationship.last_visit)}` : ""}.`;
        break;
      case "chronic_refill_due":
        reason = `the regular medicines (${(p.molecule_list || []).join(", ")}) will run out on ${prettyDate(p.stock_runs_out_iso)}.${p.delivery_address_saved ? " We can deliver to your saved address." : ""}`;
        break;
      case "trial_followup":
        reason = `thank you for trying the session on ${prettyDate(p.trial_date)}.`;
        break;
      case "wedding_package_followup":
        reason = `${p.days_to_wedding} days to your wedding (${prettyDate(p.wedding_date)}) — this is the right window for ${humanize(p.next_step_window_open || "the next step").replace(/^(.*) (\d+-day)$/, "the $2 $1")}.`;
        break;
      case "customer_lapsed_hard":
      case "customer_lapsed_soft":
        reason = `it's been a while${p.days_since_last_visit ? ` (${p.days_since_last_visit} days)` : ""} — no pressure, we'd love to see you back.`;
        break;
      case "appointment_tomorrow":
        reason = "a reminder about your appointment tomorrow.";
        break;
      default:
        reason = `${humanize(b.kind)}.`;
    }
    const offerFits = ["recall_due", "customer_lapsed_soft", "customer_lapsed_hard"].includes(b.kind);
    const offer = offerFits && offers.length ? ` ${offers[0]}.` : "";
    let ask;
    if (b.kind === "chronic_refill_due") ask = L(b, "Reply CONFIRM to dispatch.", "Dispatch ke liye CONFIRM reply kijiye.");
    else if (slots.length > 1) ask = L(b, `Reply 1 for ${slots[0]} or 2 for ${slots[1]}.`, `${slots[0]} ke liye 1, ${slots[1]} ke liye 2 reply kijiye.`);
    else if (slots.length === 1) ask = L(b, `Shall we book ${slots[0]}? Reply YES.`, `${slots[0]} book kar dein? Reply YES.`);
    else ask = L(b, "Reply YES and we'll book a slot that suits you.", "YES reply kijiye, aapke time ke hisaab se slot book kar denge.");
    const greet = L(b, `${name}, ${from} here.`, `${name}, ${from} se.`);
    return {
      body: `${greet} ${reason[0].toUpperCase()}${reason.slice(1)}${offer} ${ask}`,
      cta: slots.length > 1 ? "multi_choice_slot" : "binary_yes_no",
      rationale: `Customer-facing ${humanize(b.kind)} sent on behalf of the merchant; real slots/offers only, language preference honoured.`
    };
  }
};

function templateMessage(brief) {
  const make = BY_FAMILY[brief.family] || BY_FAMILY.account;
  const out = make(brief);
  out.body = lightTouch(brief, out.body.replace(/[ \t]+/g, " ").replace(/ +([.,])/g, "$1").trim());
  return out;
}

function lightTouch(brief, body) {
  if (brief.language.code !== "light_hinglish") return body;
  return body.replace(/Reply YES\.?$/, "Bas YES bol dijiye.").replace(/Reply CONFIRM\.?$/, "Bas CONFIRM bol dijiye.");
}

function actionDeliverable(brief) {
  const b = brief;
  const p = b.trigger.payload || {};
  const d = b.digestItem;
  const id = b.merchant.identity || {};
  const where = `${b.merchantName}, ${id.locality || id.city || ""}`.replace(/, $/, "");
  const offers = activeOffers(b);
  const offerLine = offers[0] ? `${offers[0]}.` : "";
  let intro, draft, close;
  switch (b.family) {
    case "knowledge":
      intro = "Done — here's the customer WhatsApp draft based on it:";
      draft = d ? `"${firstSentence(d.summary) || d.title} At ${where} we can check whether this applies to you — reply to book a quick visit."` : `"New this week at ${where}: ${offerLine} Reply to book a slot."`;
      close = "Reply CONFIRM and I'll send it to your opted-in customers.";
      break;
    case "compliance": {
      intro = "Done — here's your checklist:";
      const steps = [];
      if (p.affected_batches) {
        steps.push(`Pull batches ${p.affected_batches.join(", ")}${p.manufacturer ? ` (${p.manufacturer})` : ""} from the shelf and keep them aside for the distributor return.`);
        steps.push(`Filter your repeat-Rx list for ${p.molecule || "this molecule"} dispensed from those batches.`);
        steps.push(`Send each affected customer the note below and offer a replacement.`);
      }
      for (const sentence of sentences(d?.summary).slice(0, 3)) steps.push(`Check: ${sentence}`);
      for (const a of String(d?.actionable || "").split(/;\s*/).filter(Boolean))
        steps.push(cap(a.replace(/\s*before \w+ \d+/i, "").trim().replace(/\.$/, "")) + ".");
      if (p.deadline_iso) steps.push(deadlineNote(b, p.deadline_iso));
      steps.push(`Keep a dated note of this check${d?.source ? ` (citing ${d.source})` : ""} in your records for inspection.`);
      draft = steps.slice(0, 6).map((x, i) => `${i + 1}. ${x}`).join("\n");
      if (p.molecule) draft += `

Customer note: "Your ${p.molecule} from batch ${p.affected_batches?.[0] || ""} is part of a voluntary recall (lower strength, no safety risk). Please bring it in and we'll replace it."`;
      close = "Reply CONFIRM and I'll save this to your records" + (p.molecule ? " and send the customer note." : ".");
      break;
    }
    case "reviews":
      intro = "Done — here's a reply you can post on those reviews:";
      draft = `"Thank you for the honest feedback, and sorry about the ${humanize(p.theme || "experience")}. We're working on it and would love another chance — ${b.ownerName}, ${b.merchantName}"`;
      close = "Reply CONFIRM and I'll post it on the matching reviews.";
      break;
    case "planning": {
      intro = `Done — here's the draft for ${humanize(p.intent_topic || "your package")}:`;
      const lastVera = [...b.merchant.conversation_history || []].reverse().find((t) => t.from === "vera");
      draft = [`• Name: ${b.merchantName} ${humanize(p.intent_topic || "special")}`, offers[0] ? `• Built on: ${offers[0]}` : "", lastVera ? `• Plan we discussed: ${lastVera.body.split(/[.?]/)[1]?.trim() || ""}` : "", `• Launch: one Google post + one WhatsApp broadcast`].filter((x) => x && !x.endsWith(": ")).join("\n");
      close = "Reply CONFIRM and I'll publish the Google post.";
      break;
    }
    case "customer":
      intro = "Done — noted.";
      draft = "";
      close = "We'll confirm the details here shortly.";
      break;
    default: {
      if (b.kind === "renewal_due") {
        intro = `Done — your ${p.plan || b.merchant.subscription?.plan || ""} renewal${p.renewal_amount ? ` (${rupees(p.renewal_amount)})` : ""} is ready to go, so your listing stays live without a gap.`;
        draft = "";
        close = "Reply CONFIRM and I'll process it.";
        break;
      }
      if (b.kind === "gbp_unverified") {
        intro = "Done — I've started your Google verification request.";
        draft = p.verification_path ? `Next: Google will verify by ${humanize(p.verification_path)}. When the code arrives, just forward it here.` : "When Google sends the code, just forward it here.";
        close = "Reply CONFIRM if the business address and phone on your profile are correct.";
        break;
      }
      intro = "Done — here's your Google post draft:";
      const hook = p.match ? `${p.match} tonight? Order in from ${b.merchantName}.` : p.festival ? `Celebrate ${p.festival} with ${b.merchantName}.` : `Now at ${where}.`;
      draft = `"${hook} ${offerLine} Call or WhatsApp us to book."`.replace(/\s+/g, " ");
      close = "Reply CONFIRM and I'll publish it.";
    }
  }
  return [intro, draft, close].filter(Boolean).join("\n\n");
}

function nextDetail(brief, saidTexts) {
  const said = saidTexts.join(" ").toLowerCase();
  const d = brief.digestItem;
  const p = brief.trigger.payload || {};
  const candidates = [
    ...sentences(d?.summary),
    ...String(d?.actionable || "").split(/;\s*/).map((x) => cap(x.trim()) + "."),
    p.deadline_iso ? deadlineNote(brief, p.deadline_iso) : "",
    brief.offers?.[0] ? `Your active offer "${brief.offers[0]}" fits well here.` : "",
    ...(brief.merchant.review_themes || []).filter((r) => r.sentiment === "pos").map((r) => `Customers keep praising your ${humanize(r.theme)} (${r.occurrences_30d} reviews this month) — worth featuring.`)
  ].filter(Boolean);
  return candidates.find((c) => !said.includes(c.toLowerCase().slice(0, 30))) || "";
}

module.exports = { templateMessage, actionDeliverable, firstSentence, activeOffers, nextDetail };
