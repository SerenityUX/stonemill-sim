/** @import { CafeState, Customer, LogEntry, StaffMember } from "./state.js" */
import { getMenuItemById } from "./state.js";
import { LAYOUT } from "./layout.js";
import { INGREDIENT_CATALOGUE, getIngredient } from "./ingredients.js";
import { busynessMultiplier, clockString } from "./time.js";

const C = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
  bgBlue: "\x1b[44m",
  bgGreen: "\x1b[42m",
};

const ANSI_RE = /\x1b\[[0-9;]*m/g;

/** @param {string} s */
export function stripAnsi(s) {
  return s.replace(ANSI_RE, "");
}

function clear() {
  process.stdout.write("\x1b[2J\x1b[H");
}

function dollars(cents) {
  const sign = cents < 0 ? "-" : "";
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`;
}

function pad(s, n) {
  const str = String(s);
  if (str.length >= n) return str.slice(0, n);
  return str + " ".repeat(n - str.length);
}

function padColored(s, n) {
  const visible = stripAnsi(s);
  if (visible.length >= n) return s;
  return s + " ".repeat(n - visible.length);
}

/** @param {LogEntry} e */
function colorLog(e) {
  const prefix = `${C.gray}t${pad(e.tick, 4)}${C.reset}`;
  const color =
    e.kind === "speech" ? C.cyan :
    e.kind === "money" ? C.green :
    e.kind === "action" ? C.yellow :
    C.gray;
  return `${prefix} ${color}${e.text}${C.reset}`;
}

/** First non-whitespace letter of a name, uppercased, for grid placement. */
function initial(name) {
  const m = (name || "?").match(/[A-Za-z]/);
  return (m ? m[0] : "?").toUpperCase();
}

/**
 * Build the 2D grid for the top-down floor plan.
 * Returns an array of strings, one per row, length = LAYOUT.width.
 * @param {CafeState} cafe
 * @returns {string[]}
 */
function buildFloorPlan(cafe) {
  const W = LAYOUT.width;
  const H = LAYOUT.height;
  /** @type {string[][]} */
  const grid = Array.from({ length: H }, () => Array.from({ length: W }, () => " "));

  // Walls
  for (let x = 0; x < W; x++) {
    grid[0][x] = "#";
    grid[H - 1][x] = "#";
  }
  for (let y = 0; y < H; y++) {
    grid[y][0] = "#";
    grid[y][W - 1] = "#";
  }

  // Kitchen dashed zone
  const k = LAYOUT.kitchen;
  for (let x = k.xStart; x <= k.xEnd; x++) {
    if (grid[k.yStart - 1]?.[x] === " ") grid[k.yStart - 1][x] = ".";
  }

  // Counter (horizontal line of '=')
  const ct = LAYOUT.counter;
  for (let x = ct.xStart; x <= ct.xEnd; x++) {
    if (grid[ct.y]?.[x] !== undefined) grid[ct.y][x] = "=";
  }

  // Door on the wall
  if (grid[LAYOUT.door.y]?.[LAYOUT.door.x] !== undefined) {
    grid[LAYOUT.door.y][LAYOUT.door.x] = "D";
  }

  // Pickup counter marker
  const pc = LAYOUT.pickupCounter;
  if (grid[pc.y]?.[pc.x] !== undefined) {
    const lbl = "[PU]";
    for (let j = 0; j < lbl.length; j++) {
      const gx = pc.x - 1 + j;
      if (gx >= 0 && gx < W && grid[pc.y][gx] === " ") grid[pc.y][gx] = lbl[j];
    }
  }

  // Chair slots: draw "(n)" where n is chair number 1-based.
  LAYOUT.chairs.forEach((pos, i) => {
    const n = i + 1;
    const lbl = `(${n})`;
    for (let j = 0; j < lbl.length; j++) {
      const gx = pos.x - 1 + j;
      if (gx >= 0 && gx < W && grid[pos.y][gx] === " ") {
        grid[pos.y][gx] = lbl[j];
      }
    }
  });

  // Staff (draw letter at their pos).
  for (const s of Object.values(cafe.staff)) {
    const ch = initial(s.name);
    const { x, y } = s.pos;
    if (y >= 0 && y < H && x >= 0 && x < W) grid[y][x] = ch;
  }

  // Customers (layered after staff so seated customers take the chair cell).
  for (const c of Object.values(cafe.customers)) {
    if (c.state === "done" || c.state === "left_angry") continue;
    const ch = initial(c.name);
    const { x, y } = c.pos;
    if (y >= 0 && y < H && x >= 0 && x < W) grid[y][x] = ch;
  }

  return grid.map((row) => row.join(""));
}

/**
 * @param {CafeState} cafe
 */
function buildLegend(cafe) {
  const staffList = Object.values(cafe.staff)
    .map((s) => `${initial(s.name)}=${s.name}(${s.role[0]})`)
    .join("  ");
  const activeCustomers = Object.values(cafe.customers).filter(
    (c) => c.state !== "done" && c.state !== "left_angry",
  );
  const typeTag = { dine_in: "", pickup: "(pickup)", laptop: "(laptop)" };
  const custList = activeCustomers
    .map((c) => {
      const t = typeTag[c.visitorType] ?? "";
      const g = c.groupId ? `/${c.groupId}` : "";
      return `${initial(c.name)}=${c.name}${t}${g}`;
    })
    .slice(0, 8)
    .join("  ");
  return { staffList, custList, more: Math.max(0, activeCustomers.length - 8) };
}

/**
 * @param {CafeState} cafe
 * @param {Object} [opts]
 * @param {string} [opts.model]
 * @param {string} [opts.status]
 * @param {number} [opts.width]
 * @returns {string}
 */
export function renderToString(cafe, opts = {}) {
  const width = opts.width ?? LAYOUT.width;

  const econ = cafe.economy;
  const net = econ.revenueCents + econ.tipsCents - econ.wagesPaidCents - econ.ingredientsSpentCents;

  const busy = busynessMultiplier(cafe.tick);
  const busyLabel = busy === 0 ? "CLOSED" : busy >= 1.4 ? "PEAK" : busy >= 0.9 ? "busy" : busy >= 0.5 ? "steady" : "quiet";

  const header = `${C.bold}${C.bgBlue} STONEMILL MATCHA CAFE ${C.reset} ${C.bold}${clockString(cafe.tick)}${C.reset}  ${C.dim}t${cafe.tick} ${busyLabel}${C.reset}  ` +
    `cash ${C.green}${dollars(econ.cashCents)}${C.reset}  ` +
    `rev ${dollars(econ.revenueCents)} tips ${dollars(econ.tipsCents)} wages ${dollars(econ.wagesPaidCents)} ing ${dollars(econ.ingredientsSpentCents)}  ` +
    `net ${net >= 0 ? C.green : C.red}${dollars(net)}${C.reset}  ` +
    `served ${econ.customersServed} lost ${C.red}${econ.customersLost}${C.reset}`;

  const modelLine = `${C.dim}model: ${opts.model ?? "?"}  status: ${opts.status ?? "running"}${C.reset}`;

  const divider = C.gray + "─".repeat(width) + C.reset;

  // Floor plan
  const planRows = buildFloorPlan(cafe);
  const legend = buildLegend(cafe);

  // Compact side info: staff busy state, order queue
  /** @type {string[]} */
  const staffLines = [];
  Object.values(cafe.staff).forEach((s) => {
    const busy = s.busyUntilTick > cafe.tick;
    const dot = busy ? `${C.yellow}*${C.reset}` : `${C.green}.${C.reset}`;
    const task = s.currentTask ? ` ${C.dim}${s.currentTask}${C.reset}` : "";
    staffLines.push(`  ${dot} ${pad(initial(s.name), 1)} ${pad(s.name, 10)} ${pad(s.role, 7)} ${dollars(s.wagePerTick)}/t${task}`);
  });

  /** @type {string[]} */
  const orderLines = [];
  const activeOrders = Object.values(cafe.orders)
    .filter((o) => o.status !== "served" && o.status !== "paid")
    .sort((a, b) => a.placedAtTick - b.placedAtTick)
    .slice(0, 6);
  if (activeOrders.length === 0) {
    orderLines.push(`  ${C.dim}(no open orders)${C.reset}`);
  } else {
    activeOrders.forEach((o) => {
      const customer = cafe.customers[o.customerId];
      const items = o.items
        .map((li) => `${li.quantity}x${getMenuItemById(cafe, li.menuItemId)?.name ?? "?"}`)
        .join("+");
      const stateColor =
        o.status === "queued" ? C.yellow :
        o.status === "in_progress" ? C.cyan :
        o.status === "ready" ? C.green :
        C.gray;
      orderLines.push(
        `  ${pad(o.id, 6)} ${pad(customer?.name ?? "?", 9)} ${pad(items, 30)} ${stateColor}${o.status}${C.reset} ${C.dim}${dollars(o.totalCents)}${C.reset}`,
      );
    });
  }

  /** @type {string[]} */
  const menuLines = [];
  cafe.menu.forEach((m) => {
    const activeTag = m.active ? `${C.green}ON ${C.reset}` : `${C.red}OFF${C.reset}`;
    const margin = m.priceCents - m.costCents;
    menuLines.push(
      `  ${activeTag} ${pad(m.name, 22)} ${pad(dollars(m.priceCents), 7)} ${C.dim}cost ${dollars(m.costCents)} prep ${m.prepTicks}t${C.reset} ${C.dim}m+${dollars(margin)}${C.reset}`,
    );
  });

  // Ingredients (compact, 3 columns).
  /** @type {string[]} */
  const ingLines = [];
  const rowsNeeded = Math.ceil(INGREDIENT_CATALOGUE.length / 3);
  for (let r = 0; r < rowsNeeded; r++) {
    const chunks = [];
    for (let col = 0; col < 3; col++) {
      const i = col * rowsNeeded + r;
      if (i >= INGREDIENT_CATALOGUE.length) { chunks.push(""); continue; }
      const ing = INGREDIENT_CATALOGUE[i];
      const have = cafe.ingredients.available[ing.id] ?? 0;
      const incoming = cafe.ingredients.pending
        .filter((p) => p.ingredientId === ing.id)
        .reduce((a, p) => a + p.quantity, 0);
      const haveColor = have === 0 ? C.red : have < 5 ? C.yellow : C.green;
      const incomingTag = incoming ? ` ${C.cyan}+${incoming}${C.reset}` : "";
      chunks.push(`${pad(ing.name, 16)} ${haveColor}${pad(String(have), 3)}${C.reset}${incomingTag}`);
    }
    ingLines.push("  " + chunks.map((c) => padColored(c, 25)).join(" "));
  }

  // Pending deliveries
  /** @type {string[]} */
  const pendingLines = [];
  if (cafe.ingredients.pending.length === 0) {
    pendingLines.push(`  ${C.dim}(no deliveries en route)${C.reset}`);
  } else {
    cafe.ingredients.pending
      .slice()
      .sort((a, b) => a.arriveAtTick - b.arriveAtTick)
      .slice(0, 6)
      .forEach((p) => {
        const ing = getIngredient(p.ingredientId);
        const etaTicks = p.arriveAtTick - cafe.tick;
        pendingLines.push(
          `  ${pad(p.id, 7)} ${pad(ing?.name ?? p.ingredientId, 16)} x${pad(p.quantity, 3)} ${C.dim}${dollars(p.costCents)}${C.reset}  ${C.yellow}eta ${etaTicks}t${C.reset}`,
        );
      });
  }

  const planHeader = `${C.bold}FLOOR (top-down)${C.reset}  ${C.dim}D=door  (n)=chair  letters=people${C.reset}`;

  const legendLines = [
    `${C.dim}staff:${C.reset} ${legend.staffList}`,
    `${C.dim}cust :${C.reset} ${legend.custList}${legend.more ? ` ${C.dim}(+${legend.more} more)${C.reset}` : ""}`,
  ];

  const out = [
    header,
    modelLine,
    divider,
    planHeader,
    ...planRows,
    ...legendLines,
    divider,
    `${C.bold}STAFF${C.reset}`,
    ...staffLines,
    "",
    `${C.bold}ORDERS${C.reset}  queue=${cafe.orderQueue.length}  line=${cafe.line.length}`,
    ...orderLines,
    "",
    `${C.bold}INGREDIENTS${C.reset}  ${C.dim}(have / +incoming)${C.reset}`,
    ...ingLines,
    "",
    `${C.bold}PENDING DELIVERIES${C.reset}`,
    ...pendingLines,
    "",
    `${C.bold}MENU${C.reset}  ${C.dim}(active / price / cost / prep / margin)${C.reset}`,
    ...menuLines,
    divider,
    `${C.bold}LOG${C.reset} ${C.dim}(last 10)${C.reset}`,
    ...cafe.log.slice(-10).map(colorLog),
  ];

  return out.join("\n") + "\n";
}

/**
 * @param {CafeState} cafe
 * @param {Object} [opts]
 * @returns {string}
 */
export function renderToPlainString(cafe, opts = {}) {
  return stripAnsi(renderToString(cafe, opts));
}

/**
 * CLI renderer.
 * @param {CafeState} cafe
 * @param {Object} [opts]
 */
export function render(cafe, opts = {}) {
  clear();
  process.stdout.write(renderToString(cafe, opts));
}

/** @param {CafeState} cafe */
export function renderFinalSummary(cafe) {
  const econ = cafe.economy;
  const net = econ.revenueCents + econ.tipsCents - econ.wagesPaidCents - econ.ingredientsSpentCents;
  process.stdout.write(`\n${C.bold}${C.bgGreen} SIMULATION ENDED ${C.reset}\n`);
  process.stdout.write(`  ticks:        ${cafe.tick}\n`);
  process.stdout.write(`  revenue:      ${dollars(econ.revenueCents)}\n`);
  process.stdout.write(`  tips:         ${dollars(econ.tipsCents)}\n`);
  process.stdout.write(`  wages:        ${dollars(econ.wagesPaidCents)}\n`);
  process.stdout.write(`  ingredients:  ${dollars(econ.ingredientsSpentCents)}\n`);
  process.stdout.write(`  net:          ${net >= 0 ? C.green : C.red}${dollars(net)}${C.reset}\n`);
  process.stdout.write(`  served:       ${econ.customersServed}\n`);
  process.stdout.write(`  lost:         ${econ.customersLost}\n`);
}
