"use client";
import { useEffect, useRef, useState } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";

// In-browser terminal: xterm.js over a same-origin WebSocket.
// The WebSocket upgrade is handled by server.mjs (outside Next) which spawns a real PTY.
//   ?server=<id>   — admin session cookie required (web SSH into ANY lxc)
//   ?portal=<tok>  — per-server portal token
// Binary frames are raw PTY bytes; "\x00" is a keepalive ping (never typed into the shell).
export default function Terminal({
  serverId,
  portalToken,
  height = 420,
  title = "bash",
}: {
  serverId?: string;
  portalToken?: string;
  height?: number;
  title?: string;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"connecting" | "open" | "closed" | "error">("connecting");
  const [err, setErr] = useState<string>("");

  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let term: XTerm | null = null;
    let keepalive: ReturnType<typeof setInterval> | null = null;
    let ro: ResizeObserver | null = null;

    (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
      ]);
      await import("@xterm/xterm/css/xterm.css");
      if (disposed || !holder.current) return;

      term = new Terminal({
        cursorBlink: true,
        fontSize: 13,
        fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
        theme: {
          background: "#050507",
          foreground: "#f2f0f4",
          cursor: "#ff2d78",
          cursorAccent: "#0a0a0f",
          selectionBackground: "rgba(255,45,120,0.35)",
          black: "#1a1a24", red: "#ff4d5e", green: "#3ddc84", yellow: "#ffb347",
          blue: "#59d9ff", magenta: "#ff5c9a", cyan: "#4dd9c9", white: "#c9c4d4",
          brightBlack: "#55505f", brightRed: "#ff8a94", brightGreen: "#7cf0ab",
          brightYellow: "#ffd28f", brightBlue: "#9fe8ff", brightMagenta: "#ff9dc0",
          brightCyan: "#8cf0e0", brightWhite: "#ffffff",
        },
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(holder.current);
      try { fit.fit(); } catch { /* container not measured yet */ }

      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      const q = serverId ? `server=${encodeURIComponent(serverId)}` : `portal=${encodeURIComponent(portalToken ?? "")}`;
      ws = new WebSocket(`${proto}://${window.location.host}/api/terminal?${q}`);
      ws.binaryType = "arraybuffer";

      ws.onopen = () => {
        setState("open");
        // apply real terminal size to the PTY
        setTimeout(() => {
          if (ws && ws.readyState === WebSocket.OPEN && term) {
            ws.send(JSON.stringify({ type: "resize", rows: term.rows, cols: term.cols }));
          }
        }, 300);
        keepalive = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) ws.send("\x00");
        }, 20000);
      };
      ws.onmessage = (ev) => {
        if (typeof ev.data === "string") {
          if (ev.data.startsWith("{") && ev.data.includes("error")) {
            try {
              const j = JSON.parse(ev.data);
              if (j.error) {
                setErr(j.error);
                setState("error");
                term?.write(`\r\n\x1b[38;5;203m${j.error}\x1b[0m\r\n`);
                return;
              }
              if (j.note) {
                term?.write(`\r\n\x1b[38;5;215m${j.note}\x1b[0m\r\n\r\n`);
                return;
              }
            } catch { /* fall through to raw write */ }
          }
          term?.write(ev.data);
        } else {
          term?.write(new Uint8Array(ev.data));
        }
      };
      ws.onclose = () => { if (state !== "error") setState("closed"); };
      ws.onerror = () => setState("error");

      term.onData((d) => { if (ws && ws.readyState === WebSocket.OPEN) ws.send(d); });
      term.onResize(({ rows, cols }) => {
        if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "resize", rows, cols }));
      });

      ro = new ResizeObserver(() => { try { fit.fit(); } catch { /* noop */ } });
      if (holder.current) ro.observe(holder.current);
      // gentle banner
      term.writeln("\x1b[38;5;205m connecting to host PTY...\x1b[0m");
    })();

    return () => {
      disposed = true;
      if (keepalive) clearInterval(keepalive);
      if (ro) ro.disconnect();
      ws?.close();
      term?.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId, portalToken]);

  const statePill =
    state === "open" ? <span className="pill ok"><i className="dot" /> Live PTY</span> :
    state === "connecting" ? <span className="pill warn"><i className="dot" /> Connecting</span> :
    state === "error" ? <span className="pill bad"><i className="dot" /> Error</span> :
    <span className="pill bad"><i className="dot" /> Closed</span>;

  return (
    <div className="term-shell" style={{ width: "100%" }}>
      <div className="term-bar">
        <div className="dots"><i /><i /><i /></div>
        <span style={{ marginLeft: 8 }}>{title}</span>
        <span style={{ flex: 1 }} />
        {statePill}
      </div>
      <div className="term-body" style={{ height }}>
        {err ? <div className="error-box" style={{ margin: 10 }}>{err}</div> : null}
        <div ref={holder} style={{ height: "100%", width: "100%" }} />
      </div>
    </div>
  );
}
