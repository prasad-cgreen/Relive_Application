import type { Metadata } from "next";

// Merchant pages (sign-in and dashboard): keep them out of search results.
export const metadata: Metadata = { title: "Relive | Merchant", robots: { index: false, follow: false } };

export default function MerchantLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
