import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Providers } from "@/components/layout/providers";
import "./globals.css";

// Every page carries a per-request CSP nonce (see middleware), so nothing may be
// statically prerendered — a static page would ship scripts without the nonce.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Pulse SMM", template: "%s · Pulse SMM" },
  description:
    "Social media marketing services with real-time delivery tracking and a developer API.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
