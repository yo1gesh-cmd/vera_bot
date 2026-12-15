try {
  process.loadEnvFile(require("path").join(__dirname, "..", ".env"));
} catch (_) {
}
const env = process.env;

module.exports = {
  port: Number(env.PORT || 8080),
  llmChain: (env.LLM_CHAIN || env.LLM_PROVIDER || "gemini").toLowerCase().split(",").map((s) => s.trim()).filter((s) => s && s !== "none"),
  llmModel: env.LLM_MODEL || "",
  llmTimeoutMs: Number(env.LLM_TIMEOUT_MS || 12000),
  llmPauseMs: Number(env.LLM_PAUSE_MS || 60000),
  llmErrorPauseMs: Number(env.LLM_ERROR_PAUSE_MS || 30000),
  openaiBaseUrl: env.OPENAI_BASE_URL || "https://api.openai.com/v1",
  tickBudgetMs: Number(env.TICK_BUDGET_MS || 11000),
  replyBudgetMs: Number(env.REPLY_BUDGET_MS || 11000),
  maxActionsPerTick: 20,
  metadata: {
    team_name: env.TEAM_NAME || "Team Vera",
    team_members: (env.TEAM_MEMBERS || "").split(",").map((s) => s.trim()).filter(Boolean),
    contact_email: env.CONTACT_EMAIL || "",
    version: "1.0.0",
    approach: "Code-side fact selection per trigger kind -> LLM writes only from a curated fact sheet -> validator (grounded numbers, single CTA, taboos, language) with one retry and a deterministic template fallback. Rule-first reply state machine (auto-reply, intent, opt-out, hostile, off-topic)."
  }
};
