// Server-side auth. Credentials come from environment only — never bundled into client JS.
// ADMIN_USERNAME / ADMIN_PASSWORD are compared in constant time.
// Session = HMAC-SHA256 signed payload in an HttpOnly cookie.
import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";
import { cookies } from "next/headers";

export const SESSION_COOKIE = "cc_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET not set — refusing to sign sessions");
  return s;
}

function sign(data: string): string {
  return createHmac("sha256", secret()).update(data).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) {
    // still do a comparison to keep timing flat-ish
    timingSafeEqual(Buffer.from(randomBytes(ab.length)), ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

export function verifyAdminCredentials(username: string, password: string): boolean {
  const U = process.env.ADMIN_USERNAME ?? "";
  const P = process.env.ADMIN_PASSWORD ?? "";
  if (!U || !P) return false;
  return safeEqual(username, U) && safeEqual(password, P);
}

export function issueSessionToken(username: string): string {
  const payload = JSON.stringify({ u: username, role: "admin", exp: Date.now() + SESSION_TTL_MS });
  const body = Buffer.from(payload).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function verifySessionToken(token: string | undefined | null): { u: string; role: string; exp: number } | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot < 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!safeEqual(sig, sign(body))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
    if (payload.role !== "admin") return null;
    return payload;
  } catch {
    return null;
  }
}

export async function getAdminSession(): Promise<{ u: string; role: string; exp: number } | null> {
  const jar = await cookies();
  return verifySessionToken(jar.get(SESSION_COOKIE)?.value);
}

export function sessionFromCookieHeader(cookieHeader: string | undefined): { u: string; role: string; exp: number } | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === SESSION_COOKIE) return verifySessionToken(decodeURIComponent(v.join("=")));
  }
  return null;
}

export function requireEnvConfig(): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!process.env.ADMIN_USERNAME) missing.push("ADMIN_USERNAME");
  if (!process.env.ADMIN_PASSWORD) missing.push("ADMIN_PASSWORD");
  if (!process.env.SESSION_SECRET) missing.push("SESSION_SECRET");
  if (!process.env.AGENT_TOKEN) missing.push("AGENT_TOKEN");
  return { ok: missing.length === 0, missing };
}
