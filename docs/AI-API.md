# WYK Maths AI Gateway (\`/ai\`)

A separate, authenticated, DeepSeek-compatible API surface hosted by this project.

## Base URL

\`\`\`text
https://moj.wyk.edu.hk/ai
\`\`\`

Use this as the harness / OpenAI client \`baseURL\`, and enter the gateway access key as the API key. The gateway appends the official DeepSeek path to the base URL:

| Client request | Forwarded upstream |
|---|---|
| \`POST /ai/chat/completions\` | \`POST https://api.deepseek.com/chat/completions\` |
| \`POST /ai/v1/chat/completions\` | \`POST https://api.deepseek.com/v1/chat/completions\` |
| \`POST /ai/beta/completions\` | \`POST https://api.deepseek.com/beta/completions\` |
| \`GET /ai/models\` | \`GET https://api.deepseek.com/models\` |
| \`GET /ai/user/balance\` | \`GET https://api.deepseek.com/user/balance\` |

All methods, paths, query strings and response status codes are passed through. Upstream response headers and body bytes are returned to the client. The upstream host is fixed by server configuration, so the path cannot redirect requests to another host.

## Authentication

Clients authenticate to this gateway with the key stored in the server environment variable:

\`\`\`text
WYK_MATHS_API
\`\`\`

Send it exactly as a DeepSeek/OpenAI client would send an API key:

\`\`\`http
Authorization: Bearer <WYK_MATHS_API>
\`\`\`

\`x-api-key\` is also accepted. The gateway compares keys in constant time. Missing or incorrect keys receive HTTP 401 with an OpenAI-style \`error\` object and never reach DeepSeek.

The gateway itself calls DeepSeek with the server-only \`DEEPSEEK_API_KEY\`. That upstream key is never forwarded to clients. Relevant environment variables:

\`\`\`dotenv
WYK_MATHS_API=<gateway key generated for clients>
DEEPSEEK_API_KEY=<official DeepSeek key>
DEEPSEEK_API_BASE=https://api.deepseek.com
\`\`\`

The generated gateway key is stored locally in the ignored env file, not in this document or source control. Add the same \`WYK_MATHS_API\` value to the Vercel production environment (and restart/deploy after changing env).

## Example

\`\`\`bash
curl https://moj.wyk.edu.hk/ai/chat/completions \
  -H "Authorization: Bearer $WYK_MATHS_API" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "deepseek-flash",
    "messages": [{"role":"user","content":"Reply with exactly: OK"}],
    "stream": false
  }'
\`\`\`

The upstream API chooses which model IDs are valid. The gateway does not rename models or alter messages, tools, temperature, reasoning options, or the JSON response.

## Streaming

For streaming chat requests (\`"stream": true\`), the gateway relays Server-Sent Events byte-for-byte as they arrive. It forces the upstream option \`stream_options.include_usage = true\` on \`chat/completions\` requests so that the final official-format usage chunk is present and can be metered. The client still receives normal \`data: ...\` chunks and the final \`data: [DONE]\`.

## Usage accounting

All metered AI usage is accumulated in MongoDB in one metadata document:

\`\`\`text
database:    MONGODB_DB (default wyk_math)
collection:  metadata
_id:         "aiProxyUsage"
\`\`\`

Every completed upstream response updates that document with a single atomic MongoDB \`$inc\` + upsert. There is no read-modify-write, so concurrent requests cannot lose token counts.

\`\`\`js
{
  requests: 1,
  httpErrors: 0,
  promptTokens: 40,       // token in  (usage.prompt_tokens)
  completionTokens: 9,    // token out (usage.completion_tokens)
  totalTokens: 49,
  cacheHitTokens: 32,     // prompt cache hit
  cacheMissTokens: 8,     // prompt cache miss
  meteredResponses: 1,
  responsesWithoutUsage: 0
}
\`\`\`

Field details:

| Metadata field | Meaning |
|---|---|
| \`requests\` | Upstream responses handled by the gateway |
| \`httpErrors\` | Upstream responses with HTTP status >= 400 |
| \`promptTokens\` | Input tokens (\`prompt_tokens\`) |
| \`completionTokens\` | Output tokens (\`completion_tokens\`, includes reasoning tokens when reported in completion usage) |
| \`totalTokens\` | \`total_tokens\` (or input + output if omitted) |
| \`cacheHitTokens\` | \`prompt_cache_hit_tokens\` / \`prompt_tokens_details.cached_tokens\` |
| \`cacheMissTokens\` | \`prompt_cache_miss_tokens\`, or \`prompt_tokens - cacheHitTokens\` if omitted |
| \`meteredResponses\` | Responses that contained a usage object |
| \`responsesWithoutUsage\` | Expected usage on a successful completion endpoint but none was returned |
| \`updatedAt\` | Last atomic write time |
| \`createdAt\` | First write time |
| \`lastDurationMs\` | Upstream request duration of the latest response |

Non-stream JSON responses are parsed for \`usage\`. SSE streams are parsed incrementally while being relayed to the client; the gateway waits for the atomic database update before closing the response. If a client disconnects during a stream, the gateway continues draining upstream to capture usage and account for the request. Error responses without a usage object still increment \`requests\` and \`httpErrors\`, but add zero tokens. Non-completion utility endpoints such as \`/models\` increment only request counters.

## Errors and limits

- Invalid/missing gateway key: \`401\` OpenAI-compatible error JSON.
- Missing server configuration: \`503\`, without exposing secrets.
- Upstream HTTP errors: status and body returned transparently.
- Network failure before upstream response: \`502\` with OpenAI-style error JSON and a failed request counter.
- Vercel function: \`api/ai.js\`, \`maxDuration: 300\` seconds.
- Local development: \`tools/serve.mjs\` mounts the same handler at \`/ai\`.

## Implementation

- \`api/ai.js\` — HTTP proxy, authentication, request forwarding, streaming relay, metering hooks.
- \`lib/ai-proxy.js\` — usage normalisation, SSE usage tracker, atomic metadata accumulator.
- \`vercel.json\` — \`/ai\` and \`/ai/:path*\` rewrites and function duration.
- \`tests/ai-proxy.test.mjs\` — unit coverage for usage normalisation, split SSE chunks, atomic \`$inc\`, routing/auth contract.
