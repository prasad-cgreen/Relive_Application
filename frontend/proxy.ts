import { NextResponse, type NextRequest } from "next/server";

// One deployment, two addresses:
//   relive.co.in         customers: landing page, sign-up, dashboard. QR codes point here.
//   admin.relive.co.in   staff and partners: "/" is the Super Admin page (app/admin/agents), "/merchant" the partner sign-in
//                        and the CSP dashboard, "/network" the super distributors' and distributors' dashboard.
// The admin address serves only staff and partner pages and sends customer pages to the customer address. The
// customer address still serves /admin/agents, /merchant and /network, so nobody is locked out while admin.relive.co.in is being
// set up. admin.localhost:<port> behaves like the admin address locally.
// Same-address redirects are relative ("/"); a redirect to the customer address uses https when the server in front says
// the visitor came over https (X-Forwarded-Proto), as the app itself only ever sees plain http behind it.
const STAFF_PAGES = /^\/(admin|merchant|network)(\/|$)/;
const NOT_A_PAGE = /^\/(_next|assets|api|@|__|node_modules)|\.[a-z0-9]+$/i; // files, the API, Vite internals
const ADMIN = "admin.";
const redirect = (location: string) => new NextResponse(null, { status: 307, headers: { Location: location } });

export function proxy(request: NextRequest) {
  const url = request.nextUrl;
  if (!url.hostname.startsWith(ADMIN) || NOT_A_PAGE.test(url.pathname)) return NextResponse.next();
  if (url.pathname === "/") return NextResponse.rewrite(new URL("/admin/agents", url));
  if (url.pathname.startsWith("/admin")) return redirect("/"); // one address for the admin page
  if (STAFF_PAGES.test(url.pathname)) return NextResponse.next();
  // A customer page: on the customer address.
  const https = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https";
  return redirect(`${https ? "https:" : url.protocol}//${url.host.slice(ADMIN.length)}${url.pathname}${url.search}`);
}
