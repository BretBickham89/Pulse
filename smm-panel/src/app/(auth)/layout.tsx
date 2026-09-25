import Link from "next/link";
import type { ReactNode } from "react";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-muted/30 px-4">
      <Link href="/" className="mb-6 flex items-center gap-2 text-xl font-bold">
        <span className="grid h-9 w-9 place-items-center rounded-md bg-primary text-primary-foreground">
          P
        </span>
        Pulse SMM
      </Link>
      <div className="w-full max-w-sm">{children}</div>
    </div>
  );
}
