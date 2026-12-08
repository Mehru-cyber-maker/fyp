import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { Resend } from "resend";
import { prisma } from "@/lib/prisma";
import { need, SITE_URL } from "@/lib/env";

export const runtime = "nodejs";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** Called by the Python engine when an incident needs a human. Body is HMAC-SHA256 signed with SW_WEBHOOK_SECRET. */
export async function POST(req: Request) {
  const raw = await req.text();
  const want = createHmac("sha256", need("SW_WEBHOOK_SECRET")).update(raw).digest("hex");
  const got = req.headers.get("x-sw-signature") ?? "";
  if (got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) return NextResponse.json({ error: "bad signature" }, { status: 401 });
  const evt = JSON.parse(raw) as { event: string; incident: { id: string; drone: string; category_name: string; category: string; severity: string; confidence: number; summary: string; technique?: string } };
  if (evt.event !== "incident.awaiting_approval") return NextResponse.json({ ignored: true });
  const i = evt.incident;
  if (await prisma.incidentNotice.findUnique({ where: { incidentId: i.id } })) return NextResponse.json({ duplicate: true });
  const approvers = await prisma.profile.findMany({ where: { role: { in: ["admin", "operator"] } }, select: { email: true } });
  if (approvers.length && process.env.RESEND_API_KEY) {
    await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: process.env.ALERT_FROM_EMAIL ?? "SkyWarden <onboarding@resend.dev>",
      to: approvers.map((a) => a.email),
      subject: `[SkyWarden] ${i.severity.toUpperCase()}: ${i.category_name} on ${i.drone} needs approval`,
      html: `<p><b>${esc(i.id)}</b>: ${esc(i.summary)}</p><p>Severity ${esc(i.severity)}, confidence ${Math.round(i.confidence * 100)}%. ${esc(i.technique ?? "")}</p><p><a href="${esc(SITE_URL)}/dashboard">Review and approve</a></p>`,
    });
  }
  await prisma.incidentNotice.create({ data: { incidentId: i.id, drone: i.drone, category: i.category, severity: i.severity, emailedTo: approvers.length } });
  return NextResponse.json({ ok: true, emailed: approvers.length });
}
