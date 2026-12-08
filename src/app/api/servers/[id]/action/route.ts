import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getAdminSession } from "@/lib/auth";
import { pushCommand, fleetView } from "@/lib/store";

export const runtime = "nodejs";

const ACTIONS = ["start", "stop", "rebuild", "suspend", "unsuspend"] as const;

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const s = await getAdminSession();
  if (!s) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const action = body?.action;
  if (!ACTIONS.includes(action)) return NextResponse.json({ error: "Invalid action" }, { status: 400 });

  const srv = fleetView(false).find((x) => x.id === id);
  if (!srv) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (srv.status === "UNPROVISIONED" && action !== "suspend" && action !== "unsuspend") {
    return NextResponse.json(
      { error: "Server is UNPROVISIONED — no container exists on any host. Action queued anyway." },
      { status: 409 }
    );
  }

  const cmd = {
    id: randomUUID(),
    serverId: id,
    action,
    issuedBy: s.u,
    issuedAt: new Date().toISOString(),
    state: "pending" as const,
  };
  pushCommand(cmd);
  return NextResponse.json({
    ok: true,
    command: cmd,
    note: "Queued. It executes when the host agent next polls /api/agent (default: every 5s).",
  });
}
