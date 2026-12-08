import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { Console } from "@/components/Console";
import { BillingButtons } from "@/components/BillingButtons";

export const dynamic = "force-dynamic";
export const metadata = { title: "Console", robots: { index: false } };

export default async function Dashboard() {
  const { data: { user } } = await supabaseServer().auth.getUser();
  if (!user || !user.email) redirect("/login");
  const jwtRole = (user.app_metadata as { role?: string }).role;
  const profile = await prisma.profile.upsert({
    where: { id: user.id }, update: { email: user.email },
    create: { id: user.id, email: user.email, role: jwtRole ?? "analyst" },
  });
  return (
    <>
      <header className="top">
        <b>SkyWarden</b><span className="muted">{profile.email} · {profile.role} · {profile.plan}</span>
        <span className="sp row"><BillingButtons plan={profile.plan} hasCustomer={!!profile.stripeCustomerId} />
          <form action="/auth/signout" method="post"><button className="btn">Sign out</button></form></span>
      </header>
      <Console role={jwtRole ?? profile.role} plan={profile.plan} />
    </>
  );
}
