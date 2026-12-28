"use client";

// The Super Admin's list of all customers (app/admin/agents, ?view=customers), also those who came without a partner. A
// click opens their page (customer-detail.tsx) at &customer=<id>. Only people who confirmed their mobile number with an OTP
// are in it (backend: services/customer.ts).

import { ChevronRight, Loader2, RotateCw, Search, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { formatMobile, ui, type Fail } from "./agent-admin-dialogs";
import { CustomerDetail } from "./customer-detail";
import { CARD, Choice, Content, day, Hero, initials, num } from "./dashboard-ui";
import { DownloadReport } from "./download-report";
import { CATEGORY, type LoanCategory } from "./partner-performance";

type Customer = {
  id: string; name: string | null; mobile: string | null; mobileLast4: string; signedUpAt: string;
  status: "SIGNED_IN" | "REGISTERED" | "COMPLETED"; // SIGNED_IN: stopped before giving their name
  category: LoanCategory | null; partner: string | null; askedForHelp: boolean;
};

const STATUS: Record<Customer["status"], string> = { SIGNED_IN: "Only signed in", REGISTERED: "Registered", COMPLETED: "Onboarded" };
type Filter = "ALL" | "WRITE_OFF" | "NPA" | "HELP" | "PENDING";
const FILTERS: { value: Filter; label: string; fits: (customer: Customer) => boolean }[] = [
  { value: "ALL", label: "All", fits: () => true },
  { value: "WRITE_OFF", label: "Write-off", fits: (customer) => customer.category === "WRITE_OFF" },
  { value: "NPA", label: "NPA", fits: (customer) => customer.category === "NPA" },
  { value: "HELP", label: "Asked for help", fits: (customer) => customer.askedForHelp },
  { value: "PENDING", label: "Not onboarded", fits: (customer) => customer.status !== "COMPLETED" },
];
const PAGE = 50;

const customerFromUrl = () => new URLSearchParams(window.location.search).get("customer") ?? "";

/** `switcher`: goes back to the partners. */
export function CustomerBoard({ switcher, fail }: { switcher: React.ReactNode; fail: Fail }) {
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");
  const [limit, setLimit] = useState(PAGE);
  const [openId, setOpenId] = useState(customerFromUrl); // "" = the list
  const listScroll = useRef(0);

  useEffect(() => {
    api.get<{ customers: Customer[] }>("/admin/customers").then(({ data }) => setCustomers(data.customers)).catch((requestError) => setError(fail(requestError)));
  }, [attempt, fail]);
  useEffect(() => {
    const sync = () => setOpenId(customerFromUrl());
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  // A customer's page opens at the top; going back returns to the same place in the list.
  useLayoutEffect(() => { window.scrollTo({ top: openId ? 0 : listScroll.current, behavior: "instant" }); }, [openId]);

  const open = (id: string) => {
    listScroll.current = window.scrollY;
    window.history.pushState(null, "", `?view=customers&customer=${id}`);
    setOpenId(id);
  };
  const close = () => {
    window.history.pushState(null, "", "?view=customers");
    setOpenId("");
  };

  const found = useMemo(() => {
    const words = query.trim().toLowerCase();
    const digits = query.replace(/\D/g, "");
    return (customers ?? []).filter((customer) => !words || customer.name?.toLowerCase().includes(words) || (digits.length > 0 && (customer.mobile ?? customer.mobileLast4).includes(digits)));
  }, [customers, query]);
  const shown = found.filter(FILTERS.find(({ value }) => value === filter)!.fits);
  const pick = (value: Filter) => { setFilter(value); setLimit(PAGE); };

  return (
    <>
      {openId && <CustomerDetail key={openId} id={openId} backTo="All customers" onBack={close} fail={fail} />}
      {/* Only hidden behind a customer's page, so going back is instant and in the same place. */}
      <div hidden={Boolean(openId)}>
        <Hero
          back={switcher} title="Customers" actions={<DownloadReport path="/admin/agents/report" everyone fail={fail} />}
          below={<p className="mt-1.5 max-w-2xl text-sm text-white/65">Everyone who signed in to Relive, with or without a partner. Click a name for their score, loans and what they need.</p>}
        />
        <Content>
          <section className={CARD} aria-label="Customer list">
            {!customers ? (
              <div className="flex min-h-64 flex-col items-center justify-center px-6 py-14 text-center" role={error ? "alert" : "status"}>
                {error ? (
                  <>
                    <p className="font-medium">Couldn&apos;t load the customers</p>
                    <p className={`mt-1 max-w-sm text-sm ${ui.muted}`}>{error}</p>
                    <button type="button" onClick={() => { setError(""); setAttempt(attempt + 1); }} className={`${ui.secondary} mt-4`}><RotateCw className="size-4" aria-hidden="true" /> Try again</button>
                  </>
                ) : <><Loader2 className="size-6 animate-spin text-emerald-600" aria-hidden="true" /><span className="sr-only">Loading</span></>}
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-3 border-b border-[#eef3f0] px-4 py-4 sm:px-6 lg:flex-row lg:items-center">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[#5d7367]" aria-hidden="true" />
                    <input
                      type="search" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(PAGE); }} placeholder="Search by name or mobile number"
                      aria-label="Search customers" className={`${ui.input} h-10 pl-10`}
                    />
                  </div>
                  <Choice label="Show" value={filter} onChange={pick} className="min-w-0 max-sm:w-full" options={FILTERS.map(({ value, label, fits }) => ({ value, label, count: found.filter(fits).length }))} />
                </div>
                {shown.length === 0 ? (
                  <div className="px-6 py-12 text-center">
                    <p className="font-medium">{customers.length ? `No customers match${query ? ` “${query}”` : ""}` : "No customers yet"}</p>
                    {customers.length > 0 && (
                      <button type="button" onClick={() => { setQuery(""); pick("ALL"); }} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-emerald-700 hover:underline">
                        <X className="size-3.5" aria-hidden="true" /> Clear search and filters
                      </button>
                    )}
                  </div>
                ) : (
                  <ul className="divide-y divide-[#eef3f0]">
                    {shown.slice(0, limit).map((customer) => <CustomerRow key={customer.id} customer={customer} onOpen={open} />)}
                  </ul>
                )}
                {shown.length > limit && (
                  <div className="border-t border-[#eef3f0] p-4 text-center">
                    <button type="button" onClick={() => setLimit(limit + PAGE)} className={ui.secondary}>Show more ({num(shown.length - limit)} left)</button>
                  </div>
                )}
              </>
            )}
          </section>
        </Content>
      </div>
    </>
  );
}

function CustomerRow({ customer, onOpen }: { customer: Customer; onOpen: (id: string) => void }) {
  const tag = "inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium";
  return (
    <li>
      <button
        type="button" onClick={() => onOpen(customer.id)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm transition hover:bg-[#f7faf8] focus-visible:bg-[#f0f5f2] focus-visible:outline-none sm:px-6"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-50 text-xs font-semibold text-emerald-800" aria-hidden="true">{customer.name ? initials(customer.name) : "?"}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium break-words">
            <span className="mr-2 max-sm:block">{customer.name ?? "No name given"}</span>
            <span className={`font-normal whitespace-nowrap tabular-nums ${ui.muted}`}>{customer.mobile ? formatMobile(customer.mobile) : `###### ${customer.mobileLast4}`}</span>
          </span>
          <span className={`block text-xs ${ui.muted}`}>{day(customer.signedUpAt)} · {customer.partner ? `via ${customer.partner}` : "without a partner"}</span>
        </span>
        <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 max-sm:max-w-28">
          {customer.askedForHelp && <span className={`${tag} bg-sky-50 text-sky-800`}>Asked for help</span>}
          {customer.category && customer.category !== "OTHER" && <span className={`${tag} ${CATEGORY[customer.category].tag}`}>{CATEGORY[customer.category].label}</span>}
          <span className={`${tag} ${customer.status === "COMPLETED" ? "bg-emerald-50 text-emerald-800" : "bg-[#eef3f0] text-[#5d7367]"}`}>{STATUS[customer.status]}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-[#9aaea3] max-sm:hidden" aria-hidden="true" />
      </button>
    </li>
  );
}
