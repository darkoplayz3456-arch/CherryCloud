import { NextRequest, NextResponse } from "next/server";
import { verifyAdminCredentials, issueSessionToken, SESSION_COOKIE, requireEnvConfig } from "@/lib/auth";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const cfg = requireEnvConfig();
  if (!cfg.ok) {
    return NextResponse.json(
      { error: `Server auth is not configured. Missing env: ${cfg.missing.join(", ")}` },
      { status: 500 }
    );
  }
  let body: { username?: string; password?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const { username = "", password = "" } = body;
  if (!verifyAdminCredentials(String(username), String(password))) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true, user: { username: String(username), role: "admin" } });
  res.cookies.set(SESSION_COOKIE, issueSessionToken(String(username)), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}
