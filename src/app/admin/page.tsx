import { redirect } from "next/navigation";
import { getAdminSession, requireEnvConfig } from "@/lib/auth";
import { fleetView, getLive } from "@/lib/store";
import Nav from "@/components/Nav";
import GlitchText from "@/components/GlitchText";
import AdminTable from "./AdminTable";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const s = await getAdminSession();
  if (!s) redirect("/login");
  const servers = fleetView(true);
  const live = getLive();
  const cfg = requireEnvConfig();
  const cmds = [...live.commands].sort((a, b) => b.issuedAt.localeCompare(a.issuedAt)).slice(0, 25);
  const agents = Object.values(live.agents);

  return (
    <>
      <Nav username={s.u} />
      <div className="page fade-in">
        <div className="page-head">
          <div>
            <h1><GlitchText>Admin — REX control</GlitchText></h1>
            <div className="sub">Full fleet control, web SSH into any LXC, suspend/resume, credential delivery.</div>
          </div>
        </div>

        <div className="detail-grid" style={{ marginBottom: 26 }}>
          <div className="panel">
            <h2><span className="acc" /> Server configuration (honest status)</h2>
            <div className="kv">
              <div className="k">Auth env</div>
              <div className="v">{cfg.ok ? "complete — REX login works" : `MISSING: ${cfg.missing.join(", ")}`}</div>
              <div className="k">Agent token</div>
              <div className="v">{process.env.AGENT_TOKEN ? "set (host agents can register)" : "MISSING — agents cannot connect"}</div>
              <div className="k">SMTP</div>
              <div className="v">{process.env.SMTP_HOST ? "configured" : "not configured — credential email will fail honestly"}</div>
              <div className="k">Runtime (local)</div>
              <div className="v">{(globalThis as Record<string, unknown>).__CHERRY_RUNTIME ? "loaded" : "not loaded"}</div>
            </div>
          </div>
          <div className="panel">
            <h2><span className="acc" /> Host agents</h2>
            {agents.length === 0 ? (
              <div className="honest-box">
                No host agent has ever connected. The fleet is 100 plan records on this panel — to create real
                containers, run <code>node agent/cherry-agent.mjs</code> on a Linux host you own (needs root for
                networking helpers, or unprivileged user-namespace mode). The agent registers real IPs, real geo
                location, real SSH creds and live metrics.
              </div>
            ) : (
              <table className="tbl">
                <thead><tr><th>Agent</th><th>Last seen</th><th>Servers</th></tr></thead>
                <tbody>
                  {agents.map((a) => (
                    <tr key={a.agentId}><td className="mono">{a.agentId}</td><td>{new Date(a.lastSeen).toISOString().replace("T", " ").slice(0, 19)} UTC</td><td>{Object.keys(a.registeredServers).length}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="panel" style={{ marginBottom: 26 }}>
          <h2><span className="acc" /> Recent commands</h2>
          {cmds.length === 0 ? (
            <div style={{ color: "var(--muted)", fontSize: 13 }}>No power actions issued yet.</div>
          ) : (
            <table className="tbl">
              <thead><tr><th>Time</th><th>Server</th><th>Action</th><th>By</th><th>State</th><th>Result</th></tr></thead>
              <tbody>
                {cmds.map((c) => (
                  <tr key={c.id}>
                    <td>{c.issuedAt.slice(11, 19)} UTC</td>
                    <td className="mono">{c.serverId}</td>
                    <td>{c.action}</td>
                    <td>{c.issuedBy}</td>
                    <td><span className={`pill ${c.state === "done" ? "ok" : c.state === "failed" ? "bad" : "warn"}`}><i className="dot" /> {c.state}</span></td>
                    <td style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.result ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="panel">
          <h2><span className="acc" /> Fleet (100)</h2>
          <AdminTable servers={servers} />
        </div>
      </div>
    </>
  );
}
