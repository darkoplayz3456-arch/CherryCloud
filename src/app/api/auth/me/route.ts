import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth";

export const runtime = "nodejs";

export async function GET() {
  const s = await getAdminSession();
  if (!s) return NextResponse.json({ user: null }, { status: 200 });
  return NextResponse.json({ user: { username: s.u, role: s.role } });
}
