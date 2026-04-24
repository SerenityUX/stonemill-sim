#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createCafeState } from "../lib/cafe/state.js";
import { runLoop } from "../lib/cafe/simulation.js";

// Minimal .env loader so you don't need dotenv as a dep.
function loadDotEnv() {
  try {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const raw = readFileSync(resolve(root, ".env"), "utf8");
    for (const line of raw.split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      let [, k, v] = m;
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (!(k in process.env)) process.env[k] = v;
    }
  } catch {
    // .env is optional
  }
}

function parseArgs(argv) {
  /** @type {Record<string, string | boolean>} */
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq >= 0) {
      out[a.slice(2, eq)] = a.slice(eq + 1);
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        out[a.slice(2)] = next;
        i++;
      } else {
        out[a.slice(2)] = true;
      }
    }
  }
  return out;
}

function help() {
  process.stdout.write(
    `Stonemill Cafe simulator

Usage:
  node bin/cafe-sim.js [flags]

Flags:
  --ticks=N          Number of ticks to run (default 200)
  --tick-ms=N        Wall-clock ms between ticks (default 1500)
  --chairs=N         Chair count (default 6)
  --cash=N           Starting cash in cents (default 50000)
  --model=ID         Override OpenRouter model (default meta-llama/llama-3.1-8b-instruct)
  --dry              Use deterministic heuristics, no LLM calls
  --customer-cadence=N   Customer acts every N ticks (default 2)
  --staff-cadence=N      Staff acts every N ticks (default 2)
  --manager-cadence=N    Manager acts every N ticks (default 8)
  --spawn-chance=0..1    Spawn probability per check (default 0.65)
  --max-customers=N      Active customer cap (default 8)
  --help

Env:
  OPEN_ROUTER_API        OpenRouter API key (required unless --dry)
  OPEN_ROUTER_MODEL      Default model if --model not passed
`,
  );
}

async function main() {
  loadDotEnv();
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    help();
    return;
  }

  const cafe = createCafeState({
    chairCount: args.chairs ? Number(args.chairs) : undefined,
    startingCashCents: args.cash ? Number(args.cash) : undefined,
  });

  const dry = Boolean(args.dry);
  if (!dry && !process.env.OPEN_ROUTER_API) {
    process.stderr.write("OPEN_ROUTER_API not set (run with --dry for no-LLM mode).\n");
    process.exit(1);
  }

  const { DEFAULT_MODEL } = await import("../lib/cafe/agents/openrouter.js");
  const model = typeof args.model === "string" ? args.model : process.env.OPEN_ROUTER_MODEL || DEFAULT_MODEL;
  if (args.model) process.env.OPEN_ROUTER_MODEL = /** @type {string} */ (args.model);

  await runLoop(cafe, {
    ticks: args.ticks ? Number(args.ticks) : 200,
    tickMs: args["tick-ms"] !== undefined ? Number(args["tick-ms"]) : 1500,
    customerCadence: args["customer-cadence"] ? Number(args["customer-cadence"]) : 2,
    staffCadence: args["staff-cadence"] ? Number(args["staff-cadence"]) : 2,
    managerCadence: args["manager-cadence"] ? Number(args["manager-cadence"]) : 8,
    spawnChance: args["spawn-chance"] ? Number(args["spawn-chance"]) : 0.65,
    maxActiveCustomers: args["max-customers"] ? Number(args["max-customers"]) : 8,
    model,
    dry,
  });
}

main().catch((err) => {
  process.stderr.write(`fatal: ${err?.stack ?? err}\n`);
  process.exit(1);
});
