/** @import { CafeState, Order, Customer, StaffMember, MenuItem } from "./state.js" */
import { getMenuItemById, logEvent, nextId } from "./state.js";
import { LAYOUT } from "./layout.js";
import {
  consumeIngredients,
  getIngredient,
  hasIngredientsFor,
  recipeCostCents,
} from "./ingredients.js";

export function advanceTick(cafe) {
  cafe.tick += 1;
}

export function payWages(cafe) {
  let total = 0;
  for (const s of Object.values(cafe.staff)) {
    total += s.wagePerTick;
  }
  cafe.economy.cashCents -= total;
  cafe.economy.wagesPaidCents += total;
}

/**
 * Whether a given menu item is orderable right now (active + ingredients in stock).
 * @param {CafeState} cafe
 * @param {string} menuItemId
 * @param {number} [units]
 */
export function canOrderMenuItem(cafe, menuItemId, units = 1) {
  const m = getMenuItemById(cafe, menuItemId);
  if (!m || !m.active) return false;
  return hasIngredientsFor(cafe.ingredients, m.recipe, units);
}

/**
 * @param {CafeState} cafe
 * @param {Object} opts
 * @param {string} opts.name
 * @param {string} opts.personality
 * @param {number} opts.budgetCents
 * @param {number} [opts.hunger]
 * @param {number} [opts.patience]
 * @param {import("./state.js").VisitorType} [opts.visitorType]
 * @param {string | null} [opts.groupId]
 * @returns {string}
 */
export function customerJoinsLine(cafe, opts) {
  const id = nextId(cafe, "c");
  const visitorType = opts.visitorType ?? "dine_in";
  /** @type {Customer} */
  const customer = {
    id,
    name: opts.name,
    personality: opts.personality,
    state: "waiting_in_line",
    chairId: null,
    budgetCents: opts.budgetCents,
    spentCents: 0,
    hunger: opts.hunger ?? 5,
    patience: opts.patience ?? 15,
    arrivedTick: cafe.tick,
    waitedTicks: 0,
    satisfaction: 0,
    pos: { x: LAYOUT.door.x, y: LAYOUT.door.y },
    visitorType,
    groupId: opts.groupId ?? null,
    eatingExtraTicks: visitorType === "laptop" ? 12 + Math.floor(Math.random() * 10) : 0,
  };
  cafe.customers[id] = customer;
  cafe.line.push(id);
  const label = visitorType === "pickup" ? "pickup" : visitorType === "laptop" ? "laptop" : "dine-in";
  const grp = customer.groupId ? ` [${customer.groupId}]` : "";
  logEvent(cafe, { who: id, kind: "event", text: `${customer.name} walked in (${label})${grp}` });
  return id;
}

/**
 * @param {CafeState} cafe
 */
function firstAvailableChair(cafe) {
  return cafe.chairs.find((ch) => ch.occupantId == null) ?? null;
}

export function seatNextFromLine(cafe) {
  const customerId = cafe.line[0];
  if (customerId == null) return false;
  const customer = cafe.customers[customerId];
  if (!customer) return false;

  // Pickup customers skip chairs and go to the counter area.
  if (customer.visitorType === "pickup") {
    cafe.line.shift();
    customer.state = "at_counter";
    customer.chairId = null;
    customer.waitedTicks = 0;
    logEvent(cafe, { who: customerId, kind: "event", text: `${customer.name} at pickup counter` });
    return true;
  }

  // Dine-in / laptop need a chair.
  const chair = firstAvailableChair(cafe);
  if (!chair) return false;
  cafe.line.shift();

  chair.occupantId = customerId;
  customer.chairId = chair.id;
  customer.state = "seated";
  customer.waitedTicks = 0;
  logEvent(cafe, { who: customerId, kind: "event", text: `${customer.name} sat at ${chair.id}` });
  return true;
}

/**
 * Place an order. Consumes ingredients up-front; returns null if anything is short.
 * @param {CafeState} cafe
 * @param {string} customerId
 * @param {Array<{ menuItemId: string, quantity: number }>} lineItems
 * @returns {string | null}
 */
export function placeOrder(cafe, customerId, lineItems) {
  const customer = cafe.customers[customerId];
  if (!customer || !lineItems.length) return null;

  let totalCents = 0;
  for (const line of lineItems) {
    const item = getMenuItemById(cafe, line.menuItemId);
    if (!item || line.quantity < 1) return null;
    if (!item.active) return null;
    if (!hasIngredientsFor(cafe.ingredients, item.recipe, line.quantity)) return null;
    totalCents += item.priceCents * line.quantity;
  }
  if (totalCents > customer.budgetCents - customer.spentCents) return null;

  // Commit: consume ingredients for every line.
  for (const line of lineItems) {
    const item = getMenuItemById(cafe, line.menuItemId);
    if (item) consumeIngredients(cafe.ingredients, item.recipe, line.quantity);
  }

  const orderId = nextId(cafe, "o");
  /** @type {Order} */
  const order = {
    id: orderId,
    customerId,
    items: lineItems.map((l) => ({ menuItemId: l.menuItemId, quantity: l.quantity })),
    status: "queued",
    placedAtTick: cafe.tick,
    preparedBy: null,
    servedBy: null,
    totalCents,
    tipCents: 0,
  };
  cafe.orders[orderId] = order;
  cafe.orderQueue.push(orderId);
  customer.state = "waiting_for_food";
  customer.waitedTicks = 0;
  logEvent(cafe, {
    who: customerId,
    kind: "action",
    text: `${customer.name} ordered ${summarizeItems(cafe, order.items)} ($${(totalCents / 100).toFixed(2)})`,
  });
  return orderId;
}

/**
 * @param {CafeState} cafe
 * @param {Order["items"]} items
 */
function summarizeItems(cafe, items) {
  return items
    .map((i) => {
      const m = getMenuItemById(cafe, i.menuItemId);
      return `${i.quantity}×${m?.name ?? i.menuItemId}`;
    })
    .join(", ");
}

/**
 * @param {CafeState} cafe
 * @param {string} staffId
 * @returns {string | null}
 */
export function claimNextOrder(cafe, staffId) {
  const staff = cafe.staff[staffId];
  if (!staff) return null;
  if (staff.busyUntilTick > cafe.tick) return null;

  const wantsCategory = staff.role === "barista" ? "drink" : staff.role === "cook" ? "food" : null;
  if (!wantsCategory) return null;

  const idx = cafe.orderQueue.findIndex((oid) => {
    const o = cafe.orders[oid];
    if (!o) return false;
    return o.items.some((li) => getMenuItemById(cafe, li.menuItemId)?.category === wantsCategory);
  });
  if (idx < 0) return null;

  const [orderId] = cafe.orderQueue.splice(idx, 1);
  const order = cafe.orders[orderId];
  if (!order) return null;

  order.status = "in_progress";
  order.preparedBy = staffId;
  order.startedAtTick = cafe.tick;

  let prep = 0;
  for (const li of order.items) {
    const m = getMenuItemById(cafe, li.menuItemId);
    if (!m) continue;
    if (m.category === wantsCategory) {
      prep += m.prepTicks * li.quantity;
    }
  }
  const energyFactor = Math.max(0.5, 1.4 - staff.energy * 0.08);
  prep = Math.max(1, Math.round(prep * energyFactor));

  staff.busyUntilTick = cafe.tick + prep;
  staff.currentTask = `preparing ${orderId}`;
  staff.currentOrderId = orderId;
  logEvent(cafe, {
    who: staffId,
    kind: "action",
    text: `${staff.name} started ${orderId} (~${prep}t)`,
  });
  return orderId;
}

/** @param {CafeState} cafe */
export function tickKitchen(cafe) {
  for (const s of Object.values(cafe.staff)) {
    if (s.currentOrderId && s.busyUntilTick <= cafe.tick) {
      const order = cafe.orders[s.currentOrderId];
      if (order && order.status === "in_progress") {
        order.status = "ready";
        order.readyAtTick = cafe.tick;
        logEvent(cafe, { who: s.id, kind: "action", text: `${s.name} finished ${order.id}` });
      }
      s.currentTask = null;
      s.currentOrderId = null;
    }
  }
}

/**
 * Server sets up a delivery; finalized by completePendingDeliveries once they reach the chair.
 * @param {CafeState} cafe
 * @param {string} staffId
 * @param {string} orderId
 */
export function serveOrder(cafe, staffId, orderId) {
  const staff = cafe.staff[staffId];
  const order = cafe.orders[orderId];
  if (!staff || !order) return false;
  if (order.status !== "ready") return false;
  // Don't start a new delivery if one is already in flight for this server.
  if (staff.role === "server" && staff.pendingDeliveryOrderId) return false;

  const customer = cafe.customers[order.customerId];

  if (staff.role === "server") {
    if (customer?.chairId) {
      staff.pendingDeliveryOrderId = orderId;
      staff.pendingDeliveryChairId = customer.chairId;
      staff.currentTask = `delivering ${orderId}`;
      return true;
    }
    if (customer?.state === "at_counter" || customer?.visitorType === "pickup") {
      staff.pendingDeliveryOrderId = orderId;
      staff.pendingDeliveryChairId = "counter";
      staff.currentTask = `handing off ${orderId} (pickup)`;
      return true;
    }
  }

  return finalizeServe(cafe, staff, order);
}

/**
 * @param {CafeState} cafe
 * @param {StaffMember} staff
 * @param {Order} order
 */
function finalizeServe(cafe, staff, order) {
  order.status = "served";
  order.servedBy = staff.id;
  order.servedAtTick = cafe.tick;

  const customer = cafe.customers[order.customerId];
  if (customer) {
    // Pickup customers grab and go; dine-in/laptop transition into eating.
    customer.state = customer.visitorType === "pickup" ? "done" : "eating";
    customer.spentCents += order.totalCents;
    customer.waitedTicks = 0;
    const waitTicks = cafe.tick - order.placedAtTick;
    customer.satisfaction += waitTicks < 6 ? 2 : waitTicks < 12 ? 0 : -2;
    if (customer.state === "done") {
      cafe.economy.customersServed += 1;
    }
  }
  cafe.economy.cashCents += order.totalCents;
  cafe.economy.revenueCents += order.totalCents;

  staff.busyUntilTick = cafe.tick + 1;
  staff.currentTask = `served ${order.id}`;
  staff.pendingDeliveryChairId = null;
  staff.pendingDeliveryOrderId = null;
  logEvent(cafe, {
    who: staff.id,
    kind: "action",
    text: `${staff.name} served ${order.id} to ${customer?.name ?? "?"} ($${(order.totalCents / 100).toFixed(2)})`,
  });
  return true;
}

/** @param {CafeState} cafe */
export function completePendingDeliveries(cafe) {
  for (const s of Object.values(cafe.staff)) {
    if (s.role !== "server" || !s.pendingDeliveryOrderId || !s.pendingDeliveryChairId) continue;
    let targetPos = null;
    if (s.pendingDeliveryChairId === "counter") {
      targetPos = LAYOUT.pickupCounter;
    } else {
      const chairIdx = cafe.chairs.findIndex((c) => c.id === s.pendingDeliveryChairId);
      if (chairIdx >= 0) targetPos = LAYOUT.chairs[chairIdx];
    }
    if (!targetPos) {
      s.pendingDeliveryChairId = null;
      s.pendingDeliveryOrderId = null;
      continue;
    }
    if (s.pos.x === targetPos.x && s.pos.y === targetPos.y) {
      const order = cafe.orders[s.pendingDeliveryOrderId];
      if (order && order.status === "ready") {
        finalizeServe(cafe, s, order);
      } else {
        s.pendingDeliveryChairId = null;
        s.pendingDeliveryOrderId = null;
      }
    }
  }
}

/**
 * @param {CafeState} cafe
 * @param {string} customerId
 * @param {number} tipCents
 */
export function customerTips(cafe, customerId, tipCents) {
  const customer = cafe.customers[customerId];
  if (!customer) return false;
  if (tipCents <= 0) return false;
  if (customer.spentCents + tipCents > customer.budgetCents) {
    tipCents = Math.max(0, customer.budgetCents - customer.spentCents);
    if (tipCents <= 0) return false;
  }
  customer.spentCents += tipCents;
  cafe.economy.tipsCents += tipCents;
  cafe.economy.cashCents += tipCents;
  logEvent(cafe, {
    who: customerId,
    kind: "money",
    text: `${customer.name} tipped $${(tipCents / 100).toFixed(2)}`,
  });
  return true;
}

/**
 * @param {CafeState} cafe
 * @param {string} customerId
 * @param {"happy" | "angry" | "priced_out" | "neutral"} mood
 */
export function customerLeaves(cafe, customerId, mood = "neutral") {
  const customer = cafe.customers[customerId];
  if (!customer) return false;
  if (customer.chairId) {
    const chair = cafe.chairs.find((c) => c.id === customer.chairId);
    if (chair) chair.occupantId = null;
  }
  const li = cafe.line.indexOf(customerId);
  if (li !== -1) cafe.line.splice(li, 1);
  customer.chairId = null;
  customer.state = mood === "angry" ? "left_angry" : "done";
  if (mood === "angry" || mood === "priced_out") {
    cafe.economy.customersLost += 1;
  } else if (customer.spentCents > 0) {
    cafe.economy.customersServed += 1;
  }
  const label =
    mood === "priced_out" ? "prices too high" :
    mood === "angry" ? "angry" :
    mood === "happy" ? "happy" : "neutral";
  logEvent(cafe, {
    who: customerId,
    kind: "event",
    text: `${customer.name} left (${label}) — spent $${(customer.spentCents / 100).toFixed(2)}`,
  });
  return true;
}

/** @param {CafeState} cafe */
export function gcCustomers(cafe) {
  for (const c of Object.values(cafe.customers)) {
    if (c.state === "done" || c.state === "left_angry") {
      delete cafe.customers[c.id];
    }
  }
}

/**
 * Manager orders ingredients from the supplier. Charges cost up-front; stock arrives
 * after the ingredient's leadTicks.
 * @param {CafeState} cafe
 * @param {string} ingredientId
 * @param {number} quantity
 * @param {string} [orderedBy]  Staff id for logging.
 */
export function orderIngredient(cafe, ingredientId, quantity, orderedBy = "sys") {
  const ing = getIngredient(ingredientId);
  if (!ing) return false;
  if (quantity <= 0) return false;
  const cost = ing.unitPriceCents * quantity;
  if (cafe.economy.cashCents < cost) return false;

  cafe.economy.cashCents -= cost;
  cafe.economy.ingredientsSpentCents += cost;

  const id = nextId(cafe, "del");
  cafe.ingredients.pending.push({
    id,
    ingredientId,
    quantity,
    costCents: cost,
    arriveAtTick: cafe.tick + ing.leadTicks,
    orderedBy,
  });
  logEvent(cafe, {
    who: orderedBy,
    kind: "money",
    text: `Ordered ${quantity}× ${ing.name} for $${(cost / 100).toFixed(2)} (arrives t${cafe.tick + ing.leadTicks})`,
  });
  return true;
}

/**
 * Each tick: move any pending deliveries whose arriveAtTick has passed into available stock.
 * @param {CafeState} cafe
 */
export function processArrivals(cafe) {
  const stillPending = [];
  for (const d of cafe.ingredients.pending) {
    if (d.arriveAtTick <= cafe.tick) {
      cafe.ingredients.available[d.ingredientId] = (cafe.ingredients.available[d.ingredientId] ?? 0) + d.quantity;
      const ing = getIngredient(d.ingredientId);
      logEvent(cafe, {
        who: "sys",
        kind: "event",
        text: `Delivered ${d.quantity}× ${ing?.name ?? d.ingredientId}`,
      });
    } else {
      stillPending.push(d);
    }
  }
  cafe.ingredients.pending = stillPending;
}

/**
 * @param {CafeState} cafe
 * @param {string} menuItemId
 * @param {number} newPriceCents
 */
export function changePrice(cafe, menuItemId, newPriceCents) {
  const item = getMenuItemById(cafe, menuItemId);
  if (!item) return false;
  if (newPriceCents < 50 || newPriceCents > 10000) return false;
  const old = item.priceCents;
  item.priceCents = newPriceCents;
  logEvent(cafe, {
    who: "sys",
    kind: "money",
    text: `${item.name} price $${(old / 100).toFixed(2)} → $${(newPriceCents / 100).toFixed(2)}`,
  });
  return true;
}

/**
 * Permanently hide a menu item from customers. The item stays in state (orders
 * already placed can still resolve) but is filtered out of menus and TUI.
 * @param {CafeState} cafe
 * @param {string} menuItemId
 */
export function removeMenuItem(cafe, menuItemId) {
  const item = getMenuItemById(cafe, menuItemId);
  if (!item) return false;
  if (!item.active) return false;
  item.active = false;
  logEvent(cafe, { who: "sys", kind: "event", text: `${item.name} pulled from the menu` });
  return true;
}

/**
 * Create a new menu item. Recipe must reference ingredients in the catalogue.
 * @param {CafeState} cafe
 * @param {Object} spec
 * @param {string} spec.name
 * @param {"drink" | "food"} spec.category
 * @param {number} spec.priceCents
 * @param {number} spec.prepTicks
 * @param {import("./ingredients.js").RecipeLine[]} spec.recipe
 */
export function createMenuItem(cafe, spec) {
  if (!spec?.name) return null;
  if (!["drink", "food"].includes(spec.category)) return null;
  if (!Array.isArray(spec.recipe) || spec.recipe.length === 0) return null;
  for (const line of spec.recipe) {
    if (!getIngredient(line.ingredientId)) return null;
    if (!(line.quantity > 0)) return null;
  }
  if (!(spec.priceCents >= 50 && spec.priceCents <= 10000)) return null;
  if (!(spec.prepTicks >= 1 && spec.prepTicks <= 30)) return null;

  const id = nextId(cafe, "m");
  /** @type {MenuItem} */
  const item = {
    id,
    name: spec.name.slice(0, 30),
    priceCents: spec.priceCents,
    costCents: recipeCostCents(spec.recipe),
    prepTicks: spec.prepTicks,
    category: spec.category,
    active: true,
    recipe: spec.recipe.map((r) => ({ ingredientId: r.ingredientId, quantity: Math.max(1, Math.floor(r.quantity)) })),
  };
  cafe.menu.push(item);
  logEvent(cafe, {
    who: "sys",
    kind: "event",
    text: `New menu item: ${item.name} ($${(item.priceCents / 100).toFixed(2)}, ${item.category})`,
  });
  return id;
}

/**
 * @param {CafeState} cafe
 * @param {Omit<StaffMember, "id" | "hiredAtTick" | "busyUntilTick" | "currentTask" | "currentOrderId" | "energy" | "pos" | "pendingDeliveryChairId" | "pendingDeliveryOrderId">} template
 */
export function hireStaff(cafe, template) {
  const id = nextId(cafe, "staff");
  const home = LAYOUT.stations[template.role] ?? LAYOUT.stations.server;
  /** @type {StaffMember} */
  const s = {
    id,
    name: template.name,
    personality: template.personality,
    role: template.role,
    wagePerTick: template.wagePerTick,
    energy: 8,
    hiredAtTick: cafe.tick,
    busyUntilTick: 0,
    currentTask: null,
    currentOrderId: null,
    pos: { x: home.x, y: home.y },
    pendingDeliveryChairId: null,
    pendingDeliveryOrderId: null,
  };
  cafe.staff[id] = s;
  logEvent(cafe, { who: "sys", kind: "event", text: `Hired ${s.name} (${s.role}) at $${(s.wagePerTick / 100).toFixed(2)}/t` });
  return id;
}

/**
 * @param {CafeState} cafe
 * @param {string} staffId
 */
export function fireStaff(cafe, staffId) {
  const s = cafe.staff[staffId];
  if (!s) return false;
  if (s.role === "manager" || s.role === "owner") return false;
  if (Object.keys(cafe.staff).length <= 3) return false;
  delete cafe.staff[staffId];
  logEvent(cafe, { who: "sys", kind: "event", text: `${s.name} (${s.role}) was let go` });
  return true;
}

/**
 * @param {CafeState} cafe
 * @returns {string[]}
 */
export function agePatience(cafe) {
  /** @type {string[]} */
  const snapped = [];
  for (const c of Object.values(cafe.customers)) {
    if (c.state === "done" || c.state === "left_angry" || c.state === "eating") continue;
    c.waitedTicks += 1;
    if (c.waitedTicks > c.patience) {
      snapped.push(c.id);
    }
  }
  return snapped;
}
