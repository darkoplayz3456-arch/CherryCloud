import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth";
import { fleetView } from "@/lib/store";

export const runtime = "nodejs";

// SSH credentials endpoint — admin session required. The root password is stored
// server-side only (agent-registered state); it is never embedded in client JS bundles.
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const s = await getAdminSession();
  if (!s) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const servers = fleetView(true);
  const srv = servers.find((x) => x.id === id);
  if (!srv) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!srv.creds) {
    return NextResponse.json(
      { error: "No SSH credentials yet — server is not provisioned by a host agent" },
      { status: 409 }
    );
  }
  return NextResponse.json({ creds: { ...srv.creds, password: srv._rootPassword ?? srv.creds.password } });
}
