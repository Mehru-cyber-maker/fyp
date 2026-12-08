import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { setRole, type Role } from "@/lib/roles";

const ROLES: Role[] = ["admin", "operator", "analyst"];

export async function POST(req: Request) {
  const { data: { user } } = await supabaseServer().auth.getUser();
  if (!user) return NextResponse.json({ error: "not signed in" }, { status: 401 });
  const me = await prisma.profile.findUnique({ where: { id: user.id } });
  if (me?.role !== "admin") return NextResponse.json({ error: "admin only" }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { email?: string; role?: string } | null;
  if (!body?.email || !ROLES.includes(body.role as Role)) return NextResponse.json({ error: "email and a valid role are required" }, { status: 400 });
  const target = await prisma.profile.findUnique({ where: { email: body.email.toLowerCase() } });
  if (!target) return NextResponse.json({ error: "no such user (they must sign in once first)" }, { status: 404 });
  await setRole(target.id, body.role as Role);
  return NextResponse.json({ ok: true, note: "the user must sign in again for the new role to reach the engine" });
}
