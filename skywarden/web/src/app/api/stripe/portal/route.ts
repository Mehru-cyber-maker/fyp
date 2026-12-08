import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe";
import { SITE_URL } from "@/lib/env";

export async function POST() {
  const { data: { user } } = await supabaseServer().auth.getUser();
  if (!user) return NextResponse.json({ error: "not signed in" }, { status: 401 });
  const profile = await prisma.profile.findUnique({ where: { id: user.id } });
  if (!profile?.stripeCustomerId) return NextResponse.json({ error: "no billing account yet" }, { status: 409 });
  const s = await stripe().billingPortal.sessions.create({ customer: profile.stripeCustomerId, return_url: `${SITE_URL}/dashboard` });
  return NextResponse.json({ url: s.url });
}
