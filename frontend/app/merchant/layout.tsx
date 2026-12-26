import type { Metadata } from "next";

// Partner sign-in and the CSP dashboard: keep them out of search results.
export const metadata: Metadata = { title: "Relive | Partners", robots: { index: false, follow: false } };

export default function MerchantLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Staff pages are English only, whatever language a customer cookie on this browser set <html lang> to.
  return (
    <div lang="en" className="contents">
      {children}
    </div>
  );
}
