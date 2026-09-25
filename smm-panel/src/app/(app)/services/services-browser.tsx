"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Calculator, RefreshCw, Search, Timer, XCircle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CatalogCategory, CatalogService } from "@/server/catalog/catalog";

export function ServicesBrowser({
  categories,
  services,
}: {
  categories: CatalogCategory[];
  services: CatalogService[];
}) {
  const [category, setCategory] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [calc, setCalc] = useState<Record<string, number>>({});

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return services.filter(
      (s) =>
        (category === "all" || s.categoryId === category) &&
        (!q || s.name.toLowerCase().includes(q) || String(s.publicId) === q.replace("#", "")),
    );
  }, [services, category, query]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative sm:w-72">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search services or #id"
            className="pl-9"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[{ id: "all", name: "All" }, ...categories].map((c) => (
            <button
              key={c.id}
              onClick={() => setCategory(c.id)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                category === c.id
                  ? "border-primary bg-primary text-primary-foreground"
                  : "hover:bg-accent",
              )}
            >
              {c.name}
            </button>
          ))}
        </div>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>ID</TableHead>
            <TableHead>Service</TableHead>
            <TableHead className="text-right">Rate / 1k</TableHead>
            <TableHead className="hidden text-right md:table-cell">Min / Max</TableHead>
            <TableHead className="w-44">
              <span className="flex items-center gap-1">
                <Calculator className="h-3 w-3" /> Calculator
              </span>
            </TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {filtered.map((s) => {
            const qty = calc[s.id] ?? s.min;
            const outOfRange = qty < s.min || qty > s.max;
            return (
              <TableRow key={s.id}>
                <TableCell className="text-muted-foreground">#{s.publicId}</TableCell>
                <TableCell>
                  <p className="font-medium">{s.name}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <Badge variant="secondary">{s.categoryName}</Badge>
                    {s.refill && (
                      <Badge variant="success">
                        <RefreshCw className="mr-1 h-3 w-3" />
                        {s.refillDays}d refill
                      </Badge>
                    )}
                    {s.dripfeed && (
                      <Badge variant="outline">
                        <Timer className="mr-1 h-3 w-3" />
                        Drip-feed
                      </Badge>
                    )}
                    {s.cancel && (
                      <Badge variant="outline">
                        <XCircle className="mr-1 h-3 w-3" />
                        Cancel
                      </Badge>
                    )}
                  </div>
                  {s.description && (
                    <p className="mt-1 max-w-md text-xs text-muted-foreground">{s.description}</p>
                  )}
                </TableCell>
                <TableCell className="text-right font-medium tabular-nums">
                  {formatUsd(s.rate)}
                </TableCell>
                <TableCell className="hidden text-right tabular-nums text-muted-foreground md:table-cell">
                  {s.min.toLocaleString()} / {s.max.toLocaleString()}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      className={cn("h-8 w-24", outOfRange && "border-destructive")}
                      value={qty}
                      min={s.min}
                      max={s.max}
                      onChange={(e) => setCalc((c) => ({ ...c, [s.id]: Number(e.target.value) }))}
                      aria-label={`Quantity for ${s.name}`}
                    />
                    <span className="text-sm tabular-nums">
                      {formatUsd((Number(s.rate) * (qty || 0)) / 1000)}
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  <Button size="sm" asChild>
                    <Link href={`/orders/new?service=${s.id}&quantity=${qty}`}>Order</Link>
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {filtered.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No services match your search.
        </p>
      )}
    </div>
  );
}
