import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { agentSeen, applyRegistration, getLive, pendingCommands, completeCommand, loadFleet } from "@/lib/store";

export const runtime = "nodejs";

function auth(req: NextRequest): boolean {
  const h = req.headers.get("authorization") ?? "";
  const t = process.env.AGENT_TOKEN ?? "";
  return Boolean(t) && h === `Bearer ${t}`;
}

// GET  — agent heartbeat + command pickup (long-poll-lite: returns immediately)
export async function GET(req: NextRequest) {
  if (!auth(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const agentId = url.searchParams.get("agentId");
  if (!agentId) return NextResponse.json({ error: "agentId required" }, { status: 400 });
  agentSeen(agentId);
  const cmds = pendingCommands(agentId);
  const fleet = loadFleet().filter((s) => s.status !== "UNPROVISIONED").map((s) => ({
    id: s.id,
    plan: s.plan,
    name: s.name,
  }));
  return NextResponse.json({ ok: true, commands: cmds, desiredFleet: fleet });
}

// POST — agent registers/updates a server with REAL data (IPs, location, ssh, metrics)
export async function POST(req: NextRequest) {
  if (!auth(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Bad JSON" }, { status: 400 });

  const { type } = body as { type?: string };

  if (type === "register") {
    const reg = body.registration;
    const agentId = body.agentId;
    if (!agentId || !reg?.serverId) return NextResponse.json({ error: "agentId + registration.serverId required" }, { status: 400 });
    const s = applyRegistration(String(agentId), reg);
    if (!s) return NextResponse.json({ error: `Unknown serverId ${reg.serverId}` }, { status: 404 });
    return NextResponse.json({ ok: true, serverId: s.id });
  }

  if (type === "command-result") {
    const { commandId, ok, result } = body as { commandId?: string; ok?: boolean; result?: string };
    if (!commandId) return NextResponse.json({ error: "commandId required" }, { status: 400 });
    completeCommand(commandId, ok ? "done" : "failed", String(result ?? ""));
    return NextResponse.json({ ok: true });
  }

  if (type === "heartbeat") {
    agentSeen(String(body.agentId ?? "unknown"));
    return NextResponse.json({ ok: true, serverTime: new Date().toISOString() });
  }

  return NextResponse.json({ error: "Unknown type" }, { status: 400 });
}
