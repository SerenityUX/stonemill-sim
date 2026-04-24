/** @import { CafeState, StaffMember, StaffRole } from "../state.js" */
/** @import { AgentMemory } from "./openrouter.js" */
import { getMenuItemById, logEvent } from "../state.js";
import {
  changePrice,
  createMenuItem,
  fireStaff,
  hireStaff,
  orderIngredient,
  removeMenuItem,
} from "../operations.js";
import { INGREDIENT_CATALOGUE } from "../ingredients.js";
import { clockString } from "../time.js";
import { createMemory, decide } from "./openrouter.js";

/** @type {Map<string, AgentMemory>} */
const ownerMemories = new Map();

/** Rolling per-owner ledger of last 40 observed tick-level economics. */
/** @type {Map<string, Array<{ tick: number, cash: number, revenue: number, served: number, lost: number }>>} */
const ownerLedger = new Map();

/** @param {StaffMember} s */
function buildSystemPrompt(s) {
  const catalogue = INGREDIENT_CATALOGUE
    .map((i) => `  ${i.id} "${i.name}" $${(i.unitPriceCents / 100).toFixed(2)}/u lead ${i.leadTicks}t`)
    .join("\n");

  return `You are ${s.name}, the OWNER of Stonemill Matcha Cafe.

Personality: ${s.personality}

You're not the manager. The manager handles day-to-day restocks and minor price tweaks. YOU set the strategy — what kind of cafe this is, what's on the menu, who works here, and how we make money over time. You think in plans, not one-offs.

Your tools — pick ONE per turn:
- {"thought":"...","action":"hold"}                                              pass; no move today
- {"thought":"...","action":"create_menu_item","name":"<short>","category":"drink|food","price_cents":<int>,"prep_ticks":<int>,"recipe":[{"ingredient_id":"ing-...","quantity":<int>}, ...]}
- {"thought":"...","action":"remove_menu_item","menu_item_id":"m-..."}           pull an item from sale
- {"thought":"...","action":"change_price","menu_item_id":"m-...","new_price_cents":<int>}
- {"thought":"...","action":"fire","staff_id":"..."}
- {"thought":"...","action":"hire","role":"barista|cook|server","name":"<short>","wage_cents":<8-45>}
- {"thought":"...","action":"order_ingredient","ingredient_id":"ing-...","quantity":<int>}   (bulk orders only)

Supplier catalogue:
${catalogue}

How to think:
1. You get a P&L snapshot plus a short trend: is cash rising, flat, or bleeding? Are customers growing or fleeing?
2. Form a HYPOTHESIS about why — slow kitchen, wrong menu mix, prices off, wrong staffing, peak hour bottleneck, dead items nobody buys.
3. Make ONE move that tests the hypothesis. Your 'thought' should explain the plan, not just the action.
4. Next turn you'll see whether it worked; adjust.

Voice:
- Strategic, operator-first. "Our Monday morning rush is under-served — hiring a second barista so we can scale latte output." NOT "cut costs".
- Don't churn. If you fired yesterday and cash is still red, the problem isn't another firing.
- Be willing to INVEST when there's headroom — new menu items, premium pricing on hits, bulk ingredient orders when lead time threatens a stockout.
- If something's working, don't touch it.

Constraints:
- Never fire the manager or yourself.
- Recipes can only reference ingredient_ids in the supplier catalogue above.
- New menu items: realistic cafe items only (matcha-forward, Japanese-inspired). Don't invent ingredients.
- Keep at least 2 non-manager/non-owner staff on payroll.`;
}

/**
 * @param {CafeState} cafe
 * @param {string} ownerId
 */
function recordLedger(cafe, ownerId) {
  const ledger = ownerLedger.get(ownerId) ?? [];
  const econ = cafe.economy;
  ledger.push({
    tick: cafe.tick,
    cash: econ.cashCents,
    revenue: econ.revenueCents,
    served: econ.customersServed,
    lost: econ.customersLost,
  });
  while (ledger.length > 40) ledger.shift();
  ownerLedger.set(ownerId, ledger);
}

/**
 * @param {CafeState} cafe
 * @param {string} ownerId
 */
function buildUserMessage(cafe, ownerId) {
  const econ = cafe.economy;
  const net = econ.revenueCents + econ.tipsCents - econ.wagesPaidCents - econ.ingredientsSpentCents;

  const ledger = ownerLedger.get(ownerId) ?? [];
  const first = ledger[0];
  const prev = ledger[ledger.length - 2];
  const deltas = [];
  if (first) {
    deltas.push(`since t${first.tick}: cash Δ${fmt(econ.cashCents - first.cash)}, rev Δ${fmt(econ.revenueCents - first.revenue)}, served +${econ.customersServed - first.served}, lost +${econ.customersLost - first.lost}`);
  }
  if (prev) {
    deltas.push(`last turn: cash Δ${fmt(econ.cashCents - prev.cash)}, served +${econ.customersServed - prev.served}, lost +${econ.customersLost - prev.lost}`);
  }
  const trend = deltas.join(" | ") || "(first turn)";

  const staffLines = Object.values(cafe.staff)
    .map((s) => `  ${s.id} ${s.name} ${s.role} $${(s.wagePerTick / 100).toFixed(2)}/t`)
    .join("\n") || "  (none)";

  const stockTight = INGREDIENT_CATALOGUE
    .map((i) => {
      const have = cafe.ingredients.available[i.id] ?? 0;
      const incoming = cafe.ingredients.pending
        .filter((p) => p.ingredientId === i.id)
        .reduce((a, p) => a + p.quantity, 0);
      return { i, have, incoming, score: have + incoming };
    })
    .sort((a, b) => a.score - b.score)
    .slice(0, 8)
    .map((x) => `  ${x.i.id} have=${x.have} incoming=${x.incoming}`)
    .join("\n");

  const liveMenu = cafe.menu
    .filter((m) => m.active)
    .map((m) => `  ${m.id} "${m.name}" $${(m.priceCents / 100).toFixed(2)} cost$${(m.costCents / 100).toFixed(2)} prep${m.prepTicks}t margin$${((m.priceCents - m.costCents) / 100).toFixed(2)}`)
    .join("\n");

  const pulled = cafe.menu.filter((m) => !m.active);
  const pulledLine = pulled.length ? `  Pulled: ${pulled.map((m) => m.id).join(", ")}` : "";

  const visitors = Object.values(cafe.customers).reduce(
    (acc, c) => { acc[c.visitorType] = (acc[c.visitorType] ?? 0) + 1; return acc; },
    /** @type {Record<string, number>} */ ({}),
  );

  const recentLog = cafe.log
    .slice(-14)
    .map((e) => `  t${e.tick} ${e.text}`)
    .join("\n");

  return `${clockString(cafe.tick)}  tick ${cafe.tick}
P&L — cash $${(econ.cashCents / 100).toFixed(2)}  rev $${(econ.revenueCents / 100).toFixed(2)}  tips $${(econ.tipsCents / 100).toFixed(2)}  wages $${(econ.wagesPaidCents / 100).toFixed(2)}  ingredients $${(econ.ingredientsSpentCents / 100).toFixed(2)}  net $${(net / 100).toFixed(2)}
Traffic — served ${econ.customersServed}  lost ${econ.customersLost}  line ${cafe.line.length}  queue ${cafe.orderQueue.length}
Trend — ${trend}
Visitors in house — ${JSON.stringify(visitors)}

Staff payroll:
${staffLines}

Ingredients (lowest 8 by on-hand+incoming; order before stockout):
${stockTight}

Menu currently for sale:
${liveMenu}
${pulledLine}

Recent activity:
${recentLog}

What's your move, boss? One action, with a 1-sentence plan behind it. JSON only.`;
}

/** @param {number} cents */
function fmt(cents) {
  const sign = cents < 0 ? "-" : "+";
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`;
}

/** @param {StaffMember} s */
function memFor(s) {
  let m = ownerMemories.get(s.id);
  if (!m) {
    m = createMemory(buildSystemPrompt(s), 24);
    ownerMemories.set(s.id, m);
  }
  return m;
}

/**
 * @param {CafeState} cafe
 * @param {StaffMember} owner
 */
export async function runOwnerTurn(cafe, owner) {
  recordLedger(cafe, owner.id);
  const memory = memFor(owner);
  /** @type {any} */
  let decision;
  try {
    const { json } = await decide({
      memory,
      userMessage: buildUserMessage(cafe, owner.id),
      maxTokens: 320,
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
    logEvent(cafe, { who: owner.id, kind: "speech", text: `${owner.name} [OWNER]: ${thought}` });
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
      const wage = Math.max(8, Math.min(45, Math.floor(Number(decision?.wage_cents ?? 15))));
      hireStaff(cafe, {
        name,
        role,
        wagePerTick: wage,
        personality: `A new hire, ${role}. Brought in by the owner with high expectations.`,
      });
      return;
    }

    case "change_price": {
      const id = String(decision?.menu_item_id ?? "");
      const p = Math.floor(Number(decision?.new_price_cents ?? 0));
      if (id && p > 0) changePrice(cafe, id, p);
      return;
    }

    case "remove_menu_item": {
      const id = String(decision?.menu_item_id ?? "");
      if (id) removeMenuItem(cafe, id);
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
