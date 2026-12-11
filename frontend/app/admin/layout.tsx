import type { Metadata } from "next";

// Staff-only pages: keep them out of search results.
export const metadata: Metadata = { title: "Relive | Agents admin", robots: { index: false, follow: false } };

export default function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Staff pages are English only, whatever language a customer cookie on this browser set <html lang> to.
  return (
    <div lang="en" className="contents">
      {children}
    </div>
  );
}
