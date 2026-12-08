import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth";
import { fleetView, getLive } from "@/lib/store";

export const runtime = "nodejs";

export async function GET() {
  const s = await getAdminSession();
  if (!s) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const servers = fleetView(false); // passwords never ride the list endpoint
  const live = getLive();
  const agents = Object.values(live.agents).map((a) => ({
    agentId: a.agentId,
    lastSeen: a.lastSeen,
    serversRegistered: Object.keys(a.registeredServers).length,
  }));
  return NextResponse.json({
    servers,
    agents,
    totals: {
      count: servers.length,
      provisioned: servers.filter((x) => x.status === "PROVISIONED").length,
      unprovisioned: servers.filter((x) => x.status === "UNPROVISIONED").length,
      suspended: servers.filter((x) => x.status === "SUSPENDED").length,
      ramGb: servers.reduce((a, x) => a + x.plan.ramGb, 0),
    },
  });
}
