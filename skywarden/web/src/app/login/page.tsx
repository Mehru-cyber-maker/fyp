"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { track } from "@/components/PostHogProvider";

export default function Login() {
  const router = useRouter();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg("");
    const sb = supabaseBrowser();
    const { error } = mode === "in"
      ? await sb.auth.signInWithPassword({ email, password })
      : await sb.auth.signUp({ email, password, options: { emailRedirectTo: `${location.origin}/auth/callback` } });
    setBusy(false);
    if (error) { setMsg(error.message); return; }
    track(mode === "in" ? "signed_in" : "signed_up");
    if (mode === "up") { setMsg("Check your inbox to confirm your address."); return; }
    router.push("/dashboard"); router.refresh();
  }

  return (
    <main className="wrap" style={{ maxWidth: 380, paddingTop: 80 }}>
      <form className="card" onSubmit={submit}>
        <h1 style={{ marginTop: 0 }}>{mode === "in" ? "Sign in" : "Create account"}</h1>
        <label>Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></label>
        <label>Password<input type="password" required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "in" ? "current-password" : "new-password"} /></label>
        <button className="btn primary" disabled={busy}>{mode === "in" ? "Sign in" : "Sign up"}</button>{" "}
        <button type="button" className="btn" onClick={() => setMode(mode === "in" ? "up" : "in")}>{mode === "in" ? "Need an account?" : "Have an account?"}</button>
        <p role="alert" style={{ color: "var(--bad)", minHeight: 20 }}>{msg}</p>
      </form>
    </main>
  );
}
