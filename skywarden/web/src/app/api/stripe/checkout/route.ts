import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe";
import { need, SITE_URL } from "@/lib/env";

export async function POST() {
  const { data: { user } } = await supabaseServer().auth.getUser();
  if (!user) return NextResponse.json({ error: "not signed in" }, { status: 401 });
  const profile = await prisma.profile.findUnique({ where: { id: user.id } });
  if (!profile) return NextResponse.json({ error: "no profile" }, { status: 409 });
  let customer = profile.stripeCustomerId;
  if (!customer) {
    customer = (await stripe().customers.create({ email: profile.email, metadata: { userId: user.id } })).id;
    await prisma.profile.update({ where: { id: user.id }, data: { stripeCustomerId: customer } });
  }
  const session = await stripe().checkout.sessions.create({
    mode: "subscription", customer, client_reference_id: user.id,
    line_items: [{ price: need("STRIPE_PRICE_PRO"), quantity: 1 }],
    success_url: `${SITE_URL}/dashboard?billing=success`, cancel_url: `${SITE_URL}/dashboard?billing=cancelled`,
    subscription_data: { metadata: { userId: user.id } },
  });
  return NextResponse.json({ url: session.url });
}
