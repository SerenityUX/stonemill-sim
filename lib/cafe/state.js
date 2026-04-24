import { createDefaultStaff, DEFAULT_MENU } from "./defaults.js";
import { createIngredientsState, recipeCostCents } from "./ingredients.js";

/**
 * @typedef {(
 *   | "waiting_in_line"
 *   | "seated"            Dine-in or laptop customer at a chair.
 *   | "at_counter"        Pickup customer at the counter.
 *   | "ordered"
 *   | "waiting_for_food"
 *   | "eating"
 *   | "done"
 *   | "left_angry"
 * )} CustomerState
 */

/**
 * @typedef {("dine_in" | "pickup" | "laptop")} VisitorType
 */

/**
 * @typedef {Object} Point
 * @property {number} x
 * @property {number} y
 */

/**
 * @typedef {Object} Customer
 * @property {string} id
 * @property {string} name
 * @property {string} personality  Free-form traits the LLM sees in its system prompt.
 * @property {CustomerState} state
 * @property {string | null} chairId
 * @property {number} budgetCents  What they brought with them.
 * @property {number} spentCents   Running total spent at cafe.
 * @property {number} hunger       0-10; affects patience and willingness to pay.
 * @property {number} patience     Ticks willing to wait without service before getting grumpy.
 * @property {number} arrivedTick
 * @property {number} waitedTicks  Ticks since last significant event (joined line, ordered, etc).
 * @property {number} satisfaction -10..10 running sentiment, shapes tips and return visits.
 * @property {Point} pos           Current grid position (cells).
 * @property {VisitorType} visitorType  dine_in (seated meal), pickup (counter to-go), laptop (long stay).
 * @property {string | null} groupId    Customers with the same groupId came in together.
 * @property {number} [eatingExtraTicks]  Extra time a laptop user lingers after being served.
 */

/**
 * @typedef {Object} Chair
 * @property {string} id
 * @property {string | null} occupantId
 */

/**
 * @typedef {Object} MenuItem
 * @property {string} id
 * @property {string} name
 * @property {number} priceCents
 * @property {number} costCents   Computed from recipe; re-derived when recipe changes.
 * @property {number} prepTicks   Base ticks to prepare one unit.
 * @property {"drink" | "food"} category
 * @property {boolean} active     If false, customers can't order it and it's not shown as available.
 * @property {import("./ingredients.js").RecipeLine[]} recipe
 */

/**
 * @typedef {Object} OrderLine
 * @property {string} menuItemId
 * @property {number} quantity
 */

/**
 * @typedef {(
 *   | "pending"
 *   | "queued"
 *   | "in_progress"
 *   | "ready"
 *   | "served"
 *   | "paid"
 * )} OrderStatus
 */

/**
 * @typedef {Object} Order
 * @property {string} id
 * @property {string} customerId
 * @property {OrderLine[]} items
 * @property {OrderStatus} status
 * @property {number} placedAtTick
 * @property {number} [startedAtTick]
 * @property {number} [readyAtTick]
 * @property {number} [servedAtTick]
 * @property {string | null} preparedBy  Staff id who is / did prepare it.
 * @property {string | null} servedBy
 * @property {number} totalCents
 * @property {number} tipCents
 */

/**
 * @typedef {("barista" | "cook" | "server" | "manager" | "owner")} StaffRole
 */

/**
 * @typedef {Object} StaffMember
 * @property {string} id
 * @property {string} name
 * @property {string} personality
 * @property {StaffRole} role
 * @property {number} wagePerTick   Cents paid each tick.
 * @property {number} energy        0-10; low energy = slower/worse service.
 * @property {number} hiredAtTick
 * @property {number} busyUntilTick  Tick at which current task finishes.
 * @property {string | null} currentTask  Human-readable description for TUI.
 * @property {string | null} currentOrderId
 * @property {Point} pos            Current grid position.
 * @property {string | null} [pendingDeliveryChairId]  Server walking toward a chair to serve an order.
 * @property {string | null} [pendingDeliveryOrderId]
 */

/**
 * @typedef {Object} LogEntry
 * @property {number} tick
 * @property {string} who          Agent id or "sys".
 * @property {string} kind         "speech" | "action" | "event" | "money"
 * @property {string} text
 */

/**
 * @typedef {Object} Economy
 * @property {number} cashCents          Current cafe bank balance.
 * @property {number} revenueCents       Gross revenue this run.
 * @property {number} tipsCents          Tips received this run.
 * @property {number} wagesPaidCents     Total wages paid out.
 * @property {number} ingredientsSpentCents  Total spent on inventory.
 * @property {number} customersServed
 * @property {number} customersLost      Left angry or walked away from line.
 */

/**
 * @typedef {Object} CafeState
 * @property {number} tick
 * @property {number} _seq
 * @property {Record<string, Customer>} customers
 * @property {Chair[]} chairs
 * @property {string[]} line          Customer ids waiting for a table.
 * @property {MenuItem[]} menu        The active catalogue (see MenuItem.active).
 * @property {import("./ingredients.js").IngredientsState} ingredients
 * @property {Record<string, Order>} orders
 * @property {Record<string, StaffMember>} staff
 * @property {string[]} orderQueue
 * @property {Economy} economy
 * @property {LogEntry[]} log         Capped event log, newest last.
 * @property {number} logCap
 */

/**
 * @param {Object} [options]
 * @param {number} [options.chairCount]
 * @param {MenuItem[]} [options.menu]
 * @param {StaffMember[]} [options.staff]
 * @param {number} [options.startingCashCents]
 * @returns {CafeState}
 */
export function createCafeState(options = {}) {
  const {
    chairCount = 6,
    menu = DEFAULT_MENU,
    staff = createDefaultStaff(),
    startingCashCents = 50_000,
  } = options;

  /** @type {Record<string, StaffMember>} */
  const staffById = Object.create(null);
  for (const s of staff) {
    staffById[s.id] = s;
  }

  // Deep-copy menu and ensure costCents reflects the recipe (so data file stays in sync).
  const initialMenu = menu.map((m) => {
    const copy = { ...m, recipe: (m.recipe ?? []).map((r) => ({ ...r })) };
    if (copy.recipe.length) copy.costCents = recipeCostCents(copy.recipe);
    if (typeof copy.active !== "boolean") copy.active = true;
    return copy;
  });

  return {
    tick: 0,
    _seq: 0,
    customers: Object.create(null),
    chairs: Array.from({ length: chairCount }, (_, i) => ({
      id: `chair-${i + 1}`,
      occupantId: null,
    })),
    line: [],
    menu: initialMenu,
    ingredients: createIngredientsState(),
    orders: Object.create(null),
    staff: staffById,
    orderQueue: [],
    economy: {
      cashCents: startingCashCents,
      revenueCents: 0,
      tipsCents: 0,
      wagesPaidCents: 0,
      ingredientsSpentCents: 0,
      customersServed: 0,
      customersLost: 0,
    },
    log: [],
    logCap: 200,
  };
}

/**
 * @param {CafeState} cafe
 * @param {string} [prefix]
 * @returns {string}
 */
export function nextId(cafe, prefix = "id") {
  return `${prefix}-${++cafe._seq}`;
}

/**
 * @param {CafeState} cafe
 * @param {string} id
 * @returns {MenuItem | undefined}
 */
export function getMenuItemById(cafe, id) {
  return cafe.menu.find((m) => m.id === id);
}

/**
 * Append a line to the rolling event log.
 * @param {CafeState} cafe
 * @param {Omit<LogEntry, "tick">} entry
 */
export function logEvent(cafe, entry) {
  cafe.log.push({ tick: cafe.tick, ...entry });
  if (cafe.log.length > cafe.logCap) {
    cafe.log.splice(0, cafe.log.length - cafe.logCap);
  }
}
