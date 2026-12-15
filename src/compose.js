const { buildBrief } = require("./facts");
const { COMPOSE_SYSTEM, composeUserPrompt } = require("./prompts");
const { callLLM, parseJSON } = require("./llm");
const { validate } = require("./validator");
const { templateMessage } = require("./templates");
const config = require("./config");
const VALID_CTAS = new Set(["binary_yes_no", "open_ended", "multi_choice_slot", "binary_confirm_cancel", "none"]);

async function compose(ctx, { deadline = Date.now() + config.llmTimeoutMs, avoidBodies = [], now } = {}) {
  const brief = buildBrief(ctx, { now });
  const allowedText = [brief.salutation, brief.merchantName, ...brief.facts].join("\n");
  const checks = {
    allowedText,
    taboos: brief.taboos,
    language: brief.language.code,
    previous: avoidBodies,
    allowSlots: brief.toCustomer,
    name: brief.salutation,
    requireCta: true,
    maxLength: brief.family === "planning" ? 700 : brief.toCustomer ? 520 : 480,
    slots: (ctx.trigger.payload?.available_slots || ctx.trigger.payload?.next_session_options || []).map((s) => s.label)
  };
  let draft = null;
  let fixNotes = [];
  let failure = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const timeLeft = deadline - Date.now();
    if (timeLeft < 1500) break;
    try {
      const raw = await callLLM({
        system: COMPOSE_SYSTEM,
        user: composeUserPrompt(brief, { avoidBodies, fixNotes }),
        timeoutMs: timeLeft - 300
      });
      const out = parseJSON(raw);
      out.body = tidy(ensureName(String(out.body || ""), brief.salutation));
      const problems = validate(out.body, checks);
      if (!problems.length) {
        draft = { ...out, source: "llm" };
        break;
      }
      fixNotes = problems;
      failure = problems.join(" | ");
      log(`compose ${brief.kind}: rejected draft (${failure})`);
    } catch (err) {
      failure = `LLM error: ${err.message}`;
      log(`compose ${brief.kind}: LLM failed (${err.message})`);
      break;
    }
  }
  if (!draft) {
    draft = { ...templateMessage(brief), source: "template" };
    if (process.env.DEBUG_SOURCE === "1") draft.rationale += ` [template because: ${failure || "no time left"}]`;
  }
  const body = String(draft.body).trim();
  const slots = (ctx.trigger.payload?.available_slots || ctx.trigger.payload?.next_session_options || []).length;
  let cta = VALID_CTAS.has(draft.cta) ? draft.cta : "open_ended";
  if (cta === "multi_choice_slot" && slots < 2) cta = "binary_yes_no";
  return {
    body,
    cta,
    send_as: brief.sendAs,
    suppression_key: ctx.trigger.suppression_key || `${ctx.trigger.kind}:${ctx.merchant.merchant_id}`,
    rationale: String(draft.rationale || "").trim() || `Composed for ${ctx.trigger.kind}.`,
    template_name: `${brief.toCustomer ? "merchant" : "vera"}_${ctx.trigger.kind}_v1`,
    template_params: templateParams(brief, body),
    source: draft.source,
    brief
  };
}

function tidy(body) {
  return body.replace(/\b(dropped|drop|fell|down|dipped|dip|decreased)( by)? -(\d)/gi, "$1$2 $3").replace(/\b(up|rose|increased|grew)( by)? \+(\d)/gi, "$1$2 $3").trim();
}

function ensureName(body, name) {
  const first = String(name || "").replace(/^Dr\.?\s*/i, "").split(" ")[0];
  if (!first || !body || body.toLowerCase().includes(first.toLowerCase())) return body;
  return `${name}, ${body[0].toLowerCase()}${body.slice(1)}`;
}

function templateParams(brief, body) {
  const sentences = body.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [body];
  const last = sentences.length > 1 ? sentences.pop().trim() : "";
  return [brief.salutation || brief.merchantName, sentences.join("").trim(), last];
}

function log(msg) {
  if (process.env.QUIET !== "1") console.log(`[compose] ${msg}`);
}

module.exports = { compose };
