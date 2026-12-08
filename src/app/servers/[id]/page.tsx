import { redirect } from "next/navigation";
import Link from "next/link";
import { getAdminSession } from "@/lib/auth";
import { fleetView } from "@/lib/store";
import Nav from "@/components/Nav";
import GlitchText from "@/components/GlitchText";
import StatusPill from "@/components/StatusPill";
import ServerDetailClient from "./ServerDetailClient";

export const dynamic = "force-dynamic";

export default async function ServerPortalPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await getAdminSession();
  if (!s) redirect("/login");
  const { id } = await params;
  const servers = fleetView(false);
  const srv = servers.find((x) => x.id === id);
  if (!srv) {
    return (
      <>
        <Nav username={s.u} />
        <div className="page">
          <h1>Not found</h1>
          <p>No server <code>{id}</code> in this fleet. <Link href="/servers">Back to My Servers</Link></p>
        </div>
      </>
    );
  }
  const rt = (globalThis as Record<string, unknown>).__CHERRY_RUNTIME as
    | { hasLocalContainer?: (id: string) => boolean }
    | undefined;
  const localReady = rt?.hasLocalContainer?.(id) ?? false;

  return (
    <>
      <Nav username={s.u} />
      <div className="page fade-in">
        <div className="page-head">
          <div>
            <h1><GlitchText>{srv.name}</GlitchText></h1>
            <div className="sub">{srv.tier} tier · {srv.id} · <Link href="/servers">back to My Servers</Link></div>
          </div>
          <StatusPill status={srv.status} />
        </div>

        <ServerDetailClient serverId={srv.id} portalToken={srv.accessToken} localReady={localReady} admin={true} />

        <div className="panel" style={{ marginTop: 18 }}>
          <h2><span className="acc" /> Plan vs measured</h2>
          <div className="kv">
            <div className="k">RAM plan</div><div className="v">{srv.plan.ramGb >= 1024 ? "1 TB" : `${srv.plan.ramGb} GB`}</div>
            <div className="k">RAM measured</div><div className="v">{srv.metrics ? `${srv.metrics.ramTotalMb} MB total` : "— (no agent yet)"}</div>
            <div className="k">CPU plan</div><div className="v">{srv.plan.cpuModelPlan} ({srv.plan.cores} vCPU)</div>
            <div className="k">CPU measured</div><div className="v">{srv.metrics ? `${srv.metrics.cpuModel} (${srv.metrics.coresMeasured} threads)` : "—"}</div>
            <div className="k">Disk plan</div><div className="v">{srv.plan.storageLabel}</div>
            <div className="k">Disk measured</div><div className="v">{srv.metrics ? `${srv.metrics.diskUsedGb} / ${srv.metrics.diskTotalGb} GB` : "—"}</div>
            <div className="k">Uptime</div><div className="v">{srv.metrics ? `${Math.floor(srv.metrics.uptimeSec / 3600)}h ${Math.floor((srv.metrics.uptimeSec % 3600) / 60)}m` : "—"}</div>
          </div>
        </div>
      </div>
    </>
  );
}
