import type { Metadata } from "next";
import "./globals.css";
import { PostHogProvider } from "@/components/PostHogProvider";
import { SITE_URL } from "@/lib/env";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "SkyWarden: drone fleet defence console", template: "%s · SkyWarden" },
  description: "Detect GPS spoofing, forged commands and replay on drone fleets, and approve every aircraft-bound command with a human in the loop. Simulation-first.",
  alternates: { canonical: "/" },
  openGraph: { title: "SkyWarden", description: "Human-approved drone fleet defence.", url: SITE_URL, type: "website" },
  verification: process.env.GOOGLE_SITE_VERIFICATION ? { google: process.env.GOOGLE_SITE_VERIFICATION } : undefined,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body><PostHogProvider>{children}</PostHogProvider></body>
    </html>
  );
}
