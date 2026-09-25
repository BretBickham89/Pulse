import Link from "next/link";
import { Activity, Code2, RefreshCw, ShieldCheck, Timer, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/server/auth/session";

export const dynamic = "force-dynamic";

const FEATURES = [
  {
    icon: Activity,
    title: "Live order tracking",
    body: "Every order streams status updates to your dashboard in real time.",
  },
  {
    icon: Timer,
    title: "Drip-feed & scheduling",
    body: "Spread delivery over hours or days, or automate with recurring subscriptions.",
  },
  {
    icon: RefreshCw,
    title: "Refill guarantee",
    body: "Eligible services include one-click and automatic refills within the guarantee window.",
  },
  {
    icon: Code2,
    title: "Developer API",
    body: "REST API with OpenAPI docs, plus a drop-in SMM v2 compatible endpoint for resellers.",
  },
  {
    icon: Wallet,
    title: "Flexible payments",
    body: "Cards, Apple Pay, Google Pay, PayPal and crypto, with automatic deposit bonuses.",
  },
  {
    icon: ShieldCheck,
    title: "Automatic refunds",
    body: "Anything we can't deliver is refunded to your balance automatically.",
  },
];

export default async function LandingPage() {
  const user = await getCurrentUser();
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5">
        <Link href="/" className="flex items-center gap-2 text-lg font-bold">
          <span className="grid h-8 w-8 place-items-center rounded-md bg-primary text-primary-foreground">
            P
          </span>
          Pulse SMM
        </Link>
        <nav className="flex items-center gap-2">
          <Link href="/docs" className="px-3 text-sm text-muted-foreground hover:text-foreground">
            API docs
          </Link>
          {user ? (
            <Button asChild>
              <Link href="/dashboard">Dashboard</Link>
            </Button>
          ) : (
            <>
              <Button variant="ghost" asChild>
                <Link href="/login">Sign in</Link>
              </Button>
              <Button asChild>
                <Link href="/register">Get started</Link>
              </Button>
            </>
          )}
        </nav>
      </header>

      <section className="mx-auto max-w-4xl px-4 pb-16 pt-12 text-center sm:pt-20">
        <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">
          Grow your audience with <span className="text-primary">measurable</span> delivery
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-muted-foreground">
          Views, followers and engagement services across every major platform — with transparent
          pricing, live tracking, and automatic refunds for anything not delivered.
        </p>
        <div className="mt-8 flex justify-center gap-3">
          <Button size="lg" asChild>
            <Link href={user ? "/orders/new" : "/register"}>Place your first order</Link>
          </Button>
          <Button size="lg" variant="outline" asChild>
            <Link href={user ? "/services" : "/login"}>Browse services</Link>
          </Button>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-4 px-4 pb-24 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map(({ icon: Icon, title, body }) => (
          <div key={title} className="rounded-lg border bg-card p-6">
            <Icon className="h-6 w-6 text-primary" />
            <h3 className="mt-3 font-semibold">{title}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{body}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
