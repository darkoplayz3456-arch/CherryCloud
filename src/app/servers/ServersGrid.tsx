"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import TiltCard from "@/components/TiltCard";
import StatusPill from "@/components/StatusPill";
import type { FleetViewRow } from "@/lib/types";

type View = FleetViewRow;

function ipLabel(s: View): string {
  if (s.ipv4) return s.ipv6 ? `${s.ipv4} / ${s.ipv6}` : s.ipv4;
  return "— (provision to get real IPs)";
}

export default function ServersGrid({ servers }: { servers: View[] }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "PROVISIONED" | "UNPROVISIONED" | "SUSPENDED">("all");
  const shown = useMemo(
    () =>
      servers.filter(
        (s) =>
          (filter === "all" || s.status === filter) &&
          (q === "" || s.name.includes(q) || s.id.includes(q) || s.tier.toLowerCase().includes(q.toLowerCase()))
      ),
    [servers, q, filter]
  );

  return (
    <>
      <div style={{ display: "flex", gap: 10, marginBottom: 18, flexWrap: "wrap" }}>
        <input
          className="input"
          style={{ maxWidth: 320 }}
          placeholder="Filter by name / id / tier..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {(["all", "PROVISIONED", "UNPROVISIONED", "SUSPENDED"] as const).map((f) => (
          <button key={f} className={`btn sm ${filter === f ? "primary" : ""}`} onClick={() => setFilter(f)}>
            {f === "all" ? "All 100" : f}
          </button>
        ))}
        <span style={{ color: "var(--muted)", fontSize: 13, alignSelf: "center" }}>{shown.length} shown</span>
      </div>

      <div className="grid-cards">
        {shown.map((s) => (
          <TiltCard key={s.id} className="scard">
            <div className="top">
              <div>
                <div className="name">{s.name}</div>
                <div className="tier">{s.tier} · {s.id}</div>
              </div>
              <StatusPill status={s.status} />
            </div>
            <div className="specs">
              <div className="spec"><div className="k">RAM</div><div className="v">{s.plan.ramGb >= 1024 ? "1 TB" : `${s.plan.ramGb} GB`}</div></div>
              <div className="spec"><div className="k">vCPU</div><div className="v">{s.plan.cores}</div></div>
              <div className="spec"><div className="k">Disk</div><div className="v">{s.plan.storageLabel.replace(" NVMe", "")}</div></div>
            </div>
            <div className="meta">
              <span>IP: <b>{ipLabel(s)}</b>{s.ipKind ? ` (${s.ipKind})` : ""}</span>
              <span>Location: <b>{s.location ? `${s.location.city}, ${s.location.country}` : "— reported by host agent"}</b></span>
              <span>CPU plan: <b>{s.plan.cpuModelPlan.split(" (")[0]}</b></span>
            </div>
            <div className="foot">
              <Link href={`/servers/${s.id}`} className="btn primary sm" style={{ flex: 1 }}>Open portal</Link>
            </div>
          </TiltCard>
        ))}
      </div>
    </>
  );
}
