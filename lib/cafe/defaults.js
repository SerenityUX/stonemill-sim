/** @import { MenuItem, StaffMember } from "./state.js" */
import { LAYOUT } from "./layout.js";

/**
 * Stonemill Matcha menu. Prices in cents.
 * `recipe` lists ingredients consumed per unit — see ingredients.js catalogue.
 * costCents is recomputed from recipe when the cafe boots.
 * prepTicks is the base time one unit ties up the responsible staff member;
 * staff energy scales actual busy ticks (see `claimNextOrder` in operations.js).
 * category picks which staff role prepares it (drink = barista, food = cook).
 * @type {MenuItem[]}
 */
export const DEFAULT_MENU = [
  // DRINKS (barista prepares). Simple recipes: base tea/matcha + milk + sugar.
  { id: "m-matcha-latte",     name: "Matcha Latte",        priceCents:  625, costCents: 0, prepTicks: 3, category: "drink", active: true,
    recipe: [{ ingredientId: "ing-matcha", quantity: 1 }, { ingredientId: "ing-milk", quantity: 4 }, { ingredientId: "ing-sugar", quantity: 1 }] },
  { id: "m-ginger-matcha",    name: "Ginger Matcha Latte", priceCents:  650, costCents: 0, prepTicks: 3, category: "drink", active: true,
    recipe: [{ ingredientId: "ing-matcha", quantity: 1 }, { ingredientId: "ing-milk", quantity: 4 }, { ingredientId: "ing-sugar", quantity: 1 }, { ingredientId: "ing-ginger", quantity: 1 }] },
  { id: "m-rose-matcha",      name: "Rose Matcha Latte",   priceCents:  650, costCents: 0, prepTicks: 3, category: "drink", active: true,
    recipe: [{ ingredientId: "ing-matcha", quantity: 1 }, { ingredientId: "ing-milk", quantity: 4 }, { ingredientId: "ing-sugar", quantity: 1 }, { ingredientId: "ing-rose", quantity: 1 }] },
  { id: "m-hojicha-latte",    name: "Hojicha Latte",       priceCents:  600, costCents: 0, prepTicks: 3, category: "drink", active: true,
    recipe: [{ ingredientId: "ing-hojicha", quantity: 1 }, { ingredientId: "ing-milk", quantity: 4 }, { ingredientId: "ing-sugar", quantity: 1 }] },
  { id: "m-black-sesame",     name: "Black Sesame Latte",  priceCents:  725, costCents: 0, prepTicks: 4, category: "drink", active: true,
    recipe: [{ ingredientId: "ing-matcha", quantity: 1 }, { ingredientId: "ing-milk", quantity: 4 }, { ingredientId: "ing-sugar", quantity: 1 }, { ingredientId: "ing-sesame", quantity: 1 }] },
  { id: "m-strawberry-latte", name: "Strawberry Latte",    priceCents:  725, costCents: 0, prepTicks: 4, category: "drink", active: true,
    recipe: [{ ingredientId: "ing-matcha", quantity: 1 }, { ingredientId: "ing-milk", quantity: 3 }, { ingredientId: "ing-sugar", quantity: 1 }, { ingredientId: "ing-strawberry", quantity: 2 }] },
  { id: "m-yuzu-ade",         name: "Strawberry Yuzu-ade", priceCents:  550, costCents: 0, prepTicks: 3, category: "drink", active: true,
    recipe: [{ ingredientId: "ing-strawberry", quantity: 2 }, { ingredientId: "ing-yuzu", quantity: 1 }, { ingredientId: "ing-sugar", quantity: 1 }] },
  { id: "m-hojicha-palmer",   name: "Hojicha Palmer",      priceCents:  575, costCents: 0, prepTicks: 3, category: "drink", active: true,
    recipe: [{ ingredientId: "ing-hojicha", quantity: 1 }, { ingredientId: "ing-yuzu", quantity: 1 }, { ingredientId: "ing-sugar", quantity: 1 }] },
  { id: "m-mizudashi",        name: "Mizudashi Cold Brew", priceCents:  550, costCents: 0, prepTicks: 2, category: "drink", active: true,
    recipe: [{ ingredientId: "ing-matcha", quantity: 1 }] },
  { id: "m-sparkling-matcha", name: "Sparkling Matcha",    priceCents:  550, costCents: 0, prepTicks: 3, category: "drink", active: true,
    recipe: [{ ingredientId: "ing-matcha", quantity: 1 }, { ingredientId: "ing-sugar", quantity: 1 }] },
  { id: "m-whisked-matcha",   name: "Hand Whisked Matcha", priceCents: 1000, costCents: 0, prepTicks: 5, category: "drink", active: true,
    recipe: [{ ingredientId: "ing-matcha", quantity: 2 }, { ingredientId: "ing-egg", quantity: 1 }, { ingredientId: "ing-yuzu", quantity: 1 }, { ingredientId: "ing-sugar", quantity: 1 }] },
  { id: "m-matchacano",       name: "Matchacano",          priceCents:  550, costCents: 0, prepTicks: 3, category: "drink", active: true,
    recipe: [{ ingredientId: "ing-matcha", quantity: 1 }] },
  { id: "m-brewed-tea",       name: "Brewed Tea",          priceCents:  600, costCents: 0, prepTicks: 2, category: "drink", active: true,
    recipe: [{ ingredientId: "ing-hojicha", quantity: 1 }] },

  // KITCHEN MAINS (cook prepares).
  { id: "m-katsu-sando",      name: "Katsu Sando",         priceCents: 1950, costCents: 0, prepTicks: 10, category: "food", active: true,
    recipe: [{ ingredientId: "ing-chicken", quantity: 1 }, { ingredientId: "ing-panko", quantity: 2 }, { ingredientId: "ing-bread", quantity: 2 }, { ingredientId: "ing-cabbage", quantity: 1 }, { ingredientId: "ing-mayo", quantity: 1 }] },
  { id: "m-tamago-sando",     name: "Tamago Sando",        priceCents: 1300, costCents: 0, prepTicks:  7, category: "food", active: true,
    recipe: [{ ingredientId: "ing-egg", quantity: 3 }, { ingredientId: "ing-bread", quantity: 2 }, { ingredientId: "ing-mayo", quantity: 1 }] },
  { id: "m-kale-salad",       name: "Baby Kale Salad",     priceCents: 1300, costCents: 0, prepTicks:  6, category: "food", active: true,
    recipe: [{ ingredientId: "ing-kale", quantity: 2 }, { ingredientId: "ing-cabbage", quantity: 1 }, { ingredientId: "ing-mayo", quantity: 1 }] },
  { id: "m-katsu-curry",      name: "Chicken Katsu Curry", priceCents: 2300, costCents: 0, prepTicks: 12, category: "food", active: true,
    recipe: [{ ingredientId: "ing-chicken", quantity: 2 }, { ingredientId: "ing-panko", quantity: 2 }, { ingredientId: "ing-rice", quantity: 2 }] },
  { id: "m-matchazuke",       name: "Matchazuke",          priceCents: 1900, costCents: 0, prepTicks:  8, category: "food", active: true,
    recipe: [{ ingredientId: "ing-matcha", quantity: 1 }, { ingredientId: "ing-rice", quantity: 2 }, { ingredientId: "ing-chicken", quantity: 1 }] },
  { id: "m-chicken-okayu",    name: "Chicken Okayu",       priceCents: 1700, costCents: 0, prepTicks: 10, category: "food", active: true,
    recipe: [{ ingredientId: "ing-chicken", quantity: 1 }, { ingredientId: "ing-rice", quantity: 2 }, { ingredientId: "ing-egg", quantity: 1 }] },
  { id: "m-granola-yogurt",   name: "Granola & Yogurt",    priceCents: 1100, costCents: 0, prepTicks:  4, category: "food", active: true,
    recipe: [{ ingredientId: "ing-granola", quantity: 1 }, { ingredientId: "ing-yogurt", quantity: 1 }, { ingredientId: "ing-strawberry", quantity: 1 }] },

  // SIDES.
  { id: "m-miso-soup",        name: "Veggie Miso Soup",    priceCents:  800, costCents: 0, prepTicks: 5, category: "food", active: true,
    recipe: [{ ingredientId: "ing-cabbage", quantity: 2 }] },
  { id: "m-small-salad",      name: "Small Salad",         priceCents:  400, costCents: 0, prepTicks: 3, category: "food", active: true,
    recipe: [{ ingredientId: "ing-kale", quantity: 1 }, { ingredientId: "ing-cabbage", quantity: 1 }] },
  { id: "m-rice",             name: "Rice",                priceCents:  300, costCents: 0, prepTicks: 4, category: "food", active: true,
    recipe: [{ ingredientId: "ing-rice", quantity: 2 }] },
  { id: "m-onsen-egg",        name: "Onsen Egg",           priceCents:  200, costCents: 0, prepTicks: 3, category: "food", active: true,
    recipe: [{ ingredientId: "ing-egg", quantity: 1 }] },

  // SWEETS (cook plates from case).
  { id: "m-cream-pie",        name: "Matcha Cream Pie",         priceCents: 1000, costCents: 0, prepTicks: 2, category: "food", active: true,
    recipe: [{ ingredientId: "ing-matcha", quantity: 1 }, { ingredientId: "ing-cream", quantity: 1 }, { ingredientId: "ing-flour", quantity: 1 }, { ingredientId: "ing-sugar", quantity: 1 }] },
  { id: "m-roll-cake",        name: "Matcha Chestnut Roll",     priceCents:  800, costCents: 0, prepTicks: 2, category: "food", active: true,
    recipe: [{ ingredientId: "ing-matcha", quantity: 1 }, { ingredientId: "ing-chestnut", quantity: 1 }, { ingredientId: "ing-cream", quantity: 1 }, { ingredientId: "ing-flour", quantity: 1 }] },
  { id: "m-cheesecake",       name: "Souffle Cheesecake",       priceCents:  800, costCents: 0, prepTicks: 2, category: "food", active: true,
    recipe: [{ ingredientId: "ing-cream", quantity: 1 }, { ingredientId: "ing-egg", quantity: 2 }, { ingredientId: "ing-flour", quantity: 1 }, { ingredientId: "ing-sugar", quantity: 1 }] },
  { id: "m-cream-puff",       name: "Black Sesame Cream Puff",  priceCents:  800, costCents: 0, prepTicks: 2, category: "food", active: true,
    recipe: [{ ingredientId: "ing-sesame", quantity: 1 }, { ingredientId: "ing-cream", quantity: 1 }, { ingredientId: "ing-flour", quantity: 1 }] },
  { id: "m-wcc-cookie",       name: "Matcha WCC Cookie",        priceCents:  400, costCents: 0, prepTicks: 1, category: "food", active: true,
    recipe: [{ ingredientId: "ing-matcha", quantity: 1 }, { ingredientId: "ing-chocolate", quantity: 1 }, { ingredientId: "ing-flour", quantity: 1 }] },
  { id: "m-rusk",             name: "Rusk",                     priceCents:  600, costCents: 0, prepTicks: 2, category: "food", active: true,
    recipe: [{ ingredientId: "ing-bread", quantity: 1 }, { ingredientId: "ing-sugar", quantity: 1 }] },
  { id: "m-miso-granola",     name: "Maple Miso Granola",       priceCents: 1200, costCents: 0, prepTicks: 2, category: "food", active: true,
    recipe: [{ ingredientId: "ing-granola", quantity: 2 }, { ingredientId: "ing-sugar", quantity: 1 }] },
];

function stationPos(role) {
  const p = LAYOUT.stations[role] ?? LAYOUT.stations.server;
  return { x: p.x, y: p.y };
}

export function createDefaultStaff() {
  return [
    {
      id: "staff-1",
      name: "Avery",
      personality: "Warm, efficient barista who takes pride in latte art.",
      role: "barista",
      wagePerTick: 15,
      energy: 8,
      hiredAtTick: 0,
      busyUntilTick: 0,
      currentTask: null,
      currentOrderId: null,
      pos: stationPos("barista"),
      pendingDeliveryChairId: null,
      pendingDeliveryOrderId: null,
    },
    {
      id: "staff-2",
      name: "Jordan",
      personality: "Gruff but skilled cook. Hates wasted ingredients.",
      role: "cook",
      wagePerTick: 18,
      energy: 7,
      hiredAtTick: 0,
      busyUntilTick: 0,
      currentTask: null,
      currentOrderId: null,
      pos: stationPos("cook"),
      pendingDeliveryChairId: null,
      pendingDeliveryOrderId: null,
    },
    {
      id: "staff-3",
      name: "Riley",
      personality: "Chatty server who remembers regulars.",
      role: "server",
      wagePerTick: 12,
      energy: 9,
      hiredAtTick: 0,
      busyUntilTick: 0,
      currentTask: null,
      currentOrderId: null,
      pos: stationPos("server"),
      pendingDeliveryChairId: null,
      pendingDeliveryOrderId: null,
    },
    {
      id: "staff-manager",
      name: "Sam",
      personality: "Cost-conscious manager, worried about margins and inventory.",
      role: "manager",
      wagePerTick: 22,
      energy: 10,
      hiredAtTick: 0,
      busyUntilTick: 0,
      currentTask: null,
      currentOrderId: null,
      pos: stationPos("manager"),
      pendingDeliveryChairId: null,
      pendingDeliveryOrderId: null,
    },
    {
      id: "staff-owner",
      name: "Pat",
      personality: "The owner. Obsessed with unit economics. Will not tolerate losing money for long. Ruthless about firing underperformers and trimming deadweight menu items.",
      role: "owner",
      wagePerTick: 30,
      energy: 10,
      hiredAtTick: 0,
      busyUntilTick: 0,
      currentTask: null,
      currentOrderId: null,
      pos: stationPos("owner"),
      pendingDeliveryChairId: null,
      pendingDeliveryOrderId: null,
    },
  ];
}

/**
 * Pools for procedurally generating incoming customers.
 */
export const CUSTOMER_FIRST_NAMES = [
  "Alex", "Blair", "Casey", "Dana", "Eli", "Frankie", "Gabi", "Harper",
  "Indie", "Jules", "Kai", "Lane", "Mika", "Noa", "Ollie", "Parker",
  "Quinn", "Remy", "Sasha", "Toni", "Uma", "Vera", "Wren", "Xan",
  "Yuki", "Zuri",
];

export const CUSTOMER_PERSONALITIES = [
  "A sleep-deprived grad student chasing a deadline. Needs caffeine, impatient.",
  "A retired regular who enjoys slow mornings and gossip.",
  "A remote worker here to camp with a laptop; tips well if left alone.",
  "A tourist with cash burning a hole. Adventurous, loves recommendations.",
  "A parent grabbing a quick snack between errands. Always in a rush.",
  "A finance bro on a call, picky about latte art. Generous tipper if impressed.",
  "A skeptical food blogger evaluating the vibe. Stingy but honest.",
  "A teenager on a strict allowance who tries to look cool.",
  "A construction worker on break, hungry, practical.",
  "An out-of-town artist sketching patrons. Chatty.",
];
