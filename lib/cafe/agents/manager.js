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
import { createMemory, decide } from "./openrouter.js";

/** @type {Map<string, AgentMemory>} */
const managerMemories = new Map();

/** @param {StaffMember} s */
function buildSystemPrompt(s) {
  const catalogueLines = INGREDIENT_CATALOGUE
    .map((i) => `  ${i.id} "${i.name}" $${(i.unitPriceCents / 100).toFixed(2)}/u lead ${i.leadTicks}t`)
    .join("\n");

  return `You are ${s.name}, the manager of Stonemill Matcha Cafe.
Personality: ${s.personality}

You own supply and menu strategy: order ingredients from the supplier, tune prices, hire/fire, and add or remove menu items. You cannot prep or serve — that's the crew's job.

Respond ONLY with JSON. ONE action per call.

Actions:
- {"thought":"...","action":"hold"}
- {"thought":"...","action":"order_ingredient","ingredient_id":"ing-...","quantity":<int>}
- {"thought":"...","action":"change_price","menu_item_id":"m-...","new_price_cents":<int>}
- {"thought":"...","action":"toggle_menu_item","menu_item_id":"m-...","active":<bool>}
- {"thought":"...","action":"create_menu_item","name":"<short>","category":"drink|food","price_cents":<int>,"prep_ticks":<int>,"recipe":[{"ingredient_id":"ing-...","quantity":<int>}, ...]}
- {"thought":"...","action":"hire","role":"barista|cook|server","name":"<short>","wage_cents":<8-30>}
- {"thought":"...","action":"fire","staff_id":"..."}

Supplier catalogue (ingredient prices + lead ticks):
${catalogueLines}

Guidance:
- Order ingredients BEFORE running out — lead times vary 2-6 ticks. Don't over-buy: each order costs cash now.
- Keep at least 2 non-manager staff on the floor.
- A price far above cost+labor drives customers away; below cost loses money.
- Don't toggle or hire every tick — most ticks you should "hold".
- Only create a menu item if it's genuinely novel and uses catalogued ingredients.`;
}

/**
 * @param {CafeState} cafe
 */
function buildUserMessage(cafe) {
  const econ = cafe.economy;
  const netCents = econ.revenueCents + econ.tipsCents - econ.wagesPaidCents - econ.ingredientsSpentCents;

  const staffLines = Object.values(cafe.staff)
    .filter((s) => s.role !== "manager")
    .map((s) => `  ${s.id} ${s.name} ${s.role} wage $${(s.wagePerTick / 100).toFixed(2)}/t`)
    .join("\n") || "  (none)";

  // Surface low-stock ingredients prominently; then pending deliveries; then menu.
  const stockLines = INGREDIENT_CATALOGUE
    .map((i) => {
      const have = cafe.ingredients.available[i.id] ?? 0;
      const incoming = cafe.ingredients.pending
        .filter((p) => p.ingredientId === i.id)
        .reduce((a, p) => a + p.quantity, 0);
      return `  ${i.id} have=${have} incoming=${incoming}`;
    })
    .join("\n");

  const pendingLines = cafe.ingredients.pending.length
    ? cafe.ingredients.pending
        .map((p) => {
          const ing = getIngredient(p.ingredientId);
          return `  ${p.id} ${ing?.name ?? p.ingredientId} ×${p.quantity} arrives t${p.arriveAtTick}`;
        })
        .join("\n")
    : "  (none)";

  const menuLines = cafe.menu
    .map((m) => {
      const active = m.active ? "ON " : "OFF";
      return `  ${m.id} ${active} "${m.name}" $${(m.priceCents / 100).toFixed(2)} cost$${(m.costCents / 100).toFixed(2)} prep${m.prepTicks}t`;
    })
    .join("\n");

  const activeCustomers = Object.values(cafe.customers).filter(
    (c) => c.state !== "done" && c.state !== "left_angry",
  ).length;

  return `Tick ${cafe.tick}.
Cash $${(econ.cashCents / 100).toFixed(2)} | revenue $${(econ.revenueCents / 100).toFixed(2)} tips $${(econ.tipsCents / 100).toFixed(2)} wages $${(econ.wagesPaidCents / 100).toFixed(2)} ingredients $${(econ.ingredientsSpentCents / 100).toFixed(2)} net $${(netCents / 100).toFixed(2)}.
Served ${econ.customersServed} | Lost ${econ.customersLost} | Line ${cafe.line.length} | Active ${activeCustomers} | Queue ${cafe.orderQueue.length}.

Staff:
${staffLines}

Ingredients (have / incoming):
${stockLines}

Pending deliveries:
${pendingLines}

Menu:
${menuLines}

Pick ONE action. JSON only.`;
}

/** @param {StaffMember} s */
function memFor(s) {
  let m = managerMemories.get(s.id);
  if (!m) {
    m = createMemory(buildSystemPrompt(s), 24);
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
      maxTokens: 260,
      temperature: 0.5,
    });
    decision = json;
  } catch (err) {
    logEvent(cafe, { who: manager.id, kind: "event", text: `${manager.name} agent error: ${String(err).slice(0, 80)}` });
    return;
  }

  const action = String(decision?.action ?? "hold");
  const thought = typeof decision?.thought === "string" ? decision.thought.trim() : "";
  if (thought && !decision?._parseFailed) {
    logEvent(cafe, { who: manager.id, kind: "speech", text: `${manager.name}: "${thought}"` });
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
      const p = Math.floor(Number(decision?.new_price_cents ?? 0));
      if (id && p > 0) changePrice(cafe, id, p);
      return;
    }

    case "toggle_menu_item": {
      const id = String(decision?.menu_item_id ?? "");
      if (!id) return;
      const active = Boolean(decision?.active);
      toggleMenuItem(cafe, id, active);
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

    case "hire": {
      /** @type {StaffRole} */
      const role = /** @type {any} */ (decision?.role);
      if (!["barista", "cook", "server"].includes(role)) return;
      const name = String(decision?.name ?? "").slice(0, 20) || "Newbie";
      const wage = Math.max(8, Math.min(30, Math.floor(Number(decision?.wage_cents ?? 15))));
      hireStaff(cafe, {
        name,
        role,
        wagePerTick: wage,
        personality: `A new hire, ${role}. Eager to prove themselves.`,
      });
      return;
    }

    case "fire": {
      const id = String(decision?.staff_id ?? "");
      if (id && id !== manager.id) fireStaff(cafe, id);
      return;
    }

    default:
      return;
  }
}
