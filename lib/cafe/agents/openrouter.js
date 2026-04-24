/**
 * OpenRouter client with per-agent message memory and global rate limiting.
 *
 * Free OpenRouter models cap at ~20 requests/minute. We enforce a conservative
 * global cap here so any caller can fire without thinking about it, plus retry
 * once with backoff when the provider still returns 429.
 */

/**
 * @typedef {Object} ChatMessage
 * @property {"system" | "user" | "assistant"} role
 * @property {string} content
 */

/**
 * @typedef {Object} AgentMemory
 * @property {string} systemPrompt
 * @property {ChatMessage[]} messages
 * @property {number} maxTurns
 */

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

/**
 * Very cheap paid OpenRouter model that reliably follows JSON instructions.
 * Paid tier gets ~60+ rpm (vs free's ~10-20), so the sim can breathe.
 * Override via OPEN_ROUTER_MODEL env var or --model flag.
 */
export const DEFAULT_MODEL = "meta-llama/llama-3.1-8b-instruct";

/* ------------------------------------------------------------------ */
/* Global throttle: token bucket + max concurrency                     */
/* ------------------------------------------------------------------ */

const RPM_CAP = Number(process.env.OPEN_ROUTER_RPM) || 50;
const MAX_CONCURRENT = 3;

/** Timestamps of requests that counted against the cap, in ms. */
const requestTimes = [];
let inFlight = 0;

async function acquireSlot() {
  while (true) {
    const now = Date.now();
    while (requestTimes.length && now - requestTimes[0] > 60_000) requestTimes.shift();
    if (inFlight < MAX_CONCURRENT && requestTimes.length < RPM_CAP) {
      inFlight += 1;
      requestTimes.push(now);
      return;
    }
    // Wait until either a slot frees up or the oldest request ages out.
    let waitMs = 200;
    if (requestTimes.length >= RPM_CAP) {
      waitMs = Math.max(150, 60_000 - (now - requestTimes[0]) + 50);
    }
    await sleep(waitMs);
  }
}

function releaseSlot() {
  inFlight = Math.max(0, inFlight - 1);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/* ------------------------------------------------------------------ */
/* Memory                                                              */
/* ------------------------------------------------------------------ */

/**
 * @param {string} systemPrompt
 * @param {number} [maxTurns]
 * @returns {AgentMemory}
 */
export function createMemory(systemPrompt, maxTurns = 40) {
  return { systemPrompt, messages: [], maxTurns };
}

/** @param {AgentMemory} mem */
function trim(mem) {
  if (mem.messages.length > mem.maxTurns) {
    mem.messages = mem.messages.slice(-mem.maxTurns);
  }
  return mem;
}

/**
 * @typedef {Object} DecideArgs
 * @property {AgentMemory} memory
 * @property {string} userMessage
 * @property {string} [model]
 * @property {number} [temperature]
 * @property {number} [maxTokens]
 * @property {AbortSignal} [signal]
 * @property {boolean} [forceJsonMode]
 */

/**
 * Ask the LLM for a single structured JSON decision and append both sides to memory.
 * Respects global throttling and retries once on a 429.
 * @param {DecideArgs} args
 * @returns {Promise<{json: any, raw: string}>}
 */
export async function decide({
  memory,
  userMessage,
  model = process.env.OPEN_ROUTER_MODEL || DEFAULT_MODEL,
  temperature = 0.7,
  maxTokens = 300,
  signal,
  forceJsonMode = false,
}) {
  const apiKey = process.env.OPEN_ROUTER_API || process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("OPEN_ROUTER_API env var is not set");

  /** @type {Record<string, unknown>} */
  const body = {
    model,
    messages: [
      { role: "system", content: memory.systemPrompt },
      ...memory.messages,
      { role: "user", content: userMessage },
    ],
    temperature,
    max_tokens: maxTokens,
    reasoning: { effort: "low", exclude: true },
  };
  if (forceJsonMode) body.response_format = { type: "json_object" };

  await acquireSlot();
  let raw = "";
  try {
    raw = await sendWithRetry(apiKey, body, signal);
  } finally {
    releaseSlot();
  }

  const parsed = extractJson(raw);

  memory.messages.push({ role: "user", content: userMessage });
  memory.messages.push({ role: "assistant", content: raw });
  trim(memory);

  return { json: parsed, raw };
}

/**
 * @param {string} apiKey
 * @param {Record<string, unknown>} body
 * @param {AbortSignal | undefined} signal
 */
async function sendWithRetry(apiKey, body, signal) {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://stonemill-model.local",
        "X-Title": "Stonemill Cafe Sim",
      },
      body: JSON.stringify(body),
      signal,
    });

    if (res.ok) {
      const data = await res.json();
      return data?.choices?.[0]?.message?.content ?? "";
    }

    if (res.status === 429 && attempt < maxAttempts) {
      const retryAfter = Number(res.headers.get("Retry-After"));
      const waitSec = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : attempt * 5;
      await sleep(waitSec * 1000);
      continue;
    }

    if ((res.status >= 500 || res.status === 408) && attempt < maxAttempts) {
      await sleep(attempt * 1500);
      continue;
    }

    const text = await res.text();
    throw new Error(`OpenRouter ${res.status}: ${text.slice(0, 200)}`);
  }
  throw new Error("OpenRouter: retries exhausted");
}

/* ------------------------------------------------------------------ */
/* JSON extraction                                                     */
/* ------------------------------------------------------------------ */

function extractJson(raw) {
  if (!raw || typeof raw !== "string") return { action: "wait", _parseFailed: true };
  const trimmed = raw.trim();
  if (!trimmed) return { action: "wait", _parseFailed: true };

  try { return JSON.parse(trimmed); } catch {}

  const fenceMatch = trimmed.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/);
  if (fenceMatch) {
    try { return JSON.parse(fenceMatch[1]); } catch {}
  }

  const start = trimmed.indexOf("{");
  if (start >= 0) {
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          const candidate = trimmed.slice(start, i + 1);
          try { return JSON.parse(candidate); } catch { break; }
        }
      }
    }
  }
  return { action: "wait", _parseFailed: true };
}

/**
 * @param {AgentMemory} memory
 * @param {string} text
 */
export function recordOutcome(memory, text) {
  if (!memory.messages.length) return;
  const last = memory.messages[memory.messages.length - 1];
  if (last.role === "assistant") {
    memory.messages.push({ role: "user", content: `Observation: ${text}` });
    trim(memory);
  }
}
