import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth";
import { fleetView, getLive } from "@/lib/store";
import Nav from "@/components/Nav";
import GlitchText from "@/components/GlitchText";
import TiltCard from "@/components/TiltCard";
import Terminal from "@/components/Terminal";
import DemoPanel from "./DemoPanel";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const s = await getAdminSession();
  if (!s) redirect("/login");
  const servers = fleetView(false);
  const live = getLive();
  const agents = Object.values(live.agents);
  const provisioned = servers.filter((x) => x.status === "PROVISIONED").length;
  const totalRam = servers.reduce((a, x) => a + x.plan.ramGb, 0);
  const totalCores = servers.reduce((a, x) => a + x.plan.cores, 0);
  const byTier: Record<string, number> = {};
  for (const x of servers) byTier[x.tier] = (byTier[x.tier] ?? 0) + 1;
  const runtime = (globalThis as Record<string, unknown>).__CHERRY_RUNTIME as
    | { status: () => Promise<{ running: boolean; templateReady: boolean; containers: { id: string; label: string; kind: string }[] }> }
    | undefined;
  let rt: { running: boolean; templateReady: boolean; containers: { id: string; label: string; kind: string }[] } | null = null;
  try { rt = runtime ? await runtime.status() : null; } catch { rt = null; }

  return (
    <>
      <Nav username={s.u} />
      <div className="page fade-in">
        <div className="page-head">
          <div>
            <h1><GlitchText>Fleet control</GlitchText></h1>
            <div className="sub">Welcome back, {s.u}. 100 LXC records. Truth only — nothing here is simulated.</div>
          </div>
        </div>

        <div className="stats">
          <TiltCard className="stat" maxTilt={5}><div className="k">Fleet size</div><div className="v pink">{servers.length}</div></TiltCard>
          <TiltCard className="stat" maxTilt={5}><div className="k">Provisioned</div><div className="v">{provisioned}</div></TiltCard>
          <TiltCard className="stat" maxTilt={5}><div className="k">Host agents online</div><div className="v">{agents.length}</div></TiltCard>
          <TiltCard className="stat" maxTilt={5}><div className="k">Planned RAM</div><div className="v">{totalRam.toLocaleString()} GB</div></TiltCard>
          <TiltCard className="stat" maxTilt={5}><div className="k">Planned vCPU</div><div className="v">{totalCores.toLocaleString()}</div></TiltCard>
        </div>

        <div className="honest-box">
          <b>Honesty model.</b> Every record below is a plan until a real host agent claims it. IPs, locations,
          SSH credentials and live metrics appear <b>only</b> after an agent running on your hardware registers real
          measured values. No addresses or uptimes are invented by this panel.
          {!rt?.running && (
            <>
              {" "}No host agent is connected right now, so all {servers.length} records show <b>UNPROVISIONED</b> —
              run <code>node agent/cherry-agent.mjs</code> on your server to bring the fleet up.
            </>
          )}
        </div>

        <div className="panel" style={{ marginBottom: 26 }}>
          <h2><span className="acc" /> Tier breakdown</h2>
          <table className="tbl">
            <thead><tr><th>Tier</th><th>Nodes</th><th>RAM each</th><th>vCPU</th><th>Storage</th><th>CPU plan</th></tr></thead>
            <tbody>
              {[
                ["Pit", 20, "2 GB", 32, "40GB NVMe", "AMD EPYC 9654"],
                ["Stem", 20, "4 GB", 32, "80GB NVMe", "AMD EPYC 9654"],
                ["Petal", 5, "8 GB", 32, "160GB NVMe", "AMD EPYC 9654"],
                ["Blossom", 10, "12 GB", 64, "240GB NVMe", "Xeon Platinum 8592+"],
                ["Rose", 5, "16 GB", 64, "320GB NVMe", "Xeon Platinum 8592+"],
                ["Orchard", 10, "24 GB", 96, "480GB NVMe", "AMD EPYC 9754"],
                ["Harvest", 10, "32 GB", 96, "640GB NVMe", "AMD EPYC 9754"],
                ["Estate", 5, "64 GB", 128, "1TB NVMe", "Xeon Platinum 8592+"],
                ["Reserve", 5, "256 GB", 128, "1TB NVMe", "Xeon Platinum 8592+"],
                ["Grand Reserve", 5, "512 GB", 192, "1TB NVMe", "2x EPYC 9965 (dual-socket)"],
                ["Foundation", 5, "1 TB", 144, "1TB NVMe", "NVIDIA GB200 (2x Grace)"],
              ].map((r) => (
                <tr key={r[0] as string}>
                  <td><b>{r[0]}</b></td><td>{r[1]}</td><td>{r[2]}</td><td>{r[3]}</td><td>{r[4]}</td><td>{r[5]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {rt?.running && (
          <div className="panel" style={{ marginBottom: 26 }}>
            <h2><span className="acc" /> Local runtime (this host)</h2>
            <div className="kv" style={{ marginBottom: 14 }}>
              <div className="k">Template</div>
              <div className="v">{rt.templateReady ? "Ubuntu 24.04 base ready" : "building (first run downloads the base tarball)"}</div>
              <div className="k">Containers</div>
              <div className="v">{rt.containers.map((c) => `${c.label} (${c.kind})`).join(", ") || "none yet"}</div>
            </div>
            <DemoPanel />
          </div>
        )}
      </div>
    </>
  );
}
