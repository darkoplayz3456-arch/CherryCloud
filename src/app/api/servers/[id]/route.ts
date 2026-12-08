import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth";
import { fleetView } from "@/lib/store";

export const runtime = "nodejs";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const s = await getAdminSession();
  if (!s) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const servers = fleetView(true); // admin detail includes SSH creds (server-side only)
  const srv = servers.find((x) => x.id === id);
  if (!srv) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ server: srv });
}
