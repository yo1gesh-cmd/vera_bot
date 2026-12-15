# Vera Bot

Merchant WhatsApp assistant for the magicpin AI challenge.

## Setup

```
npm install
cp .env.example .env
npm start
```

Requires Node 18 or later. The server listens on `PORT` (default 8080).

## Configuration

| Variable | Purpose |
|---|---|
| `LLM_CHAIN` | Providers tried in order: `gemini`, `groq`, `openrouter`, `cerebras`, `openai`, `anthropic` |
| `LLM_PROVIDER` | Single provider instead of a chain. `none` uses templates only |
| `*_API_KEY` | Key for each provider in use |
| `*_MODEL` | Optional model override per provider |
| `LLM_PAUSE_MS` | Pause for a provider after a rate limit |
| `LLM_ERROR_PAUSE_MS` | Pause for a provider after a server error or timeout |
| `TICK_BUDGET_MS`, `REPLY_BUDGET_MS`, `LLM_TIMEOUT_MS` | Time budgets |
| `TEAM_NAME`, `TEAM_MEMBERS`, `CONTACT_EMAIL` | Returned by `/v1/metadata` |

## Endpoints

| Method | Path |
|---|---|
| POST | `/v1/context` |
| POST | `/v1/tick` |
| POST | `/v1/reply` |
| GET | `/v1/healthz` |
| GET | `/v1/metadata` |
| POST | `/v1/teardown` |

## Test

```
npm run smoke -- <dataset-dir> http://localhost:8080
```

## Deploy

Any Node host works. Build command `npm install`, start command `npm start`.
