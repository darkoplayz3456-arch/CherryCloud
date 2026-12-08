"use client";
import Link from "next/link";
import { useState } from "react";
import StatusPill from "@/components/StatusPill";

type Row = {
  id: string; name: string; tier: string; status: string;
  ipv4: string | null; ipv6: string | null; location: { city: string; country: string } | null;
  node: string | null; plan: { ramGb: number; cores: number; storageLabel: string };
};

export default function AdminTable({ servers }: { servers: Row[] }) {
  const [q, setQ] = useState("");
  const rows = servers.filter(
    (s) => q === "" || s.name.includes(q) || s.id.includes(q) || s.tier.toLowerCase().includes(q.toLowerCase())
  );
  return (
    <>
      <input className="input" style={{ maxWidth: 320, marginBottom: 14 }} placeholder="filter..." value={q} onChange={(e) => setQ(e.target.value)} />
      <div style={{ overflowX: "auto" }}>
        <table className="tbl">
          <thead>
            <tr><th>ID</th><th>Name</th><th>Tier</th><th>Spec</th><th>Status</th><th>IPv4</th><th>IPv6</th><th>Location</th><th>Node</th><th></th></tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td className="mono">{s.id}</td>
                <td>{s.name}</td>
                <td>{s.tier}</td>
                <td>{s.plan.ramGb >= 1024 ? "1TB" : `${s.plan.ramGb}GB`} · {s.plan.cores}c · {s.plan.storageLabel}</td>
                <td><StatusPill status={s.status as never} /></td>
                <td className="mono">{s.ipv4 ?? "—"}</td>
                <td className="mono">{s.ipv6 ?? "—"}</td>
                <td>{s.location ? `${s.location.city}, ${s.location.country}` : "—"}</td>
                <td className="mono">{s.node ?? "—"}</td>
                <td><Link href={`/servers/${s.id}`} className="btn ghost sm">open</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
