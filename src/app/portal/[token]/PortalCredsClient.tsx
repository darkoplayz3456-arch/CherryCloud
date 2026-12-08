"use client";
import { useEffect, useState } from "react";

export default function PortalCredsClient({ token }: { token: string }) {
  const [creds, setCreds] = useState<{ host: string; port: number; user: string; password: string } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    fetch(`/api/portal/${token}/creds`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) setErr(d.error);
        else setCreds(d.creds);
      })
      .catch(() => setErr("Failed to load"));
  }, [token]);
  if (err) return <div style={{ color: "var(--warn)", fontSize: 13 }}>{err}</div>;
  if (!creds) return <div className="shimmer" style={{ height: 90 }} />;
  return (
    <div className="kv">
      <div className="k">Host</div><div className="v mono">{creds.host}</div>
      <div className="k">Port</div><div className="v mono">{creds.port}</div>
      <div className="k">User</div><div className="v mono">{creds.user}</div>
      <div className="k">Password</div><div className="v mono">{creds.password}</div>
      <div className="k">Command</div><div className="v mono">ssh -p {creds.port} {creds.user}@{creds.host}</div>
    </div>
  );
}
