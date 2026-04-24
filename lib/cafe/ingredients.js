/**
 * Ingredient catalogue — items the cafe can order from its supplier.
 * The manager orders by ingredient id; each purchase arrives after `leadTicks`.
 * Menu items list recipes that reference these ids.
 */

/**
 * @typedef {Object} Ingredient
 * @property {string} id
 * @property {string} name
 * @property {number} unitPriceCents   Supplier price per unit.
 * @property {number} leadTicks        How long from order to arrival.
 * @property {number} seedStock        Starting on-hand amount when cafe opens.
 */

/**
 * @typedef {Object} RecipeLine
 * @property {string} ingredientId
 * @property {number} quantity
 */

/**
 * @typedef {Object} PendingDelivery
 * @property {string} id
 * @property {string} ingredientId
 * @property {number} quantity
 * @property {number} arriveAtTick
 * @property {number} costCents
 * @property {string} orderedBy       Staff id (usually the manager) that placed it.
 */

/**
 * @typedef {Object} IngredientsState
 * @property {Record<string, number>} available
 * @property {PendingDelivery[]} pending
 */

/** @type {Ingredient[]} */
export const INGREDIENT_CATALOGUE = [
  { id: "ing-matcha",       name: "Matcha powder",    unitPriceCents:  80, leadTicks: 6, seedStock: 25 },
  { id: "ing-hojicha",      name: "Hojicha powder",   unitPriceCents:  50, leadTicks: 6, seedStock: 20 },
  { id: "ing-milk",         name: "Milk",             unitPriceCents:  10, leadTicks: 3, seedStock: 80 },
  { id: "ing-sugar",        name: "Cane sugar",       unitPriceCents:   3, leadTicks: 5, seedStock: 80 },
  { id: "ing-strawberry",   name: "Strawberries",     unitPriceCents:  35, leadTicks: 2, seedStock: 20 },
  { id: "ing-yuzu",         name: "Yuzu",             unitPriceCents:  40, leadTicks: 5, seedStock: 10 },
  { id: "ing-ginger",       name: "Fresh ginger",     unitPriceCents:  15, leadTicks: 4, seedStock: 10 },
  { id: "ing-rose",         name: "Rose water",       unitPriceCents:  30, leadTicks: 5, seedStock: 10 },
  { id: "ing-chicken",      name: "Chicken tenderloin", unitPriceCents: 200, leadTicks: 3, seedStock: 12 },
  { id: "ing-pork",         name: "Pork tenderloin",  unitPriceCents: 200, leadTicks: 3, seedStock: 8 },
  { id: "ing-panko",        name: "Panko",            unitPriceCents:  25, leadTicks: 4, seedStock: 25 },
  { id: "ing-egg",          name: "Eggs",             unitPriceCents:  30, leadTicks: 2, seedStock: 24 },
  { id: "ing-rice",         name: "Rice",             unitPriceCents:  15, leadTicks: 4, seedStock: 40 },
  { id: "ing-bread",        name: "Milk bread",       unitPriceCents:  35, leadTicks: 2, seedStock: 20 },
  { id: "ing-cabbage",      name: "Cabbage",          unitPriceCents:  20, leadTicks: 3, seedStock: 15 },
  { id: "ing-mayo",         name: "Japanese mayo",    unitPriceCents:  20, leadTicks: 5, seedStock: 20 },
  { id: "ing-kale",         name: "Baby kale",        unitPriceCents:  30, leadTicks: 2, seedStock: 15 },
  { id: "ing-cream",        name: "Cream",            unitPriceCents:  40, leadTicks: 2, seedStock: 15 },
  { id: "ing-flour",        name: "Flour",            unitPriceCents:  10, leadTicks: 5, seedStock: 30 },
  { id: "ing-chocolate",    name: "White chocolate",  unitPriceCents:  50, leadTicks: 4, seedStock: 15 },
  { id: "ing-sesame",       name: "Black sesame",     unitPriceCents:  25, leadTicks: 5, seedStock: 15 },
  { id: "ing-granola",      name: "Granola",          unitPriceCents:  25, leadTicks: 3, seedStock: 15 },
  { id: "ing-yogurt",       name: "Yogurt",           unitPriceCents:  25, leadTicks: 2, seedStock: 15 },
  { id: "ing-chestnut",     name: "Chestnut",         unitPriceCents:  60, leadTicks: 5, seedStock: 10 },
];

/**
 * @param {string} id
 * @returns {Ingredient | undefined}
 */
export function getIngredient(id) {
  return INGREDIENT_CATALOGUE.find((i) => i.id === id);
}

/**
 * Compute a recipe's ingredient cost in cents.
 * @param {RecipeLine[]} recipe
 */
export function recipeCostCents(recipe) {
  let c = 0;
  for (const line of recipe) {
    const ing = getIngredient(line.ingredientId);
    if (ing) c += ing.unitPriceCents * line.quantity;
  }
  return c;
}

/**
 * Whether the available stock can cover the recipe (for one unit).
 * @param {IngredientsState} ingredients
 * @param {RecipeLine[]} recipe
 * @param {number} [units]
 */
export function hasIngredientsFor(ingredients, recipe, units = 1) {
  for (const line of recipe) {
    const need = line.quantity * units;
    const have = ingredients.available[line.ingredientId] ?? 0;
    if (have < need) return false;
  }
  return true;
}

/**
 * Consume ingredients for a recipe × units. Caller should ensure availability.
 * @param {IngredientsState} ingredients
 * @param {RecipeLine[]} recipe
 * @param {number} [units]
 */
export function consumeIngredients(ingredients, recipe, units = 1) {
  for (const line of recipe) {
    const need = line.quantity * units;
    ingredients.available[line.ingredientId] = (ingredients.available[line.ingredientId] ?? 0) - need;
  }
}

/**
 * Build the initial ingredients state seeded from the catalogue.
 */
export function createIngredientsState() {
  /** @type {Record<string, number>} */
  const available = Object.create(null);
  for (const ing of INGREDIENT_CATALOGUE) {
    available[ing.id] = ing.seedStock;
  }
  return { available, pending: [] };
}
