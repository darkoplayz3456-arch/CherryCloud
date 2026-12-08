import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth";
import { fleetView } from "@/lib/store";
import type { Transporter } from "nodemailer";

export const runtime = "nodejs";

// Email VPS credentials to a customer. Requires SMTP_* env vars. If SMTP is not
// configured we return 503 with the exact reason — we never pretend to have sent mail.
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const s = await getAdminSession();
  if (!s) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const to = String(body?.to ?? "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
    return NextResponse.json({ error: "Valid 'to' email required" }, { status: 400 });
  }

  const srv = fleetView(true).find((x) => x.id === id);
  if (!srv) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!srv.creds) {
    return NextResponse.json(
      { error: "Server has no real credentials yet (UNPROVISIONED) — nothing to email" },
      { status: 409 }
    );
  }
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return NextResponse.json(
      {
        error: "SMTP not configured on the server (SMTP_HOST / SMTP_USER / SMTP_PASS). Email NOT sent — no fake delivery.",
      },
      { status: 503 }
    );
  }

  const mod = (await import("nodemailer")) as unknown as {
    default: { createTransport: (opts: Record<string, unknown>) => Transporter };
  };
  const transport = mod.default.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: process.env.SMTP_SECURE === "1",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  const text = [
    `Your CherryCloud server ${srv.name} (${srv.id}) is ready.`,
    ``,
    `Plan: ${srv.plan.ramGb} GB RAM / ${srv.plan.cores} vCPU / ${srv.plan.storageLabel}`,
    `OS:   ${srv.plan.os}`,
    `SSH:  ${srv.creds.user} @ ${srv.creds.host}:${srv.creds.port}`,
    `Pass: ${srv._rootPassword}`,
    `IPv4: ${srv.ipv4 ?? "-"} (${srv.ipKind ?? "-"})`,
    `IPv6: ${srv.ipv6 ?? "-"}`,
    `Location: ${srv.location ? `${srv.location.city}, ${srv.location.country}` : "-"}`,
    `Portal: /portal/${srv.accessToken}`,
  ].join("\n");
  try {
    await transport.sendMail({
      from: process.env.SMTP_FROM ?? process.env.SMTP_USER,
      to,
      subject: `CherryCloud — credentials for ${srv.name}`,
      text,
    });
    return NextResponse.json({ ok: true, sentTo: to });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: `SMTP send failed: ${e instanceof Error ? e.message : String(e)}` },
      { status: 502 }
    );
  }
}
