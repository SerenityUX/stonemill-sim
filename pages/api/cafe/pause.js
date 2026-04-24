import { setPaused } from "../../../lib/cafe/server.js";

export default function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "use POST" });
    return;
  }
  const q = req.query?.state;
  let target;
  if (q === "pause" || q === "paused" || q === "true") target = true;
  else if (q === "play" || q === "resume" || q === "false") target = false;
  const rt = setPaused(target);
  res.status(200).json({ ok: true, paused: rt.paused, tick: rt.cafe.tick });
}
