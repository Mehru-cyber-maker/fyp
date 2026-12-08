"use client";
import { useEffect, useRef } from "react";
import type { State } from "@/lib/engine";

const COLORS = { ok: "#3ecf8e", attack: "#ff5c6c", rtl: "#f5b84b" } as const;

export function AirspaceMap({ s }: { s: State }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = Math.round(w * 0.62);
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.height = `${h}px`;
    const c = cv.getContext("2d")!; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
    const [x0, y0, x1, y1] = s.sector, sx = (x: number) => ((x - x0) / (x1 - x0)) * w, sy = (y: number) => h - ((y - y0) / (y1 - y0)) * h, k = w / (x1 - x0);
    const fg = getComputedStyle(document.body).color;
    for (const z of s.nfz) { c.beginPath(); c.arc(sx(z.x), sy(z.y), z.r * k, 0, 7); c.fillStyle = "rgba(255,92,108,.14)"; c.fill(); c.strokeStyle = "#ff5c6c"; c.setLineDash([5, 4]); c.stroke(); c.setLineDash([]); }
    c.fillStyle = "#5aa9ff"; c.fillRect(sx(s.home[0]) - 4, sy(s.home[1]) - 4, 8, 8);
    for (const d of s.drones) {
      c.strokeStyle = "rgba(90,169,255,.35)"; c.beginPath(); d.path.forEach((p, i) => (i ? c.lineTo(sx(p[0]), sy(p[1])) : c.moveTo(sx(p[0]), sy(p[1])))); c.closePath(); c.stroke();
      if (d.true_x != null && d.true_y != null && Math.hypot(d.true_x - d.x, d.true_y - d.y) > 3) { c.strokeStyle = fg; c.setLineDash([3, 3]); c.beginPath(); c.arc(sx(d.true_x), sy(d.true_y), 7, 0, 7); c.stroke(); c.setLineDash([]); }
      if (Math.hypot(d.twin_x - d.x, d.twin_y - d.y) > 3) { c.strokeStyle = "#f5b84b"; c.strokeRect(sx(d.twin_x) - 4, sy(d.twin_y) - 4, 8, 8); }
      c.fillStyle = COLORS[d.status] ?? COLORS.ok; c.beginPath(); c.arc(sx(d.x), sy(d.y), 6, 0, 7); c.fill();
      c.fillStyle = fg; c.font = "11px system-ui"; c.fillText(d.id.replace("UAV-", ""), sx(d.x) + 9, sy(d.y) + 4);
    }
    if (s.rogue) { c.strokeStyle = "#ff5c6c"; c.strokeRect(sx(s.rogue.x) - 6, sy(s.rogue.y) - 6, 12, 12); }
  }, [s]);
  return <canvas ref={ref} aria-label="Airspace map" />;
}
