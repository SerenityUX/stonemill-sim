/** @import { CafeState, StaffMember, StaffRole } from "../state.js" */
/** @import { AgentMemory } from "./openrouter.js" */
import { getMenuItemById, logEvent } from "../state.js";
import {
  changePrice,
  createMenuItem,
  fireStaff,
  hireStaff,
  orderIngredient,
  toggleMenuItem,
} from "../operations.js";
import { INGREDIENT_CATALOGUE, getIngredient } from "../ingredients.js";
import { clockString } from "../time.js";
import { createMemory, decide } from "./openrouter.js";

/** @type {Map<string, AgentMemory>} */
const ownerMemories = new Map();

/** @param {StaffMember} s */
function buildSystemPrompt(s) {
  const catalogue = INGREDIENT_CATALOGUE
    .map((i) => `  ${i.id} "${i.name}" $${(i.unitPriceCents / 100).toFixed(2)}/u lead ${i.leadTicks}t`)
    .join("\n");
  return `You are ${s.name}, the OWNER of Stonemill Matcha Cafe. You put your savings into this place.
Personality: ${s.personality}

You're ABOVE the manager. You make strategic calls the manager can't or won't: firing deadweight, hiring specialists, killing unprofitable menu items, big price adjustments, opening new product lines, bulk ingredient orders. You review P&L every turn you act and make ONE decisive move.

Respond ONLY with JSON. ONE action.

Actions (same vocabulary as the manager; use them boldly):
- {"thought":"...","action":"hold"}                                            do nothing this turn
- {"thought":"...","action":"fire","staff_id":"..."}                           dismiss a non-manager/owner staff
- {"thought":"...","action":"hire","role":"barista|cook|server","name":"<short>","wage_cents":<8-40>}
- {"thought":"...","action":"change_price","menu_item_id":"m-...","new_price_cents":<int>}
- {"thought":"...","action":"toggle_menu_item","menu_item_id":"m-...","active":<bool>}
- {"thought":"...","action":"create_menu_item","name":"<short>","category":"drink|food","price_cents":<int>,"prep_ticks":<int>,"recipe":[{"ingredient_id":"ing-...","quantity":<int>}, ...]}
- {"thought":"...","action":"order_ingredient","ingredient_id":"ing-...","quantity":<int>}

Supplier catalogue:
${catalogue}

Priorities:
1. Stop the bleed. If net is negative, fire someone, kill an unprofitable item, or raise prices.
2. Cash flow: don't let cash drop below $100 — order ingredients sparingly if near that.
3. Watch lost customers — if patience is running out, the bottleneck is kitchen speed (hire cook/barista) or service (hire server).
4. Laptop users are low-margin per hour of chair occupancy; if lots of empty chairs, they're fine; if line is backed up, discourage them (raise price of whatever they order, or be content).
5. Pickup orders are high-margin (no chair). Consider dropping prices on to-go friendly items.
6. Don't churn — one bold action per turn beats ten small ones.`;
}

/** @param {CafeState} cafe */
function buildUserMessage(cafe) {
  const econ = cafe.economy;
  const netCents = econ.revenueCents + econ.tipsCents - econ.wagesPaidCents - econ.ingredientsSpentCents;

  const staffLines = Object.values(cafe.staff)
    .map((s) => `  ${s.id} ${s.name} ${s.role} wage $${(s.wagePerTick / 100).toFixed(2)}/t`)
    .join("\n") || "  (none)";

  const stockLines = INGREDIENT_CATALOGUE
    .map((i) => {
      const have = cafe.ingredients.available[i.id] ?? 0;
      const incoming = cafe.ingredients.pending
        .filter((p) => p.ingredientId === i.id)
        .reduce((a, p) => a + p.quantity, 0);
      return `  ${i.id} have=${have} incoming=${incoming}`;
    })
    .join("\n");

  // Active menu + popularity indicator (count of served orders per item in log? keep simple: active/off only)
  const menuLines = cafe.menu
    .map((m) => {
      const state = m.active ? "ON " : "OFF";
      return `  ${m.id} ${state} "${m.name}" $${(m.priceCents / 100).toFixed(2)} cost$${(m.costCents / 100).toFixed(2)} prep${m.prepTicks}t`;
    })
    .join("\n");

  const visitors = Object.values(cafe.customers).reduce(
    (acc, c) => {
      acc[c.visitorType] = (acc[c.visitorType] ?? 0) + 1;
      return acc;
    },
    /** @type {Record<string, number>} */ ({}),
  );

  return `${clockString(cafe.tick)}  tick ${cafe.tick}
Cash $${(econ.cashCents / 100).toFixed(2)} | revenue $${(econ.revenueCents / 100).toFixed(2)} tips $${(econ.tipsCents / 100).toFixed(2)} wages $${(econ.wagesPaidCents / 100).toFixed(2)} ingredients $${(econ.ingredientsSpentCents / 100).toFixed(2)} net $${(netCents / 100).toFixed(2)}.
Served ${econ.customersServed} | Lost ${econ.customersLost} | Line ${cafe.line.length} | Queue ${cafe.orderQueue.length}.
Visitors in house: ${JSON.stringify(visitors)}.

Staff:
${staffLines}

Ingredients:
${stockLines}

Menu:
${menuLines}

Pick ONE action. JSON only.`;
}

/** @param {StaffMember} s */
function memFor(s) {
  let m = ownerMemories.get(s.id);
  if (!m) {
    m = createMemory(buildSystemPrompt(s), 30);
    ownerMemories.set(s.id, m);
  }
  return m;
}

/**
 * @param {CafeState} cafe
 * @param {StaffMember} owner
 */
export async function runOwnerTurn(cafe, owner) {
  const memory = memFor(owner);
  /** @type {any} */
  let decision;
  try {
    const { json } = await decide({
      memory,
      userMessage: buildUserMessage(cafe),
      maxTokens: 300,
      temperature: 0.4,
    });
    decision = json;
  } catch (err) {
    logEvent(cafe, { who: owner.id, kind: "event", text: `${owner.name} agent error: ${String(err).slice(0, 80)}` });
    return;
  }

  const action = String(decision?.action ?? "hold");
  const thought = typeof decision?.thought === "string" ? decision.thought.trim() : "";
  if (thought && !decision?._parseFailed) {
    logEvent(cafe, { who: owner.id, kind: "speech", text: `${owner.name} (OWNER): "${thought}"` });
  }

  switch (action) {
    case "hold":
      return;

    case "fire": {
      const id = String(decision?.staff_id ?? "");
      if (id && id !== owner.id) fireStaff(cafe, id);
      return;
    }

    case "hire": {
      /** @type {StaffRole} */
      const role = /** @type {any} */ (decision?.role);
      if (!["barista", "cook", "server"].includes(role)) return;
      const name = String(decision?.name ?? "").slice(0, 20) || "Newbie";
      const wage = Math.max(8, Math.min(40, Math.floor(Number(decision?.wage_cents ?? 15))));
      hireStaff(cafe, {
        name,
        role,
        wagePerTick: wage,
        personality: `A new hire, ${role}. Recruited by the owner.`,
      });
      return;
    }

    case "change_price": {
      const id = String(decision?.menu_item_id ?? "");
      const p = Math.floor(Number(decision?.new_price_cents ?? 0));
      if (id && p > 0) changePrice(cafe, id, p);
      return;
    }

    case "toggle_menu_item": {
      const id = String(decision?.menu_item_id ?? "");
      if (!id) return;
      toggleMenuItem(cafe, id, Boolean(decision?.active));
      return;
    }

    case "create_menu_item": {
      const name = String(decision?.name ?? "").trim();
      const category = decision?.category === "drink" || decision?.category === "food" ? decision.category : null;
      const price = Math.floor(Number(decision?.price_cents ?? 0));
      const prep = Math.floor(Number(decision?.prep_ticks ?? 0));
      const rawRecipe = Array.isArray(decision?.recipe) ? decision.recipe : [];
      const recipe = rawRecipe
        .map((r) => ({ ingredientId: String(r?.ingredient_id ?? r?.ingredientId ?? ""), quantity: Math.max(1, Math.floor(Number(r?.quantity ?? 0))) }))
        .filter((r) => !!r.ingredientId);
      if (!name || !category || !price || !prep || !recipe.length) return;
      createMenuItem(cafe, { name, category, priceCents: price, prepTicks: prep, recipe });
      return;
    }

    case "order_ingredient": {
      const id = String(decision?.ingredient_id ?? "");
      const q = Math.max(1, Math.floor(Number(decision?.quantity ?? 0)));
      if (id && q > 0) orderIngredient(cafe, id, q, owner.id);
      return;
    }

    default:
      return;
  }
}
