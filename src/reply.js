const store = require("./store");
const { buildBrief } = require("./facts");
const { REPLY_SYSTEM, replyUserPrompt } = require("./prompts");
const { callLLM, parseJSON } = require("./llm");
const { validate } = require("./validator");
const { normaliseText } = require("./format");
const { actionDeliverable, nextDetail } = require("./templates");
const config = require("./config");

const PATTERNS = {
  optOut: [
    /\bstop\b/,
    /not interested/,
    /unsubscribe/,
    /don'?t (message|text|contact|send)/,
    /do not (message|text|contact|send)/,
    /leave me alone/,
    /remove (me|my number)/,
    /band karo/,
    /mat bhej/,
    /nahi chahiye/,
    /\bno thanks\b/,
    /never message/
  ],
  autoReply: [
    /thank(s| you) for (contacting|reaching|your message|messaging)/,
    /will (get back|respond|reply) (to you )?(shortly|soon|asap)/,
    /our team will/,
    /automated (assistant|message|reply|response)/,
    /auto[- ]?reply/,
    /business hours/,
    /we are (currently )?(closed|unavailable)/,
    /aapki jaankari ke liye/,
    /hamari team tak/,
    /out of office/,
    /currently away/
  ],
  hostile: [
    /useless/,
    /\bspam\b/,
    /bothering/,
    /waste of (my )?time/,
    /\bidiot/,
    /stupid/,
    /nonsense/,
    /bakwas/,
    /pagal/,
    /shut up/,
    /fraud/,
    /scam/,
    /annoying/
  ],
  later: [/\blater\b/, /\bbusy\b/, /baad mein/, /\bkal\b/, /tomorrow/, /not now/, /call me/, /in a meeting/, /abhi nahi/],
  commit: [
    /\byes\b/,
    /\byeah\b/,
    /\byep\b/,
    /\bok(ay)?\b/,
    /\bsure\b/,
    /let'?s do/,
    /lets do/,
    /go ahead/,
    /do it/,
    /please do/,
    /sounds good/,
    /\bconfirm/,
    /\bhaan\b/,
    /\bha\b/,
    /\bkar (do|dijiye|dena)\b/,
    /\bjoin\b/,
    /\bproceed\b/,
    /\bsend (it|me|the)\b/,
    /\bdone\b/,
    /\bchalo\b/,
    /\bthik hai\b/,
    /\btheek hai\b/
  ],
  offTopic: [/\bgst\b/, /\bincome tax\b/, /\bitr\b/, /\btax filing\b/, /\bloan\b/, /\binsurance\b/, /\bvisa\b/, /\bpassport\b/, /\baccountant\b/, /\bcricket score\b/, /\bweather\b/, /\bhomework\b/],
  question: [/\?/, /^(what|how|why|when|where|which|who|can|could|is|are|do|does|kya|kaise|kab|kitna|kaun)\b/]
};

function matches(list, text) {
  return list.some((re) => re.test(text));
}

function classify(message, conv) {
  const text = String(message || "").toLowerCase().trim();
  const norm = normaliseText(message);
  const longEnough = norm.length >= 25;
  const seenCount = longEnough ? merchantInboundCount(conv.merchantId, norm) : 0;
  const repeatedInConv = longEnough && conv.history.filter((t) => t.from === "them" && normaliseText(t.text) === norm).length >= 1;
  if (matches(PATTERNS.autoReply, text) || seenCount >= 2 || repeatedInConv) return "auto_reply";
  if (matches(PATTERNS.optOut, text)) return "opt_out";
  if (matches(PATTERNS.hostile, text)) return "hostile";
  if (matches(PATTERNS.offTopic, text)) return "off_topic";
  if (matches(PATTERNS.later, text) && !matches(PATTERNS.commit, text)) return "later";
  if (matches(PATTERNS.commit, text) && text.length < 160) return "commit";
  if (matches(PATTERNS.question, text)) return "question";
  return "engaged";
}

function recordInbound(merchantId, message) {
  const norm = normaliseText(message);
  if (!store.inboundByMerchant.has(merchantId)) store.inboundByMerchant.set(merchantId, new Map());
  const m = store.inboundByMerchant.get(merchantId);
  m.set(norm, (m.get(norm) || 0) + 1);
}

function merchantInboundCount(merchantId, norm) {
  return store.inboundByMerchant.get(merchantId)?.get(norm) || 0;
}

function detectLanguage(message) {
  if (/[ऀ-ॿ]/.test(message)) return "hindi";
  const words = new Set(normaliseText(message).split(" "));
  const markers = ["hai", "hain", "aap", "kar", "karo", "nahi", "haan", "kya", "mein", "ke", "ki", "ka", "ko", "bhi", "abhi", "chahiye", "theek", "thik", "bhai", "ji", "kal", "dijiye", "bhejo"];
  return markers.filter((w) => words.has(w)).length >= 2 ? "hinglish" : "english";
}

async function handleReply(req) {
  const started = Date.now();
  const conv = getOrCreateConversation(req);
  const message = String(req.message || "");
  if (conv.ended) return end(conv, "Conversation already closed; not sending anything further.");
  const kind = classify(message, conv);
  recordInbound(conv.merchantId, message);
  conv.history.push({ from: "them", text: message });
  const lang = detectLanguage(message);
  const brief = briefFor(conv, req.received_at);
  const isCustomer = req.from_role === "customer" || Boolean(conv.customerId);
  switch (kind) {
    case "opt_out":
      if (!isCustomer) store.optedOutMerchants.add(conv.merchantId);
      return end(conv, "Merchant explicitly opted out; closing the conversation and suppressing further proactive messages to them.");
    case "auto_reply": {
      conv.autoReplies += 1;
      const n = Math.max(conv.autoReplies, merchantInboundCount(conv.merchantId, normaliseText(message)));
      if (n <= 1) {
        return send(conv, {
          body: pick(
            lang,
            "Looks like an auto-reply 🙂 When the owner sees this, just reply YES and I'll take it from there.",
            "Lagta hai yeh auto-reply hai 🙂 Owner dekhein toh bas YES reply kar dijiye, baaki main sambhal lunga."
          ),
          cta: "binary_yes_no",
          rationale: "Detected a WhatsApp Business canned auto-reply; one short note for the owner, no further pitching."
        });
      }
      if (n === 2) {
        return { action: "wait", wait_seconds: 86400, rationale: "Same canned auto-reply again: owner is not at the phone. Backing off 24h instead of burning turns." };
      }
      return end(conv, `Auto-reply received ${n} times with no human response; closing gracefully.`);
    }
    case "hostile":
      conv.hostile += 1;
      if (conv.hostile >= 2) {
        store.optedOutMerchants.add(conv.merchantId);
        return end(conv, "Merchant frustrated twice; exiting and suppressing further messages.");
      }
      return send(conv, {
        body: pick(
          lang,
          "Sorry for the bother — I won't push. If you'd rather not get these, say STOP and I'll stop right away. Otherwise I'm here whenever you want help with your listing. 🙏",
          "Maaf kijiye, pareshaan karne ka irada nahi tha. Agar messages nahi chahiye toh STOP likh dijiye, turant band kar dunga. Warna jab bhi listing mein help chahiye, main yahin hoon. 🙏"
        ),
        cta: "none",
        rationale: "Merchant annoyed but did not opt out; short apology, explicit opt-out path, no pitching."
      });
    case "later": {
      const tomorrow = /tomorrow|\bkal\b/.test(message.toLowerCase());
      return { action: "wait", wait_seconds: tomorrow ? 86400 : 3600, rationale: `Merchant asked for time (${tomorrow ? "tomorrow" : "busy now"}); backing off instead of pushing.` };
    }
    default: {
      const booking = isCustomer && slotChoice(message, brief);
      if (booking) {
        return send(conv, {
          body: pick(
            lang,
            `Done — you're booked for ${booking}. We'll send a reminder the day before. See you then!`,
            `Ho gaya — aapka slot ${booking} ke liye book hai. Ek din pehle reminder bhej denge. Milte hain!`
          ),
          cta: "none",
          rationale: `Customer picked a slot; confirming ${booking} exactly as offered.`
        });
      }
      if (!isCustomer && kind === "commit" && conv.stage === "delivered") {
        conv.stage = "done";
        return send(conv, {
          body: pick(
            lang,
            `Done ✅ All set on my side. I'll follow up with how it's going in a few days — nothing more needed from you.`,
            `Ho gaya ✅ Mere taraf se sab set hai. Kuch dinon mein update bhejta hoon — aapko kuch aur karne ki zaroorat nahi.`
          ),
          cta: "none",
          rationale: "Merchant confirmed the delivered draft; executing and closing the loop without new asks."
        });
      }
      const mode = isCustomer ? "customer" : kind === "commit" ? "action" : kind === "off_topic" ? "off_topic" : kind === "question" ? "question" : "engaged";
      if (mode === "action") conv.stage = "delivered";
      if (mode === "off_topic" || mode === "question" && isCommonQuestion(message)) {
        return send(conv, templateReply({ conv, brief, mode, lang }));
      }
      const deadline = started + config.replyBudgetMs;
      const draft = await writeReply({ conv, brief, message, mode, lang, deadline });
      return send(conv, draft);
    }
  }
}

async function writeReply({ conv, brief, message, mode, lang, deadline }) {
  const allowedText = [...brief?.facts || [], ...conv.history.map((t2) => t2.text)].join("\n");
  const checks = {
    allowedText,
    taboos: brief?.taboos || [],
    language: lang,
    previous: conv.botBodies,
    mode: mode === "action" ? "action" : "reply",
    allowSlots: mode === "customer"
  };
  let fixNotes = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const timeLeft = deadline - Date.now();
    if (timeLeft < 1500) break;
    try {
      const raw = await callLLM({
        system: REPLY_SYSTEM,
        user: replyUserPrompt({ brief, history: conv.history.slice(0, -1), latest: message, mode, avoidBodies: conv.botBodies, fixNotes }),
        timeoutMs: timeLeft - 300
      });
      const out = parseJSON(raw);
      const problems = validate(out.body, checks);
      if (!problems.length) return { body: out.body, cta: out.cta || "open_ended", rationale: out.rationale || `Reply in ${mode} mode.` };
      fixNotes = problems;
      console.log(`[reply] ${mode}: rejected draft (${problems.join(" | ")})`);
    } catch (err) {
      fixNotes = [`LLM error: ${err.message}`];
      console.log(`[reply] LLM failed (${err.message}); using template`);
      break;
    }
  }
  const t = templateReply({ conv, brief, mode, lang });
  if (process.env.DEBUG_SOURCE === "1") t.rationale += ` [template because: ${fixNotes.join(" | ") || "no time left"}]`;
  return t;
}

function templateReply({ conv, brief, mode, lang }) {
  const topic = brief?.topic || "your Google listing";
  const last = conv.history[conv.history.length - 1]?.text.toLowerCase() || "";
  let body;
  let cta = "binary_yes_no";
  if (mode === "action") {
    body = brief ? actionDeliverable(brief) : "Done — here's the plan: I'll draft one Google post with your best-selling service and price, and share it here first. Reply CONFIRM and I'll publish it.";
    cta = "binary_confirm_cancel";
  } else if (mode === "off_topic") {
    body = pick(
      lang,
      `That one's outside what I can help with — your CA is the right person for it. Coming back to ${topic}: shall I go ahead? Reply YES.`,
      `Yeh mere scope ke bahar hai — iske liye aapke CA sahi rahenge. Wapas ${topic} par: aage badhoon? Reply YES.`
    );
  } else if (mode === "question") {
    body = answerCommonQuestion(last, topic, lang);
  } else if (mode === "customer") {
    body = pick(
      lang,
      "Thank you! We've noted that and will confirm your slot shortly. Reply here if you need a different time.",
      "Shukriya! Humne note kar liya hai, slot jaldi confirm karte hain. Koi aur time chahiye toh yahin reply kijiye."
    );
    cta = "none";
  } else {
    const detail = brief ? nextDetail(brief, conv.history.map((t) => t.text)) : "";
    body = pick(
      lang,
      `${detail ? `One more detail: ${detail} ` : ""}I can prepare ${topic} for you — I do the work, you just approve. Shall I go ahead? Reply YES.`,
      `${detail ? `Ek aur baat: ${detail} ` : ""}${topic} main ready kar deta hoon — kaam main karunga, aap bas approve kijiye. Aage badhoon? Reply YES.`
    );
  }
  if (conv.botBodies.includes(body)) body = body.replace(/Reply (YES|CONFIRM)/, "Just reply $1");
  return { body, cta, rationale: `Template reply in ${mode} mode (LLM unavailable or draft rejected); stays on ${topic}.` };
}
const COMMON_QUESTION = /how long|kitna time|time lagega|how much time|kab tak|when will|cost|price|charge|paisa|fee|kitne ka|free\b|safe|risk|guarantee|trust/;

function isCommonQuestion(message) {
  return COMMON_QUESTION.test(String(message).toLowerCase());
}

function answerCommonQuestion(q, topic, lang) {
  if (/how long|kitna time|time lagega|how much time|kab tak|when will/.test(q))
    return pick(
      lang,
      `About 10 minutes on my side — I'll share the draft here and you just approve it. Shall I start on ${topic}? Reply YES.`,
      `Mere taraf se bas 10 minute — draft yahin bhejunga, aap sirf approve kijiye. ${topic} shuru karoon? Reply YES.`
    );
  if (/cost|price|charge|paisa|fee|kitne ka|free\b/.test(q))
    return pick(
      lang,
      `Drafting it costs you nothing extra from my side — you only approve what goes out. Shall I start on ${topic}? Reply YES.`,
      `Draft banane ka koi extra charge nahi hai — jo jayega woh aap approve karenge. ${topic} shuru karoon? Reply YES.`
    );
  if (/safe|risk|sure|guarantee|trust/.test(q))
    return pick(
      lang,
      `Nothing goes live without your OK — you'll see the exact draft first. Shall I prepare ${topic}? Reply YES.`,
      `Aapke OK ke bina kuch live nahi hoga — pehle exact draft dikhaunga. ${topic} ready karoon? Reply YES.`
    );
  return pick(
    lang,
    `Good question — I'll put the full details in the draft for ${topic}, so you can check everything before anything goes live. Shall I go ahead? Reply YES.`,
    `Accha sawaal — ${topic} ke draft mein saari details hongi, live hone se pehle aap sab check kar lenge. Aage badhoon? Reply YES.`
  );
}

function slotChoice(message, brief) {
  const p = brief?.trigger?.payload || {};
  const slots = (p.available_slots || p.next_session_options || []).map((s) => s.label);
  if (!slots.length) return null;
  const text = message.trim().toLowerCase();
  const n = text.match(/^(?:option\s*)?(\d)\b/);
  if (n && slots[Number(n[1]) - 1]) return slots[Number(n[1]) - 1];
  if (slots.length === 1 && matches(PATTERNS.commit, text)) return slots[0];
  return slots.find((s) => text.includes(s.toLowerCase().split(",")[0])) || null;
}

function getOrCreateConversation(req) {
  let conv = store.conversations.get(req.conversation_id);
  if (!conv) {
    conv = {
      id: req.conversation_id,
      merchantId: req.merchant_id || null,
      customerId: req.customer_id || null,
      triggerId: null,
      history: [],
      botBodies: [],
      autoReplies: 0,
      hostile: 0,
      stage: "pitch",
      ended: false
    };
    store.conversations.set(req.conversation_id, conv);
  }
  return conv;
}

function briefFor(conv, now) {
  const bundle = conv.triggerId ? store.bundleForTrigger(conv.triggerId) : null;
  if (bundle) return buildBrief(bundle, { now });
  const merchant = store.getContext("merchant", conv.merchantId);
  const category = merchant && store.getContext("category", merchant.category_slug);
  if (!merchant || !category) return null;
  const customer = conv.customerId ? store.getContext("customer", conv.customerId) : null;
  const trigger = { kind: "dormant_with_vera", scope: customer ? "customer" : "merchant", payload: {}, urgency: 1 };
  return buildBrief({ category, merchant, trigger, customer }, { now });
}

function send(conv, { body, cta, rationale }) {
  let text = String(body || "").trim();
  if (!text) text = "Noted — I'll take it from here. Reply YES whenever you want me to go ahead.";
  if (conv.botBodies.some((b) => normaliseText(b) === normaliseText(text))) text += " (Just say the word.)";
  conv.history.push({ from: "bot", text });
  conv.botBodies.push(text);
  return { action: "send", body: text, cta: cta || "open_ended", rationale };
}

function end(conv, rationale) {
  conv.ended = true;
  return { action: "end", rationale };
}

function pick(lang, english, hinglish) {
  return lang === "english" ? english : hinglish;
}

module.exports = { handleReply, classify, detectLanguage };
