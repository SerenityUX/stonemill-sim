/**
 * Simulated cafe with LLM-driven customer and staff agents.
 */

export {
  createCafeState,
  getMenuItemById,
  logEvent,
  nextId,
} from "./state.js";

export {
  createDefaultStaff,
  CUSTOMER_FIRST_NAMES,
  CUSTOMER_PERSONALITIES,
  DEFAULT_MENU,
} from "./defaults.js";

export {
  INGREDIENT_CATALOGUE,
  createIngredientsState,
  getIngredient,
  hasIngredientsFor,
  recipeCostCents,
} from "./ingredients.js";

export {
  advanceTick,
  agePatience,
  canOrderMenuItem,
  changePrice,
  claimNextOrder,
  completePendingDeliveries,
  createMenuItem,
  customerJoinsLine,
  customerLeaves,
  customerTips,
  fireStaff,
  gcCustomers,
  hireStaff,
  orderIngredient,
  payWages,
  placeOrder,
  processArrivals,
  seatNextFromLine,
  serveOrder,
  tickKitchen,
  toggleMenuItem,
} from "./operations.js";

export { LAYOUT, targetForCustomer, targetForStaff, stepToward } from "./layout.js";
export { busynessMultiplier, cafeClock, clockString, MINUTES_PER_TICK } from "./time.js";

export { runLoop, tickOnce, DEFAULT_SIM_OPTIONS } from "./simulation.js";
export { render, renderFinalSummary, renderToPlainString, renderToString } from "./tui.js";
export { spawnCustomer, runCustomerTurn } from "./agents/customer.js";
export { runStaffTurn } from "./agents/staff.js";
export { runManagerTurn } from "./agents/manager.js";
export { runOwnerTurn } from "./agents/owner.js";
export { createMemory, decide, recordOutcome, DEFAULT_MODEL } from "./agents/openrouter.js";
