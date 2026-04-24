/** @import { CafeState, Customer } from "../state.js" */
/** @import { AgentMemory } from "./openrouter.js" */
import { getMenuItemById, logEvent } from "../state.js";
import {
  canOrderMenuItem,
  customerJoinsLine,
  customerLeaves,
  customerTips,
  placeOrder,
} from "../operations.js";
import { createMemory, decide } from "./openrouter.js";

/** @type {Map<string, AgentMemory>} */
const customerMemories = new Map();

/**
 * @param {Customer} c
 */
function buildSystemPrompt(c) {
  const budgetUsd = (c.budgetCents / 100).toFixed(2);
  const modeLine =
    c.visitorType === "pickup"
      ? "You're here for a to-go order: order at the counter, grab your drink/food, and leave. No sitting."
      : c.visitorType === "laptop"
      ? "You're planning to camp with a laptop. You'll probably order one drink and linger for a long time. You tip well if staff leaves you alone."
      : "You're dining in: get a chair, order, eat, and leave when you're done.";
  const groupLine = c.groupId
    ? `You came in with a group (${c.groupId}). Some of your friends might not order — that's fine.`
    : "You came in alone.";
  return `You are ${c.name}, a real person visiting Stonemill Matcha Cafe.
Personality: ${c.personality}
${modeLine}
${groupLine}
You arrived with $${budgetUsd} in your pocket. Hunger: ${c.hunger}/10. Patience: ${c.patience} ticks.

You'll be told the cafe's state each tick. Pick ONE action.

Respond ONLY with JSON:
{
  "thought": "<one first-person sentence>",
  "action": "wait" | "order" | "leave_happy" | "leave_angry" | "leave_priced_out" | "tip" | "complain",
  "items": [{"menu_item_id": "m-...", "quantity": <int>}],   // for "order"
  "tip_cents": <int>,                                         // for "tip"
  "message": "<string>"                                       // for "complain"
}

Rules:
- Never overspend your remaining budget.
- Only order when "seated"; otherwise "wait" or leave.
- At most 2 distinct items per order.
- If prices feel too high for what you get, use "leave_priced_out" — no hard feelings, you just walk out.
- "leave_angry" is for bad service (long waits, rude treatment).
- After eating, "leave_happy" and optionally "tip".
- Stay in character. Be concise.`;
}

/**
 * @param {CafeState} cafe
 * @param {Customer} c
 */
function buildUserMessage(cafe, c) {
  const remaining = ((c.budgetCents - c.spentCents) / 100).toFixed(2);
  // Only show items that are both active and currently in-stock. Cap display to 12
  // so low-tier models don't drown in context.
  const available = cafe.menu
    .filter((m) => m.active && canOrderMenuItem(cafe, m.id, 1))
    .slice(0, 14)
    .map((m) => `${m.id} "${m.name}" $${(m.priceCents / 100).toFixed(2)} (${m.category})`)
    .join("\n  ") || "(nothing available right now)";

  const activeOrders = Object.values(cafe.orders).filter(
    (o) => o.customerId === c.id && o.status !== "served" && o.status !== "paid",
  );
  const orderSummary = activeOrders.length
    ? activeOrders.map((o) => `${o.id} (${o.status})`).join(", ")
    : "none";
  const linePos = cafe.line.indexOf(c.id);
  const chair = c.chairId ?? "—";

  return `Tick ${cafe.tick}.
Your status: ${c.state}. Chair: ${chair}. Line pos: ${linePos >= 0 ? linePos + 1 : "—"}.
Waited ${c.waitedTicks}t. Hunger ${c.hunger}/10. Satisfaction ${c.satisfaction}.
Budget remaining: $${remaining}.
Active orders: ${orderSummary}.

Available menu:
  ${available}

What do you do? Reply JSON only.`;
}

/** @param {Customer} c */
function memFor(c) {
  let m = customerMemories.get(c.id);
  if (!m) {
    m = createMemory(buildSystemPrompt(c), 20);
    customerMemories.set(c.id, m);
  }
  return m;
}

/**
 * @param {CafeState} cafe
 * @param {Customer} c
 */
export async function runCustomerTurn(cafe, c) {
  if (c.state === "done" || c.state === "left_angry") return;

  const memory = memFor(c);
  /** @type {any} */
  let decision;
  try {
    const { json } = await decide({
      memory,
      userMessage: buildUserMessage(cafe, c),
      maxTokens: 200,
    });
    decision = json;
  } catch (err) {
    logEvent(cafe, { who: c.id, kind: "event", text: `${c.name} agent error: ${String(err).slice(0, 80)}` });
    return;
  }

  const action = String(decision?.action ?? "wait");
  const thought = typeof decision?.thought === "string" ? decision.thought.trim() : "";
  if (thought && !decision?._parseFailed) {
    logEvent(cafe, { who: c.id, kind: "speech", text: `${c.name}: "${thought}"` });
  }

  switch (action) {
    case "wait":
      return;
    case "order": {
      if (c.state !== "seated" && c.state !== "at_counter") return;
      const items = Array.isArray(decision.items) ? decision.items : [];
      const normalized = items
        .map((i) => ({
          menuItemId: String(i?.menu_item_id ?? i?.menuItemId ?? ""),
          quantity: Math.max(1, Math.floor(Number(i?.quantity ?? 1))),
        }))
        .filter((i) => !!getMenuItemById(cafe, i.menuItemId))
        .slice(0, 2);
      if (!normalized.length) return;
      placeOrder(cafe, c.id, normalized);
      return;
    }
    case "leave_happy":
      customerLeaves(cafe, c.id, "happy");
      return;
    case "leave_angry":
      customerLeaves(cafe, c.id, "angry");
      return;
    case "leave_priced_out":
      customerLeaves(cafe, c.id, "priced_out");
      return;
    case "tip": {
      const amt = Math.max(0, Math.floor(Number(decision?.tip_cents ?? 0)));
      if (amt > 0) customerTips(cafe, c.id, amt);
      return;
    }
    case "complain": {
      const msg = String(decision?.message ?? "").slice(0, 120);
      if (msg) logEvent(cafe, { who: c.id, kind: "speech", text: `${c.name} complains: "${msg}"` });
      c.satisfaction -= 1;
      return;
    }
    default:
      return;
  }
}

/**
 * @param {CafeState} cafe
 * @param {{name: string, personality: string, budgetCents: number, hunger?: number, patience?: number}} opts
 */
export function spawnCustomer(cafe, opts) {
  const id = customerJoinsLine(cafe, opts);
  const c = cafe.customers[id];
  if (c) memFor(c);
  return id;
}

/** @param {CafeState} cafe */
export function gcCustomerMemories(cafe) {
  for (const id of customerMemories.keys()) {
    if (!cafe.customers[id]) customerMemories.delete(id);
  }
}
