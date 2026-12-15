const config = require("./config");

const PROVIDERS = {
  gemini: { kind: "gemini", keyEnv: "GEMINI_API_KEY", model: "gemini-3.5-flash-lite", concurrency: 4, maxTimeoutMs: 8000 },
  groq: { kind: "openai", keyEnv: "GROQ_API_KEY", baseUrl: "https://api.groq.com/openai/v1", model: "openai/gpt-oss-120b", concurrency: 1, maxTimeoutMs: 6000 },
  openrouter: { kind: "openai", keyEnv: "OPENROUTER_API_KEY", baseUrl: "https://openrouter.ai/api/v1", model: "openrouter/free", concurrency: 2, maxTimeoutMs: 6000 },
  cerebras: { kind: "openai", keyEnv: "CEREBRAS_API_KEY", baseUrl: "https://api.cerebras.ai/v1", model: "qwen-3.8-27b", concurrency: 4, maxTimeoutMs: 6000 },
  openai: { kind: "openai", keyEnv: "OPENAI_API_KEY", baseUrl: config.openaiBaseUrl, model: "gpt-5-mini", concurrency: 4, maxTimeoutMs: 15000 },
  anthropic: { kind: "anthropic", keyEnv: "ANTHROPIC_API_KEY", model: "claude-opus-5-5", concurrency: 4, maxTimeoutMs: 15000 }
};

function chain() {
  return config.llmChain.filter((name) => PROVIDERS[name] && process.env[PROVIDERS[name].keyEnv]);
}

function modelFor(name) {
  const own = process.env[`${name.toUpperCase()}_MODEL`];
  if (own) return own;
  if (config.llmModel && config.llmChain.length === 1) return config.llmModel;
  return PROVIDERS[name].model;
}

function modelName() {
  const names = chain();
  return names.length ? names.map((n) => `${n}:${modelFor(n)}`).join(" > ") : "templates-only";
}
const state = {};

function st(name) {
  return state[name] ||= { inFlight: 0, pausedUntil: 0 };
}
const memo = new Map();
let slotWaiters = [];

async function callLLM({ system, user, timeoutMs = config.llmTimeoutMs }) {
  const names = chain();
  if (!names.length) throw new Error("No LLM configured (set LLM_CHAIN or LLM_PROVIDER, plus its API key)");
  const key = `${system}|${user}`;
  if (memo.has(key)) return memo.get(key);
  const deadline = Date.now() + timeoutMs;
  const failed = [];
  while (Date.now() < deadline - 800) {
    const now = Date.now();
    const usable = names.filter((n) => st(n).pausedUntil <= now && !failed.some((f) => f.name === n));
    if (!usable.length) break;
    const name = usable.find((n) => st(n).inFlight < PROVIDERS[n].concurrency);
    if (!name) {
      await waitForSlot(deadline);
      continue;
    }
    const s = st(name);
    s.inFlight++;
    try {
      const limit = Math.min(deadline - Date.now(), PROVIDERS[name].maxTimeoutMs);
      const text = await withTimeout(callProvider(name, { system, user, timeoutMs: limit }), limit);
      memo.set(key, text);
      return text;
    } catch (err) {
      failed.push({ name, message: err.message });
      const pause = isRateLimit(err) ? config.llmPauseMs : isOverloadedOrSlow(err) ? config.llmErrorPauseMs : 0;
      if (pause) {
        s.pausedUntil = Date.now() + pause;
        console.log(`[llm] ${name}: ${err.message.slice(0, 60)} -> pausing it for ${pause / 1000}s`);
      }
    } finally {
      s.inFlight--;
      const waiters = slotWaiters;
      slotWaiters = [];
      waiters.forEach((resolve) => resolve());
    }
  }
  const detail = failed.map((f) => `${f.name}: ${f.message.slice(0, 120)}`).join(" | ");
  throw new Error(detail || "All LLM providers paused or busy");
}

function isRateLimit(err) {
  return err.status === 429 || /\b429\b|rate.?limit|quota|too many requests/i.test(err.message);
}

function isOverloadedOrSlow(err) {
  return err.status >= 500 && err.status < 600 || /timeout|timed out|aborted/i.test(err.message);
}

function waitForSlot(deadline) {
  return new Promise((resolve) => {
    slotWaiters.push(resolve);
    setTimeout(resolve, Math.max(0, Math.min(1000, deadline - Date.now())));
  });
}

function callProvider(name, args) {
  const p = PROVIDERS[name];
  const apiKey = process.env[p.keyEnv];
  const model = modelFor(name);
  if (p.kind === "gemini") return callGemini({ ...args, apiKey, model });
  if (p.kind === "anthropic") return callAnthropic({ ...args, model });
  return callOpenAICompatible({ ...args, apiKey, model, baseUrl: p.baseUrl });
}

async function callGemini({ system, user, timeoutMs, apiKey, model }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const data = await postJSON(
    url,
    { "x-goog-api-key": apiKey },
    {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { temperature: 0, responseMimeType: "application/json" }
    },
    timeoutMs
  );
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  if (!text) throw new Error("Gemini returned no text");
  return text;
}

async function callOpenAICompatible({ system, user, timeoutMs, apiKey, model, baseUrl }) {
  const data = await postJSON(
    `${baseUrl}/chat/completions`,
    { Authorization: `Bearer ${apiKey}` },
    {
      model,
      temperature: 0,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user }
      ],
      response_format: { type: "json_object" }
    },
    timeoutMs
  );
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("No text in response");
  return text;
}
let _anthropic;

async function callAnthropic({ system, user, timeoutMs, model }) {
  if (!_anthropic) {
    const Anthropic = require("@anthropic-ai/sdk");
    _anthropic = new Anthropic();
  }
  const response = await _anthropic.beta.messages.create(
    {
      model,
      max_tokens: 2000,
      system,
      messages: [{ role: "user", content: user }],
      output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default"
    },
    { timeout: timeoutMs, maxRetries: 0 }
  );
  if (response.stop_reason === "refusal") throw new Error("Claude declined the request");
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  if (!text) throw new Error("Claude returned no text");
  return text;
}

async function postJSON(url, headers, body, timeoutMs) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function parseJSON(text) {
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(text.slice(start, end + 1));
    throw new Error("No JSON object in LLM reply");
  }
}

module.exports = { callLLM, parseJSON, modelName, PROVIDERS };
