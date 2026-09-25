"use client";

import { useState } from "react";

export interface VolumePoint {
  date: string; // YYYY-MM-DD
  orders: number;
  revenue: number;
}

/**
 * Single-series bar chart: daily order count (magnitude over time → bars, one hue).
 * Thin bars with 4px rounded tops anchored to the baseline, 2px gaps, recessive grid,
 * per-bar hover tooltip with generous hit targets, and a table view for accessibility.
 */
export function VolumeChart({ data }: { data: VolumePoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = 180;
  const pad = { top: 12, right: 8, bottom: 22, left: 32 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;
  const max = Math.max(1, ...data.map((d) => d.orders));
  const niceMax = Math.ceil(max / 5) * 5 || 5;
  const slot = innerW / Math.max(1, data.length);
  const barW = Math.max(4, Math.min(28, slot - 2)); // 2px gap between bars
  const ticks = [0, niceMax / 2, niceMax];
  const y = (v: number) => pad.top + innerH - (v / niceMax) * innerH;
  const fmtDay = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  const active = hover !== null ? data[hover] : null;

  return (
    <figure className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full"
        role="img"
        aria-label="Orders per day, last 14 days"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={pad.left}
              x2={W - pad.right}
              y1={y(t)}
              y2={y(t)}
              className="stroke-border"
              strokeWidth={1}
            />
            <text
              x={pad.left - 6}
              y={y(t)}
              dy="0.32em"
              textAnchor="end"
              className="fill-muted-foreground text-[10px]"
            >
              {t}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = pad.left + i * slot + (slot - barW) / 2;
          const top = y(d.orders);
          const h = pad.top + innerH - top;
          const r = Math.min(4, barW / 2, h);
          // Rounded top corners only; flat on the baseline.
          const path =
            h <= 0
              ? ""
              : `M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${top + h} Z`;
          return (
            <g key={d.date} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              {/* Hit target spans the full slot height, bigger than the mark */}
              <rect
                x={pad.left + i * slot}
                y={pad.top}
                width={slot}
                height={innerH}
                fill="transparent"
              />
              {path && (
                <path d={path} className={hover === i ? "fill-primary" : "fill-primary/75"} />
              )}
              {(i === data.length - 1 || (i % 3 === 0 && data.length - 1 - i >= 2)) && (
                <text
                  x={x + barW / 2}
                  y={H - 6}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[10px]"
                >
                  {fmtDay(d.date)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {active && hover !== null && (
        <div
          className="pointer-events-none absolute -translate-x-1/2 rounded-md border bg-card px-2.5 py-1.5 text-xs shadow-md"
          style={{ left: `${((pad.left + hover * slot + slot / 2) / W) * 100}%`, top: 0 }}
        >
          <p className="font-medium">{fmtDay(active.date)}</p>
          <p className="text-muted-foreground">
            {active.orders.toLocaleString()} orders · ${active.revenue.toFixed(2)}
          </p>
        </div>
      )}
      <details className="mt-2 text-xs text-muted-foreground">
        <summary className="cursor-pointer">View as table</summary>
        <table className="mt-2 w-full">
          <thead>
            <tr className="text-left">
              <th className="py-1 font-medium">Date</th>
              <th className="py-1 text-right font-medium">Orders</th>
              <th className="py-1 text-right font-medium">Revenue</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.date}>
                <td className="py-0.5">{fmtDay(d.date)}</td>
                <td className="py-0.5 text-right tabular-nums">{d.orders}</td>
                <td className="py-0.5 text-right tabular-nums">${d.revenue.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
