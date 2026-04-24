import { resetRuntime } from "../../../lib/cafe/server.js";

export default function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "use POST" });
    return;
  }
  const rt = resetRuntime();
  res.status(200).json({ ok: true, tick: rt.cafe.tick, model: rt.model });
}
