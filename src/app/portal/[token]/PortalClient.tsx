"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

// Portal login gate: confirm the visitor understands the link is the credential.
export default function PortalClient({ portalToken }: { portalToken: string }) {
  const router = useRouter();
  const [ack, setAck] = useState(false);
  return (
    <div className="panel" style={{ marginBottom: 18 }}>
      <h2><span className="acc" /> Web terminal</h2>
      {!ack ? (
        <div className="info-box">
          This is a live console into the server. Anyone holding this link holds the console — keep the URL private.
          <div style={{ marginTop: 12 }}>
            <button className="btn primary" onClick={() => { setAck(true); router.refresh(); }}>
              I understand — open terminal
            </button>
          </div>
        </div>
      ) : (
        <PortalTerminalLazy portalToken={portalToken} />
      )}
    </div>
  );
}

import dynamic from "next/dynamic";
const Terminal = dynamic(() => import("@/components/Terminal"), { ssr: false, loading: () => <div className="shimmer" style={{ height: 440 }} /> });
function PortalTerminalLazy({ portalToken }: { portalToken: string }) {
  return <Terminal portalToken={portalToken} height={440} title="portal PTY" />;
}
