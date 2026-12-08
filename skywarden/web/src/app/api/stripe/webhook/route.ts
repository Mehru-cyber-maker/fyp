import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { prisma } from "@/lib/prisma";
import { need } from "@/lib/env";
import { setRole } from "@/lib/roles";

export const runtime = "nodejs";

const ACTIVE = new Set(["active", "trialing"]);

async function apply(sub: Stripe.Subscription) {
  const userId = sub.metadata.userId;
  if (!userId) return;
  const profile = await prisma.profile.findUnique({ where: { id: userId } });
  if (!profile) return;
  const pro = ACTIVE.has(sub.status);
  await prisma.profile.update({ where: { id: userId }, data: { plan: pro ? "pro" : "free", stripeSubscription: sub.id } });
  if (profile.role !== "admin") await setRole(userId, pro ? "operator" : "analyst"); // pro unlocks approve + lab on the engine
}

export async function POST(req: Request) {
  const raw = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(raw, req.headers.get("stripe-signature") ?? "", need("STRIPE_WEBHOOK_SECRET"));
  } catch {
    return NextResponse.json({ error: "bad signature" }, { status: 400 });
  }
  if (await prisma.stripeEvent.findUnique({ where: { id: event.id } })) return NextResponse.json({ duplicate: true });
  if (event.type === "customer.subscription.created" || event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    await apply(event.data.object as Stripe.Subscription);
  }
  await prisma.stripeEvent.create({ data: { id: event.id, type: event.type } });
  return NextResponse.json({ received: true });
}
