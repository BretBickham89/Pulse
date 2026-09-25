"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { signOut } from "next-auth/react";
import {
  Activity,
  BarChart3,
  Boxes,
  CreditCard,
  FolderTree,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  ListOrdered,
  LogOut,
  Menu,
  Plus,
  Repeat,
  Server,
  Settings,
  Shield,
  ShoppingBag,
  Upload,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";

const ICONS = {
  dashboard: LayoutDashboard,
  services: ShoppingBag,
  orders: ListOrdered,
  new: Plus,
  bulk: Upload,
  subscriptions: Repeat,
  funds: CreditCard,
  api: KeyRound,
  tickets: LifeBuoy,
  users: Users,
  providers: Server,
  categories: FolderTree,
  settings: Settings,
  stats: BarChart3,
  catalog: Boxes,
  admin: Shield,
  activity: Activity,
} as const;

export interface NavItem {
  href: string;
  label: string;
  icon: keyof typeof ICONS;
}

export function AppShell({
  nav,
  children,
  header,
  title,
  footerLink,
}: {
  nav: NavItem[];
  children: ReactNode;
  header: ReactNode;
  title: string;
  footerLink?: NavItem;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // Most specific match wins, so /orders/new highlights "New order" but not "Orders".
  const matches = (href: string) =>
    pathname === href ||
    (href !== "/admin" && href !== "/dashboard" && pathname.startsWith(`${href}/`));
  const activeHref = nav
    .map((n) => n.href)
    .filter(matches)
    .sort((a, b) => b.length - a.length)[0];
  const isActive = (href: string) => href === activeHref;

  const sidebar = (
    <nav className="flex h-full flex-col gap-1 p-3">
      <Link href="/" className="mb-4 flex items-center gap-2 px-2 py-1 text-lg font-bold">
        <span className="grid h-8 w-8 place-items-center rounded-md bg-primary text-primary-foreground">
          P
        </span>
        {title}
      </Link>
      {nav.map((item) => {
        const Icon = ICONS[item.icon];
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setOpen(false)}
            className={cn(
              "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
              isActive(item.href)
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <Icon className="h-4 w-4" />
            {item.label}
          </Link>
        );
      })}
      <div className="mt-auto space-y-1 border-t pt-3">
        {footerLink && (
          <Link
            href={footerLink.href}
            className="flex items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent"
          >
            <Shield className="h-4 w-4" />
            {footerLink.label}
          </Link>
        )}
        <button
          onClick={() => signOut({ callbackUrl: "/login" })}
          className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent"
        >
          <LogOut className="h-4 w-4" />
          Sign out
        </button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen bg-muted/30">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r bg-background lg:block">
        {sidebar}
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 bg-background shadow-xl">
            {sidebar}
          </aside>
        </div>
      )}
      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b bg-background/95 px-4 backdrop-blur">
          <button
            className="lg:hidden"
            onClick={() => setOpen((o) => !o)}
            aria-label="Toggle navigation"
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <div className="ml-auto flex items-center gap-4">{header}</div>
        </header>
        <main className="mx-auto max-w-7xl p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
