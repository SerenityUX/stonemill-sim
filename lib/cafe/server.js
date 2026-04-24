/**
 * Server-side singleton cafe that keeps ticking in the background while the
 * Next.js process is alive. API routes pull the latest rendered frame from here.
 */

import { createCafeState } from "./state.js";
import { tickOnce } from "./simulation.js";
import { renderToPlainString, renderToString } from "./tui.js";
import { DEFAULT_MODEL } from "./agents/openrouter.js";

const SIM_OPTS = {
  spawnEveryTicks: 4,
  spawnChance: 0.6,
  maxActiveCustomers: 6,
  // One agent acts per tick; manager acts on this interval instead.
  managerEveryTicks: 15,
  dry: false,
};

const PAUSE_BETWEEN_TICKS_MS = 500;
const PAUSED_POLL_MS = 200;

/** @typedef {import("./state.js").CafeState} CafeState */

/**
 * @typedef {Object} Runtime
 * @property {CafeState} cafe
 * @property {string} model
 * @property {boolean} heartbeatRunning
 * @property {boolean} paused
 * @property {string | null} lastError
 * @property {number} lastTickAt
 * @property {string} plainFrame
 * @property {string} ansiFrame
 */

// Next.js dev reloads individual modules, which would otherwise orphan the old
// runtime (heartbeat ticks a dead cafe; pause/reset hit a fresh-but-dormant one).
// Keep the singleton on globalThis so all reloads share the same runtime.
const G = /** @type {any} */ (globalThis);
if (!G.__stonemillCafeRuntime) G.__stonemillCafeRuntime = { rt: null };
/** @returns {Runtime | null} */
function slot() { return G.__stonemillCafeRuntime.rt; }
/** @param {Runtime | null} rt */
function setSlot(rt) { G.__stonemillCafeRuntime.rt = rt; }

function currentModel() {
  return process.env.OPEN_ROUTER_MODEL || DEFAULT_MODEL;
}

function freshRuntime() {
  const cafe = createCafeState();
  const model = currentModel();
  return {
    cafe,
    model,
    heartbeatRunning: false,
    paused: false,
    lastError: null,
    lastTickAt: 0,
    plainFrame: renderToPlainString(cafe, { model, status: "starting" }),
    ansiFrame: renderToString(cafe, { model, status: "starting" }),
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * @param {Runtime} rt
 * @param {string} status
 */
function refreshFrames(rt, status) {
  const opts = { model: rt.model, status };
  rt.plainFrame = renderToPlainString(rt.cafe, opts);
  rt.ansiFrame = renderToString(rt.cafe, opts);
}

/**
 * @param {Runtime} rt
 */
function statusString(rt) {
  if (rt.lastError) return `err: ${rt.lastError}`;
  if (rt.paused) return "paused";
  return "running";
}

/**
 * @param {Runtime} rt
 */
async function heartbeat(rt) {
  if (rt.heartbeatRunning) return;
  rt.heartbeatRunning = true;
  try {
    while (rt === slot()) {
      if (rt.paused) {
        refreshFrames(rt, statusString(rt));
        await sleep(PAUSED_POLL_MS);
        continue;
      }
      try {
        await tickOnce(rt.cafe, SIM_OPTS);
        rt.lastError = null;
      } catch (err) {
        rt.lastError = String(err?.message ?? err).slice(0, 200);
      }
      rt.lastTickAt = Date.now();
      refreshFrames(rt, statusString(rt));
      if (PAUSE_BETWEEN_TICKS_MS > 0) await sleep(PAUSE_BETWEEN_TICKS_MS);
    }
  } finally {
    rt.heartbeatRunning = false;
  }
}

export function getRuntime() {
  let rt = slot();
  if (!rt) {
    rt = freshRuntime();
    setSlot(rt);
    heartbeat(rt);
  }
  return rt;
}

export function resetRuntime() {
  const rt = freshRuntime();
  setSlot(rt);
  heartbeat(rt);
  return rt;
}

/**
 * @param {boolean} [paused]  Omit to toggle.
 */
export function setPaused(paused) {
  const rt = getRuntime();
  rt.paused = typeof paused === "boolean" ? paused : !rt.paused;
  refreshFrames(rt, statusString(rt));
  return rt;
}
