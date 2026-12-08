import type { ServerStatus } from "@/lib/types";

export default function StatusPill({ status }: { status: ServerStatus }) {
  const map: Record<ServerStatus, { cls: string; label: string }> = {
    PROVISIONED: { cls: "ok", label: "Provisioned" },
    UNPROVISIONED: { cls: "warn", label: "Unprovisioned" },
    PROVISIONING: { cls: "pink", label: "Provisioning" },
    SUSPENDED: { cls: "bad", label: "Suspended" },
  };
  const m = map[status] ?? { cls: "", label: status };
  return (
    <span className={`pill ${m.cls}`}>
      <i className="dot" /> {m.label}
    </span>
  );
}
