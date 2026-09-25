import Link from "next/link";
import type { ReactNode } from "react";
import { Wallet } from "lucide-react";
import { AppShell, type NavItem } from "@/components/layout/app-shell";
import { requireUser } from "@/server/auth/session";
import { getSettings } from "@/server/settings/settings";
import { formatUsd } from "@/lib/format";

export const dynamic = "force-dynamic";

const NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "dashboard" },
  { href: "/orders/new", label: "New order", icon: "new" },
  { href: "/services", label: "Services", icon: "services" },
  { href: "/orders", label: "Orders", icon: "orders" },
  { href: "/bulk", label: "Bulk order", icon: "bulk" },
  { href: "/subscriptions", label: "Subscriptions", icon: "subscriptions" },
  { href: "/funds", label: "Add funds", icon: "funds" },
  { href: "/api-access", label: "API access", icon: "api" },
  { href: "/tickets", label: "Support", icon: "tickets" },
];

export default async function AppLayout({ children }: { children: ReactNode }) {
  const [user, settings] = await Promise.all([requireUser(), getSettings()]);
  return (
    <AppShell
      nav={NAV}
      title={settings.site.name}
      footerLink={
        user.role === "ADMIN" ? { href: "/admin", label: "Admin panel", icon: "admin" } : undefined
      }
      header={
        <>
          <Link
            href="/funds"
            className="flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-accent"
          >
            <Wallet className="h-4 w-4 text-primary" />
            <span className="tabular-nums">{formatUsd(user.balance.toString())}</span>
          </Link>
          <span className="hidden text-sm text-muted-foreground sm:inline">{user.email}</span>
        </>
      }
    >
      {settings.site.announcement && (
        <div className="mb-4 rounded-md border border-primary/30 bg-primary/5 px-4 py-2 text-sm">
          {settings.site.announcement}
        </div>
      )}
      {children}
    </AppShell>
  );
}
