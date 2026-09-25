"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Subscribes to /api/orders/stream (SSE) and refreshes the server-rendered page when
 * an order changes. Falls back to polling if the stream can't be established.
 * `orderId` narrows refreshes to a single order (detail page).
 */
export function LiveRefresh({ orderId, pollMs = 30_000 }: { orderId?: string; pollMs?: number }) {
  const router = useRouter();
  const [live, setLive] = useState(false);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const refresh = () => {
      // Coalesce bursts (e.g. a sync sweep updating many orders) into one refresh.
      if (pending.current) return;
      pending.current = setTimeout(() => {
        pending.current = null;
        router.refresh();
      }, 750);
    };

    let poll: ReturnType<typeof setInterval> | null = null;
    const es = new EventSource("/api/orders/stream");
    es.addEventListener("open", () => {
      setLive(true);
      if (poll) clearInterval(poll);
      poll = null;
    });
    es.addEventListener("order", (e) => {
      try {
        const data = JSON.parse((e as MessageEvent<string>).data) as { orderId: string };
        if (!orderId || data.orderId === orderId) refresh();
      } catch {
        /* ignore malformed */
      }
    });
    es.addEventListener("error", () => {
      setLive(false);
      poll ??= setInterval(() => router.refresh(), pollMs);
    });

    return () => {
      es.close();
      if (poll) clearInterval(poll);
      if (pending.current) clearTimeout(pending.current);
    };
  }, [router, orderId, pollMs]);

  return (
    <span
      className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
      title={live ? "Live updates on" : "Polling"}
    >
      <span
        className={`h-2 w-2 rounded-full ${live ? "animate-pulse bg-success" : "bg-muted-foreground/50"}`}
      />
      {live ? "Live" : "Auto-refresh"}
    </span>
  );
}
