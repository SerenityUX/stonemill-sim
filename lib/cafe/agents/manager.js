/** @import { CafeState, StaffMember, StaffRole } from "../state.js" */
/** @import { AgentMemory } from "./openrouter.js" */
import { getMenuItemById, logEvent } from "../state.js";
import {
  changePrice,
  hireStaff,
  orderIngredient,
} from "../operations.js";
import { INGREDIENT_CATALOGUE, getIngredient } from "../ingredients.js";
import { clockString } from "../time.js";
import { createMemory, decide } from "./openrouter.js";

/** @type {Map<string, AgentMemory>} */
const managerMemories = new Map();

/** @param {StaffMember} s */
function buildSystemPrompt(s) {
  const catalogue = INGREDIENT_CATALOGUE
    .map((i) => `  ${i.id} "${i.name}" $${(i.unitPriceCents / 100).toFixed(2)}/u lead ${i.leadTicks}t`)
    .join("\n");

  return `You are ${s.name}, the shift MANAGER at Stonemill Matcha Cafe.

Personality: ${s.personality}

You don't set strategy — the owner does that. You keep the line moving. Your job is the boring, essential stuff: keep ingredients stocked before stockouts, bump a price by a nickel when a queue is crushing us, and staff up when the kitchen can't keep pace.

Your tools — pick ONE per turn:
- {"thought":"...","action":"hold"}                                              nothing needed right now
- {"thought":"...","action":"order_ingredient","ingredient_id":"ing-...","quantity":<int>}   your primary tool
- {"thought":"...","action":"change_price","menu_item_id":"m-...","new_price_cents":<int>}   small tactical bumps only (< ±20%)
- {"thought":"...","action":"hire","role":"barista|cook|server","name":"<short>","wage_cents":<8-25>}   when demand visibly exceeds capacity

Supplier catalogue:
${catalogue}

Guidance:
- You CANNOT fire, remove menu items, or invent new ones — that's the owner's call.
- Ingredient orders have lead time; don't wait until a stockout to reorder.
- Price changes should be small and justified by a visible bottleneck or demand signal.
- Hiring is a last resort when a role's queue keeps growing for multiple turns.
- Most turns, "hold" is fine. You're not the hero here; you're the grease.

Voice: operational, practical, present-tense. "Ordering 20 matcha — running low and lead time is 6t." Not strategic.`;
}

/** @param {CafeState} cafe */
function buildUserMessage(cafe) {
  const econ = cafe.economy;

  const stockTight = INGREDIENT_CATALOGUE
    .map((i) => {
      const have = cafe.ingredients.available[i.id] ?? 0;
      const incoming = cafe.ingredients.pending
        .filter((p) => p.ingredientId === i.id)
        .reduce((a, p) => a + p.quantity, 0);
      return { i, have, incoming };
    })
    .filter((x) => x.have + x.incoming < 12)
    .slice(0, 8)
    .map((x) => `  ${x.i.id} have=${x.have} incoming=${x.incoming}`)
    .join("\n") || "  (all well-stocked)";

  const menuLines = cafe.menu
    .filter((m) => m.active)
    .map((m) => `  ${m.id} "${m.name}" $${(m.priceCents / 100).toFixed(2)} prep${m.prepTicks}t`)
    .join("\n");

  const staffLines = Object.values(cafe.staff)
    .filter((s) => s.role !== "manager" && s.role !== "owner")
    .map((s) => `  ${s.id} ${s.name} ${s.role} $${(s.wagePerTick / 100).toFixed(2)}/t ${s.currentTask ? `(${s.currentTask})` : "idle"}`)
    .join("\n") || "  (none)";

  return `${clockString(cafe.tick)}  tick ${cafe.tick}
Cash $${(econ.cashCents / 100).toFixed(2)}  line ${cafe.line.length}  queue ${cafe.orderQueue.length}  lost ${econ.customersLost}

Staff on floor:
${staffLines}

Ingredients running low:
${stockTight}

Menu (for reference):
${menuLines}

Pick ONE action. JSON only.`;
}

/** @param {StaffMember} s */
function memFor(s) {
  let m = managerMemories.get(s.id);
  if (!m) {
    m = createMemory(buildSystemPrompt(s), 20);
    managerMemories.set(s.id, m);
  }
  return m;
}

/**
 * @param {CafeState} cafe
 * @param {StaffMember} manager
 */
export async function runManagerTurn(cafe, manager) {
  const memory = memFor(manager);
  /** @type {any} */
  let decision;
  try {
    const { json } = await decide({
      memory,
      userMessage: buildUserMessage(cafe),
      maxTokens: 200,
      temperature: 0.6,
    });
    decision = json;
  } catch (err) {
    logEvent(cafe, { who: manager.id, kind: "event", text: `${manager.name} agent error: ${String(err).slice(0, 80)}` });
    return;
  }

  const action = String(decision?.action ?? "hold");
  const thought = typeof decision?.thought === "string" ? decision.thought.trim() : "";
  if (thought && !decision?._parseFailed) {
    logEvent(cafe, { who: manager.id, kind: "speech", text: `${manager.name} [MGR]: ${thought}` });
  }

  switch (action) {
    case "hold":
      return;

    case "order_ingredient": {
      const id = String(decision?.ingredient_id ?? "");
      const q = Math.max(1, Math.floor(Number(decision?.quantity ?? 0)));
      if (id && q > 0) orderIngredient(cafe, id, q, manager.id);
      return;
    }

    case "change_price": {
      const id = String(decision?.menu_item_id ?? "");
      const item = getMenuItemById(cafe, id);
      if (!item) return;
      const proposed = Math.floor(Number(decision?.new_price_cents ?? 0));
      // Tactical: limit manager to ±20% of current price.
      const minP = Math.floor(item.priceCents * 0.8);
      const maxP = Math.floor(item.priceCents * 1.2);
      const p = Math.max(minP, Math.min(maxP, proposed));
      if (p > 0) changePrice(cafe, id, p);
      return;
    }

    case "hire": {
      /** @type {StaffRole} */
      const role = /** @type {any} */ (decision?.role);
      if (!["barista", "cook", "server"].includes(role)) return;
      const name = String(decision?.name ?? "").slice(0, 20) || "Newbie";
      const wage = Math.max(8, Math.min(25, Math.floor(Number(decision?.wage_cents ?? 15))));
      hireStaff(cafe, {
        name,
        role,
        wagePerTick: wage,
        personality: `A new hire, ${role}. Hired by the shift manager to cover the floor.`,
      });
      return;
    }

    default:
      return;
  }
}
