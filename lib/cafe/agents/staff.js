/** @import { CafeState, StaffMember } from "../state.js" */
/** @import { AgentMemory } from "./openrouter.js" */
import { getMenuItemById, logEvent } from "../state.js";
import {
  claimNextOrder,
  seatNextFromLine,
  serveOrder,
} from "../operations.js";
import { createMemory, decide } from "./openrouter.js";

/** @type {Map<string, AgentMemory>} */
const staffMemories = new Map();

/**
 * @param {StaffMember} s
 */
function buildSystemPrompt(s) {
  const wageUsd = (s.wagePerTick / 100).toFixed(2);
  const actionsByRole = {
    barista: `- {"action":"prep_next"}           claim next drink order from queue
- {"action":"rest"}                take a breath (recover energy)`,
    cook: `- {"action":"prep_next"}           claim next food order from queue
- {"action":"rest"}`,
    server: `- {"action":"serve","order_id":"..."}     deliver a ready order to its customer
- {"action":"seat_next"}                   seat the first customer from the line
- {"action":"rest"}`,
    manager: `- {"action":"hold"}`,
  };
  return `You are ${s.name}, a ${s.role} at Stonemill Matcha Cafe. You earn $${wageUsd} per tick.
Personality: ${s.personality}
Energy: ${s.energy}/10.

Your job is to keep customers happy and revenue up. Decide ONE action per turn.

Respond with JSON only:
{ "thought": "<short first-person sentence>", "action": "...", ... }

Available actions for your role (${s.role}):
${actionsByRole[s.role] ?? "- {\"action\":\"rest\"}"}

Guidance:
- If you are already busy this tick, pick "rest".
- Prioritize orders that have been waiting longest.
- The manager handles all ingredient orders and menu changes — don't worry about supply.
- Stay in character. Be concise.`;
}

/**
 * @param {CafeState} cafe
 * @param {StaffMember} s
 */
function buildUserMessage(cafe, s) {
  const queue = cafe.orderQueue
    .slice(0, 6)
    .map((oid) => {
      const o = cafe.orders[oid];
      if (!o) return oid;
      const parts = o.items
        .map((li) => `${li.quantity}×${getMenuItemById(cafe, li.menuItemId)?.name ?? "?"}`)
        .join("+");
      return `${oid}(${parts}, waited ${cafe.tick - o.placedAtTick}t)`;
    })
    .join(", ") || "empty";

  const ready = Object.values(cafe.orders)
    .filter((o) => o.status === "ready")
    .slice(0, 6)
    .map((o) => {
      const cust = cafe.customers[o.customerId];
      return `${o.id}→${cust?.name ?? "?"}@${cust?.chairId ?? "?"}`;
    })
    .join(", ") || "none";

  const line = cafe.line
    .slice(0, 6)
    .map((id) => cafe.customers[id]?.name ?? id)
    .join(", ") || "empty";

  const chairs = cafe.chairs
    .map((ch) => {
      const occ = ch.occupantId ? cafe.customers[ch.occupantId] : null;
      return `${ch.id}:${occ ? occ.name : "-"}`;
    })
    .join(" ");

  const me = s.busyUntilTick > cafe.tick ? `BUSY until t${s.busyUntilTick} (${s.currentTask ?? "?"})` : "idle";

  return `Tick ${cafe.tick}. You are: ${me}.
Cafe cash: $${(cafe.economy.cashCents / 100).toFixed(2)}.
Line: ${line}
Chairs: ${chairs}
Order queue: ${queue}
Ready for delivery: ${ready}

Pick ONE action. JSON only.`;
}

/**
 * @param {StaffMember} s
 */
function memFor(s) {
  let m = staffMemories.get(s.id);
  if (!m) {
    m = createMemory(buildSystemPrompt(s), 24);
    staffMemories.set(s.id, m);
  }
  return m;
}

/**
 * @param {CafeState} cafe
 * @param {StaffMember} s
 * @param {unknown} [_unused]  Legacy parameter kept for callsite compatibility.
 */
export async function runStaffTurn(cafe, s, _unused) {
  if (s.role === "manager") return; // manager has its own runner
  const memory = memFor(s);
  /** @type {any} */
  let decision;
  try {
    const { json } = await decide({
      memory,
      userMessage: buildUserMessage(cafe, s),
      maxTokens: 180,
    });
    decision = json;
  } catch (err) {
    logEvent(cafe, { who: s.id, kind: "event", text: `${s.name} agent error: ${String(err).slice(0, 80)}` });
    return;
  }

  const action = String(decision?.action ?? "rest");
  const thought = typeof decision?.thought === "string" ? decision.thought.trim() : "";
  if (thought && !decision?._parseFailed) {
    logEvent(cafe, { who: s.id, kind: "speech", text: `${s.name}: "${thought}"` });
  }

  switch (action) {
    case "rest":
      if (s.energy < 10 && s.busyUntilTick <= cafe.tick) s.energy = Math.min(10, s.energy + 1);
      return;
    case "prep_next":
      if (s.role === "barista" || s.role === "cook") claimNextOrder(cafe, s.id);
      return;
    case "seat_next":
      if (s.role === "server") seatNextFromLine(cafe);
      return;
    case "serve": {
      if (s.role !== "server") return;
      const oid = String(decision?.order_id ?? "");
      if (oid) serveOrder(cafe, s.id, oid);
      return;
    }
    default:
      return;
  }
}

/**
 * @param {CafeState} cafe
 */
export function gcStaffMemories(cafe) {
  for (const id of staffMemories.keys()) {
    if (!cafe.staff[id]) staffMemories.delete(id);
  }
}
