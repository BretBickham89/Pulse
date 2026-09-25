import type { ReactNode } from "react";
import Link from "next/link";
import { AppShell, type NavItem } from "@/components/layout/app-shell";
import { requireAdmin } from "@/server/auth/session";

export const dynamic = "force-dynamic";

const NAV: NavItem[] = [
  { href: "/admin", label: "Overview", icon: "stats" },
  { href: "/admin/orders", label: "Orders", icon: "orders" },
  { href: "/admin/users", label: "Users", icon: "users" },
  { href: "/admin/services", label: "Services", icon: "catalog" },
  { href: "/admin/categories", label: "Categories", icon: "categories" },
  { href: "/admin/providers", label: "Providers", icon: "providers" },
  { href: "/admin/tickets", label: "Tickets", icon: "tickets" },
  { href: "/admin/settings", label: "Settings", icon: "settings" },
];

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const admin = await requireAdmin();
  return (
    <AppShell
      nav={NAV}
      title="Pulse Admin"
      footerLink={{ href: "/dashboard", label: "Customer view", icon: "dashboard" }}
      header={
        <>
          <Link href="/dashboard" className="text-sm text-muted-foreground hover:text-foreground">
            Customer dashboard
          </Link>
          <span className="hidden text-sm text-muted-foreground sm:inline">{admin.email}</span>
        </>
      }
    >
      {children}
    </AppShell>
  );
}
