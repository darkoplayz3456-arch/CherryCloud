"use client";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import type { FleetServer } from "@/lib/types";

const Terminal = dynamic(() => import("@/components/Terminal"), { ssr: false, loading: () => <div className="shimmer" style={{ height: 420 }} /> });

export default function ServerDetailClient({
  serverId,
  portalToken,
  admin,
  localReady,
}: {
  serverId?: string;
  portalToken: string;
  admin?: boolean;
  localReady?: boolean;
}) {
  const [srv, setSrv] = useState<FleetServer | null>(null);
  const [creds, setCreds] = useState<{ host: string; port: number; user: string; password: string } | null>(null);
  const [credsErr, setCredsErr] = useState("");
  const [email, setEmail] = useState("");
  const [emailMsg, setEmailMsg] = useState("");
  const [actionMsg, setActionMsg] = useState("");
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!admin || !serverId) return;
    fetch(`/api/servers/${serverId}`)
      .then((r) => r.json())
      .then((d) => setSrv(d.server))
      .catch(() => setSrv(null));
    fetch(`/api/servers/${serverId}/creds`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) setCredsErr(d.error);
        else setCreds(d.creds);
      })
      .catch(() => setCredsErr("Failed to load credentials"));
  }, [admin, serverId]);

  const doAction = async (action: string) => {
    setActionMsg("Queuing...");
    const r = await fetch(`/api/servers/${serverId}/action`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const d = await r.json();
    setActionMsg(`${r.ok ? "OK" : "ERROR"}: ${d.error ?? d.note ?? "done"}`);
  };

  const doEmail = async () => {
    setEmailMsg("Sending...");
    const r = await fetch(`/api/servers/${serverId}/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to: email }),
    });
    const d = await r.json();
    setEmailMsg(`${r.ok ? "Sent" : "FAILED"}: ${d.error ?? `delivered to ${d.sentTo}`}`);
  };

  const copy = (label: string, text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(label);
      setTimeout(() => setCopied(""), 1200);
    });
  };

  const provisioned = srv?.status === "PROVISIONED";

  return (
    <div className="detail-grid">
      <div className="panel">
        <h2><span className="acc" /> Web terminal</h2>
        {srv && !provisioned && (
          <div className="honest-box">
            This server is <b>{srv.status}</b>. There is no container to attach to, so there is no terminal here —
            no demo shell is substituted. Provision it on a host with the CherryCloud agent, then this panel attaches
            to the real PTY.
          </div>
        )}
        {(!srv || provisioned) && (
          <Terminal
            serverId={serverId}
            portalToken={serverId ? undefined : portalToken}
            height={440}
            title={`${serverId ?? "portal"} — PTY`}
          />
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <div className="panel">
          <h2><span className="acc" /> SSH access</h2>
          {creds ? (
            <div className="kv">
              <div className="k">Host</div><div className="v mono">{creds.host} <button className="btn ghost sm" onClick={() => copy("host", creds.host)}>{copied === "host" ? "copied" : "copy"}</button></div>
              <div className="k">Port</div><div className="v mono">{creds.port}</div>
              <div className="k">User</div><div className="v mono">{creds.user}</div>
              <div className="k">Password</div><div className="v mono">{creds.password} <button className="btn ghost sm" onClick={() => copy("pass", creds.password)}>{copied === "pass" ? "copied" : "copy"}</button></div>
              <div className="k">Termius</div><div className="v mono">ssh {creds.user}@{creds.host} -p {creds.port}</div>
            </div>
          ) : (
            <div className="kv">
              <div className="k">Status</div>
              <div className="v" style={{ color: "var(--warn)" }}>{credsErr || "No credentials yet"}</div>
            </div>
          )}
        </div>

        <div className="panel">
          <h2><span className="acc" /> Network</h2>
          <div className="kv">
            <div className="k">IPv4</div><div className="v mono">{srv?.ipv4 ?? "—"}</div>
            <div className="k">IPv6</div><div className="v mono">{srv?.ipv6 ?? "—"}</div>
            <div className="k">IP kind</div><div className="v">{srv?.ipKind ?? "—"}</div>
            <div className="k">Location</div>
            <div className="v">{srv?.location ? `${srv.location.city}, ${srv.location.country}${srv.location.org ? ` · ${srv.location.org}` : ""}` : "—"}</div>
          </div>
        </div>

        <div className="panel">
          <h2><span className="acc" /> Discord bot</h2>
          <div className="kv">
            <div className="k">Installed</div><div className="v">{srv?.bot ? (srv.bot.installed ? "yes (pm2)" : "no") : "—"}</div>
            <div className="k">Gateway</div><div className="v">{srv?.bot ? (srv.bot.gatewayReachable ? "wss://gateway.discord.gg reachable" : "not verified") : "—"}</div>
            <div className="k">Token</div><div className="v">{srv?.bot ? (srv.bot.tokenConfigured ? "configured" : "set DISCORD_BOT_TOKEN") : "—"}</div>
          </div>
        </div>

        {admin && (
          <div className="panel">
            <h2><span className="acc" /> Admin controls</h2>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
              {["start", "stop", "rebuild", "suspend", "unsuspend"].map((a) => (
                <button key={a} className={`btn sm ${a === "rebuild" ? "danger" : ""}`} onClick={() => doAction(a)} disabled={!serverId}>
                  {a}
                </button>
              ))}
            </div>
            {actionMsg && <div className="info-box" style={{ margin: "0 0 14px" }}>{actionMsg}</div>}
            <div className="field" style={{ marginBottom: 8 }}>
              <label>Email credentials to customer</label>
              <input className="input" placeholder="customer@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <button className="btn primary sm" onClick={doEmail} disabled={!email}>Send email</button>
            {emailMsg && <div className="info-box" style={{ marginTop: 10 }}>{emailMsg}</div>}
          </div>
        )}

        <div className="panel">
          <h2><span className="acc" /> Portal link</h2>
          <div className="kv">
            <div className="k">Share URL</div>
            <div className="v mono">/portal/{portalToken}</div>
          </div>
          <div className="info-box" style={{ marginBottom: 0 }}>
            Anyone with this URL gets this server&apos;s portal + terminal — treat it like a password.
          </div>
        </div>
      </div>
    </div>
  );
}
