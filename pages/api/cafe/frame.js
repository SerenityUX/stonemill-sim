import { getRuntime } from "../../../lib/cafe/server.js";

export default function handler(req, res) {
  const rt = getRuntime();
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Cafe-Tick", String(rt.cafe.tick));
  res.setHeader("X-Cafe-Model", rt.model);
  res.setHeader("X-Cafe-Paused", rt.paused ? "1" : "0");
  if (rt.lastError) res.setHeader("X-Cafe-Error", rt.lastError.slice(0, 120));
  res.status(200).send(rt.plainFrame);
}
