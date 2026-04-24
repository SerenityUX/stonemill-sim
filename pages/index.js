import Head from "next/head";
import { useCallback, useEffect, useRef, useState } from "react";

const POLL_MS = 500;

export default function Home() {
  const [frame, setFrame] = useState("Starting Stonemill Cafe…");
  const [tick, setTick] = useState(0);
  const [model, setModel] = useState("");
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState("");
  const abortRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    let timer = null;

    async function poll() {
      if (cancelled) return;
      try {
        if (abortRef.current) abortRef.current.abort();
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        const res = await fetch("/api/cafe/frame", { signal: ctrl.signal, cache: "no-store" });
        if (!res.ok) {
          setError(`${res.status} ${res.statusText}`);
        } else {
          const text = await res.text();
          if (!cancelled) {
            setFrame(text);
            setTick(Number(res.headers.get("X-Cafe-Tick") ?? 0));
            setModel(res.headers.get("X-Cafe-Model") ?? "");
            setPaused(res.headers.get("X-Cafe-Paused") === "1");
            const errHeader = res.headers.get("X-Cafe-Error");
            setError(errHeader ?? "");
          }
        }
      } catch (err) {
        if (!cancelled && err?.name !== "AbortError") {
          setError(String(err?.message ?? err));
        }
      } finally {
        if (!cancelled) timer = setTimeout(poll, POLL_MS);
      }
    }

    poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const toggle = useCallback(async () => {
    try {
      const next = paused ? "play" : "pause";
      const res = await fetch(`/api/cafe/pause?state=${next}`, { method: "POST" });
      if (res.ok) {
        const body = await res.json();
        if (typeof body?.paused === "boolean") setPaused(body.paused);
      }
    } catch {
      /* ignore; next poll will refresh */
    }
  }, [paused]);

  const reset = useCallback(async () => {
    try { await fetch("/api/cafe/reset", { method: "POST" }); } catch { /* ignore */ }
  }, []);

  return (
    <>
      <Head>
        <title>Stonemill Cafe</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <main>
        <div className="bar">
          <span className="meta">
            stonemill-cafe · tick {tick} · model {model || "…"}
            {error ? ` · ${error}` : ""}
          </span>
          <div className="actions">
            <button type="button" onClick={toggle} className="primary">
              {paused ? "[ PLAY ]" : "[ PAUSE ]"}
            </button>
            <button type="button" onClick={reset}>[ reset ]</button>
          </div>
        </div>
        <pre>{frame}</pre>
      </main>
      <style jsx global>{`
        html, body {
          margin: 0;
          padding: 0;
          background: #ffffff;
          color: #000000;
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Courier New", monospace;
        }
        * { box-sizing: border-box; }
      `}</style>
      <style jsx>{`
        main {
          padding: 12px 16px 32px;
          min-height: 100vh;
        }
        .bar {
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 12px;
          color: #000;
          border-bottom: 1px solid #000;
          padding-bottom: 6px;
          margin-bottom: 10px;
          gap: 16px;
          flex-wrap: wrap;
        }
        .meta { overflow: hidden; text-overflow: ellipsis; }
        .actions { display: flex; gap: 8px; }
        button {
          font-family: inherit;
          font-size: 12px;
          background: #fff;
          color: #000;
          border: 1px solid #000;
          padding: 4px 10px;
          cursor: pointer;
          text-transform: none;
        }
        button:hover { background: #000; color: #fff; }
        button.primary { font-weight: bold; }
        pre {
          margin: 0;
          white-space: pre;
          font-family: inherit;
          font-size: 13px;
          line-height: 1.2;
          color: #000;
          background: #fff;
          overflow-x: auto;
        }
      `}</style>
    </>
  );
}
