/**
 * Top-down cafe floor plan. All coordinates are cell indices.
 * Axes: x grows rightward, y grows downward. (0,0) is top-left.
 */

/**
 * @typedef {Object} Point
 * @property {number} x
 * @property {number} y
 */

export const LAYOUT = {
  width: 60,
  height: 18,

  /** Single door on the left wall where customers enter / leave. */
  door: { x: 1, y: 16 },

  /** The counter/ordering desk (a horizontal line of `=`). */
  counter: { xStart: 4, xEnd: 30, y: 5 },

  /** Kitchen bounding box behind the counter (for cosmetics). */
  kitchen: { xStart: 3, xEnd: 31, yStart: 1, yEnd: 4 },

  /** Staff "home" stations. */
  stations: {
    barista: { x: 8,  y: 3 },
    cook:    { x: 22, y: 3 },
    server:  { x: 20, y: 7 },
    manager: { x: 8,  y: 7 },
    owner:   { x: 4,  y: 7 },
  },

  /** Where pickup customers wait to receive their orders. */
  pickupCounter: { x: 14, y: 6 },

  /** Chair positions in chair order (chair-1 ... chair-N). */
  chairs: [
    { x: 10, y: 11 },
    { x: 22, y: 11 },
    { x: 34, y: 11 },
    { x: 10, y: 14 },
    { x: 22, y: 14 },
    { x: 34, y: 14 },
  ],

  /** Where the i-th person in line stands. */
  lineAnchor: { x: 4, y: 16 },
  lineDx: 3,
};

/**
 * Where a given entity should currently be standing, based on cafe state.
 * @param {import("./state.js").CafeState} cafe
 * @param {{ id: string }} entity
 * @returns {Point | null}
 */
export function targetForCustomer(cafe, customerId) {
  const c = cafe.customers[customerId];
  if (!c) return null;
  if (c.state === "done" || c.state === "left_angry") {
    return LAYOUT.door;
  }
  if (c.state === "waiting_in_line") {
    const idx = cafe.line.indexOf(customerId);
    if (idx < 0) return LAYOUT.door;
    return {
      x: LAYOUT.lineAnchor.x + idx * LAYOUT.lineDx,
      y: LAYOUT.lineAnchor.y,
    };
  }
  if (c.state === "at_counter") {
    return LAYOUT.pickupCounter;
  }
  if (c.chairId) {
    const chairIdx = cafe.chairs.findIndex((ch) => ch.id === c.chairId);
    if (chairIdx >= 0 && chairIdx < LAYOUT.chairs.length) {
      return LAYOUT.chairs[chairIdx];
    }
  }
  return LAYOUT.door;
}

/**
 * @param {import("./state.js").CafeState} cafe
 * @param {string} staffId
 * @returns {Point | null}
 */
export function targetForStaff(cafe, staffId) {
  const s = cafe.staff[staffId];
  if (!s) return null;
  const role = s.role;
  // Server may have a transient delivery target set explicitly via pendingDelivery.
  if (role === "server" && s.pendingDeliveryChairId) {
    if (s.pendingDeliveryChairId === "counter") {
      return LAYOUT.pickupCounter;
    }
    const chairIdx = cafe.chairs.findIndex((c) => c.id === s.pendingDeliveryChairId);
    if (chairIdx >= 0 && chairIdx < LAYOUT.chairs.length) {
      return LAYOUT.chairs[chairIdx];
    }
  }
  const home = LAYOUT.stations[role];
  return home ?? LAYOUT.stations.server;
}

/**
 * Chebyshev step: move pos toward target at `speed` cells per tick.
 * Returns true once pos has reached target.
 * @param {Point} pos
 * @param {Point | null} target
 * @param {number} [speed]
 */
export function stepToward(pos, target, speed = 2) {
  if (!target) return true;
  for (let i = 0; i < speed; i++) {
    if (pos.x === target.x && pos.y === target.y) return true;
    pos.x += Math.sign(target.x - pos.x);
    pos.y += Math.sign(target.y - pos.y);
  }
  return pos.x === target.x && pos.y === target.y;
}
