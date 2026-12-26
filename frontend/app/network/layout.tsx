import type { Metadata } from "next";

// The super distributors' and distributors' dashboard: keep them out of search results.
export const metadata: Metadata = { title: "Relive | My network", robots: { index: false, follow: false } };

export default function NetworkLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Staff pages are English only, whatever language a customer cookie on this browser set <html lang> to.
  return (
    <div lang="en" className="contents">
      {children}
    </div>
  );
}
