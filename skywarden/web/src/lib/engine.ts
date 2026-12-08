import { BACKEND_URL } from "./env";
import { supabaseBrowser } from "./supabase/client";

export type Drone = {
  id: string; x: number; y: number; true_x?: number; true_y?: number; twin_x: number; twin_y: number; mode: string; status: "ok" | "attack" | "rtl";
  battery: number; residual: number; anomaly: number; nav_mode: string; path: [number, number][]; session: { alg: string; gen: number } | null;
};
export type LogLine = { seq: number; t: number; role: string; tool: string; detail: string; level: string };
export type Incident = {
  id: string; drone: string; category_name: string; severity: string; confidence: number; technique: string | null;
  proposal: { reason: string; commands: { kind: string; drone: string; params: Record<string, unknown> }[] };
  evidence: { family: string; message: string }[];
};
export type Kpis = Record<string, number | null>;
export type State = {
  t: number; drones: Drone[]; rogue: { x: number; y: number } | null; nfz: { id: string; x: number; y: number; r: number }[];
  sector: [number, number, number, number]; home: [number, number]; kpis: Kpis; queue: Incident[]; log: LogLine[];
  settings: { signing_enforced: boolean; replay_guard: boolean; speed: number; auto_redteam: boolean; show_truth: boolean; demo: boolean };
  versions: Record<string, number>;
};

export async function token(): Promise<string> {
  const { data } = await supabaseBrowser().auth.getSession();
  if (!data.session) throw new Error("not signed in");
  return data.session.access_token;
}

export async function engine<T>(path: string, body?: unknown, method?: string): Promise<T> {
  const res = await fetch(`${BACKEND_URL}/api${path}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
  if (!res.ok) throw new Error((data && (data as { detail?: string }).detail) || res.statusText);
  return data as T;
}

export async function openSocket(onMessage: (m: any) => void, onState: (live: boolean) => void): Promise<() => void> {
  let closed = false, ws: WebSocket | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  const connect = async () => {
    if (closed) return;
    try {
      const url = BACKEND_URL.replace(/^http/, "ws") + `/ws?token=${encodeURIComponent(await token())}`; // fresh token each reconnect
      ws = new WebSocket(url);
      ws.onopen = () => onState(true);
      ws.onmessage = (e) => onMessage(JSON.parse(e.data));
      ws.onclose = () => { onState(false); if (!closed) timer = setTimeout(connect, 2500); };
    } catch { timer = setTimeout(connect, 5000); }
  };
  await connect();
  return () => { closed = true; clearTimeout(timer); ws?.close(); };
}
