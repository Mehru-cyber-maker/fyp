"use client";
import { useState } from "react";
import { track } from "./PostHogProvider";

export function BillingButtons({ plan, hasCustomer }: { plan: string; hasCustomer: boolean }) {
  const [busy, setBusy] = useState(false);
  async function go(path: string, evt: string) {
    setBusy(true);
    try {
      track(evt);
      const r = await fetch(path, { method: "POST" }); const j = await r.json();
      if (j.url) location.href = j.url; else alert(j.error ?? "Billing is not available");
    } finally { setBusy(false); }
  }
  return plan === "pro" || hasCustomer
    ? <button className="btn" disabled={busy} onClick={() => go("/api/stripe/portal", "billing_portal")}>Manage billing</button>
    : <button className="btn primary" disabled={busy} onClick={() => go("/api/stripe/checkout", "upgrade_click")}>Upgrade to Pro</button>;
}
