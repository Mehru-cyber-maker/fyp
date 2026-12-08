"use client";
import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => { Sentry.captureException(error); }, [error]);
  return <html lang="en"><body style={{ font: "16px system-ui", padding: 24 }}><h1>Something went wrong</h1><p>The error was reported. Reload the page to try again.</p></body></html>;
}
