/** @import { CafeState } from "./state.js" */
import {
  advanceTick,
  agePatience,
  claimNextOrder,
  completePendingDeliveries,
  customerLeaves,
  gcCustomers,
  payWages,
  placeOrder,
  processArrivals,
  seatNextFromLine,
  serveOrder,
  tickKitchen,
} from "./operations.js";
import { logEvent, nextId } from "./state.js";
import {
  CUSTOMER_FIRST_NAMES,
  CUSTOMER_PERSONALITIES,
} from "./defaults.js";
import {
  gcCustomerMemories,
  runCustomerTurn,
  spawnCustomer,
} from "./agents/customer.js";
import { gcStaffMemories, runStaffTurn } from "./agents/staff.js";
import { runManagerTurn } from "./agents/manager.js";
import { runOwnerTurn } from "./agents/owner.js";
import { render, renderFinalSummary } from "./tui.js";
import { stepToward, targetForCustomer, targetForStaff } from "./layout.js";
import { busynessMultiplier, cafeClock } from "./time.js";

/**
 * @typedef {Object} SimOptions
 * @property {number} [spawnChance]        Base spawn probability per check (before busy-ness multiplier).
 * @property {number} [maxActiveCustomers]
 * @property {number} [managerEveryTicks]
 * @property {number} [ownerEveryTicks]
 * @property {number} [laptopFraction]     Chance a solo arrival is a laptop user.
 * @property {number} [pickupFraction]     Chance a solo arrival is a pickup order.
 * @property {boolean} [dry]
 * @property {string} [model]
 */

/**
 * @typedef {SimOptions & {
 *   ticks?: number;
 *   tickMs?: number;
 * }} LoopOptions
 */

export const DEFAULT_SIM_OPTIONS = /** @type {Required<SimOptions>} */ ({
  spawnChance: 0.55,
  maxActiveCustomers: 8,
  managerEveryTicks: 12,
  ownerEveryTicks: 22,
  laptopFraction: 0.1,
  pickupFraction: 0.35,
  dry: false,
  model: "",
});

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function rand(n) { return Math.floor(Math.random() * n); }

/** @param {CafeState} cafe */
function countActive(cafe) {
  return Object.values(cafe.customers).filter(
    (c) => c.state !== "done" && c.state !== "left_angry",
  ).length;
}

/**
 * Pick a visitor type for a solo arrival.
 * @param {Required<SimOptions>} opts
 */
function pickVisitorType(opts) {
  const r = Math.random();
  if (r < opts.pickupFraction) return "pickup";
  if (r < opts.pickupFraction + opts.laptopFraction) return "laptop";
  return "dine_in";
}

/**
 * Spawn either a solo customer or a small group. Group members share a groupId and
 * typically share the dine-in intent; pickup and laptop are solo-only.
 * @param {CafeState} cafe
 * @param {Required<SimOptions>} opts
 */
function maybeSpawn(cafe, opts) {
  const slots = opts.maxActiveCustomers - countActive(cafe);
  if (slots <= 0) return;

  const busy = busynessMultiplier(cafe.tick);
  if (busy <= 0) return;
  const p = Math.min(1, opts.spawnChance * busy);
  if (Math.random() > p) return;

  // 30% chance the arrival is a group of 2-5 (all dine-in).
  if (Math.random() < 0.3 && slots >= 2) {
    const groupSize = Math.min(slots, 2 + rand(4)); // 2..5
    const groupId = nextId(cafe, "grp");
    for (let i = 0; i < groupSize; i++) {
      const name = pick(CUSTOMER_FIRST_NAMES);
      const personality = pick(CUSTOMER_PERSONALITIES);
      const budgetCents = 1200 + rand(3500);
      const hunger = 3 + rand(7);
      const patience = 14 + rand(16);
      spawnCustomer(cafe, { name, personality, budgetCents, hunger, patience, visitorType: "dine_in", groupId });
    }
    return;
  }

  const visitorType = pickVisitorType(opts);
  const name = pick(CUSTOMER_FIRST_NAMES);
  const personality = pick(CUSTOMER_PERSONALITIES);
  const budgetCents = 1200 + rand(3500);
  const hunger = visitorType === "laptop" ? 2 + rand(3) : 3 + rand(7);
  const patience = visitorType === "laptop" ? 30 + rand(20) : 14 + rand(18);
  spawnCustomer(cafe, { name, personality, budgetCents, hunger, patience, visitorType, groupId: null });
}

/**
 * Age eating time; laptop users get extra grace before patience ticks run them out.
 * @param {CafeState} cafe
 */
function progressEaters(cafe) {
  for (const c of Object.values(cafe.customers)) {
    if (c.state !== "eating") continue;
    c.waitedTicks += 1;
  }
}

/** @param {CafeState} cafe */
function snapOutOfPatience(cafe) {
  for (const id of agePatience(cafe)) {
    const c = cafe.customers[id];
    if (!c) continue;
    logEvent(cafe, { who: id, kind: "event", text: `${c.name} ran out of patience` });
    customerLeaves(cafe, id, "angry");
  }
}

/**
 * Deterministic per-tick staff behaviors. Runs every tick regardless of LLM budget
 * so service never stalls waiting for an agent turn. Staff still have personality
 * via the manager/owner speech layer; routine ops are mechanical.
 * @param {CafeState} cafe
 */
function runAutoStaff(cafe) {
  // Servers first: deliver any ready order, else seat the line.
  for (const s of Object.values(cafe.staff)) {
    if (s.role !== "server") continue;
    if (s.busyUntilTick > cafe.tick) continue;
    if (s.pendingDeliveryOrderId) continue;

    const ready = Object.values(cafe.orders)
      .filter((o) => o.status === "ready" && !o.servedBy)
      .sort((a, b) => (a.readyAtTick ?? 0) - (b.readyAtTick ?? 0))[0];
    if (ready) {
      serveOrder(cafe, s.id, ready.id);
      continue;
    }
    if (cafe.line.length) seatNextFromLine(cafe);
  }

  // Baristas and cooks claim their next matching order if idle.
  for (const s of Object.values(cafe.staff)) {
    if (s.role !== "barista" && s.role !== "cook") continue;
    if (s.busyUntilTick > cafe.tick) continue;
    if (s.currentOrderId) continue;
    if (!cafe.orderQueue.length) continue;
    claimNextOrder(cafe, s.id);
  }
}

/** @param {CafeState} cafe */
function dryDecisions(cafe) {
  for (const s of Object.values(cafe.staff)) {
    if (s.role === "server") {
      const readyOrder = Object.values(cafe.orders).find((o) => o.status === "ready");
      if (readyOrder && s.busyUntilTick <= cafe.tick) {
        serveOrder(cafe, s.id, readyOrder.id);
      } else if (cafe.line.length) {
        seatNextFromLine(cafe);
      }
    } else if (s.role === "barista" || s.role === "cook") {
      if (s.busyUntilTick <= cafe.tick && cafe.orderQueue.length) {
        claimNextOrder(cafe, s.id);
      }
    }
  }
  for (const c of Object.values(cafe.customers)) {
    if (c.state === "seated" || c.state === "at_counter") {
      const affordable = cafe.menu
        .filter((m) => m.active && m.priceCents <= c.budgetCents - c.spentCents)
        .sort((a, b) => a.priceCents - b.priceCents);
      for (const m of affordable) {
        if (placeOrder(cafe, c.id, [{ menuItemId: m.id, quantity: 1 }])) break;
      }
    } else if (c.state === "eating") {
      const stayLimit = 4 + (c.eatingExtraTicks ?? 0);
      if (c.waitedTicks >= stayLimit) customerLeaves(cafe, c.id, "happy");
    }
  }
}

/**
 * Pick one non-manager/owner agent to act this tick.
 * Owner and Manager slots are dedicated based on cadence.
 * @param {CafeState} cafe
 * @param {Required<SimOptions>} opts
 */
async function runOneAgentTurn(cafe, opts) {
  // Owner takes priority on their cadence.
  if (cafe.tick > 0 && cafe.tick % opts.ownerEveryTicks === 0) {
    const owner = Object.values(cafe.staff).find((s) => s.role === "owner");
    if (owner) {
      await runOwnerTurn(cafe, owner);
      return;
    }
  }
  if (cafe.tick > 0 && cafe.tick % opts.managerEveryTicks === 0) {
    const manager = Object.values(cafe.staff).find((s) => s.role === "manager");
    if (manager) {
      await runManagerTurn(cafe, manager);
      return;
    }
  }

  // Staff behaviors are deterministic (see runAutoStaff); the LLM budget goes to
  // customers only here, so customers actually get to make ordering decisions.
  /** @type {Array<() => Promise<void>>} */
  const candidates = [];
  for (const c of Object.values(cafe.customers)) {
    if (c.state === "done" || c.state === "left_angry") continue;
    candidates.push(() => runCustomerTurn(cafe, c));
  }

  if (!candidates.length) return;
  const picked = candidates[cafe.tick % candidates.length];
  await picked();
}

/**
 * @param {CafeState} cafe
 * @param {SimOptions} [options]
 */
export async function tickOnce(cafe, options = {}) {
  const opts = { ...DEFAULT_SIM_OPTIONS, ...options };

  advanceTick(cafe);
  payWages(cafe);
  processArrivals(cafe);
  tickKitchen(cafe);
  snapOutOfPatience(cafe);
  progressEaters(cafe);

  maybeSpawn(cafe, opts);

  // Deterministic staff service — runs every tick so orders always flow.
  if (!opts.dry) runAutoStaff(cafe);

  if (opts.dry) {
    dryDecisions(cafe);
  } else {
    await runOneAgentTurn(cafe, opts);
  }

  for (const c of Object.values(cafe.customers)) {
    stepToward(c.pos, targetForCustomer(cafe, c.id));
  }
  for (const s of Object.values(cafe.staff)) {
    stepToward(s.pos, targetForStaff(cafe, s.id));
  }

  completePendingDeliveries(cafe);

  gcCustomers(cafe);
  gcCustomerMemories(cafe);
  gcStaffMemories(cafe);
}

/**
 * @param {CafeState} cafe
 * @param {LoopOptions} [options]
 */
export async function runLoop(cafe, options = {}) {
  const ticks = options.ticks ?? 200;
  const tickMs = options.tickMs ?? 1500;

  let aborted = false;
  const onSig = () => { aborted = true; };
  process.on("SIGINT", onSig);

  try {
    for (let i = 0; i < ticks && !aborted; i++) {
      await tickOnce(cafe, options);
      render(cafe, { model: options.model, status: options.dry ? "dry-run" : "running" });
      if (tickMs > 0) await sleep(tickMs);
    }
  } finally {
    process.off("SIGINT", onSig);
  }

  renderFinalSummary(cafe);
}
