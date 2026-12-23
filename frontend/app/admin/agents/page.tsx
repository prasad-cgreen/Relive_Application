"use client";

import {
  ArrowDownWideNarrow, ArrowRight, BarChart3, Eye, EyeOff, KeyRound, Link2, Phone, Trash2, Loader2, LogOut, MoreHorizontal, Plus, QrCode, ScanLine, Search,
  ShieldCheck, Store, Trophy, Upload, UserCheck, Users, UserX, X,
} from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Toaster, toast } from "sonner";
import {
  AddAgentsDialog, ChangePasswordDialog, ContactDialog, DeactivateDialog, DeleteDialog, formatMobile, KIND_LABEL, plural, QrDialog, ui, type Agent,
  type AgentQr, type Kind,
} from "../../../components/agent-admin-dialogs";
import { CARD, initials, PartnerDetail, Status } from "../../../components/partner-detail";
import type { PerformanceQr } from "../../../components/partner-performance";
import { api, apiErrorCode, apiMessage } from "../../../lib/api";

// Staff page for referral partners, company agents and merchants (one shared password, stored in the database; changed
// on this page): add them one by one or from a CSV, share their QR codes, compare scans, referrals and onboarding,
// deactivate or delete them. Clicking one opens their own page (partner-detail.tsx) at ?partner=<id>: a query, not a
// path, because the admin address serves this page at "/" (proxy.ts). An agent's mobile number is their referral code;
// merchants sign in with theirs at /merchant/login and it stays private (their pamphlets print an optional contact
// number instead).
// Deleting a partner with history archives it (shown in All and under Archived) so the numbers stay.

type Filter = "all" | "active" | "inactive" | "archived";
type KindFilter = "all" | Kind;
type Sort = "referrals" | "scans" | "newest" | "name";

const partnerFromUrl = () => new URLSearchParams(window.location.search).get("partner") ?? "";
const added = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
export default function AgentsAdminPage() {
  const [phase, setPhase] = useState<"loading" | "login" | "ready" | "off">("loading");
  const [agents, setAgents] = useState<Agent[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [sort, setSort] = useState<Sort>("referrals");
  const [adding, setAdding] = useState<"one" | "csv" | null>(null);
  const [qr, setQr] = useState<AgentQr | null>(null);
  const [openId, setOpenId] = useState(""); // the partner whose page is open; "" = the list
  const listScroll = useRef(0);
  const [deactivating, setDeactivating] = useState<Agent | null>(null);
  const [deleting, setDeleting] = useState<Agent | null>(null);
  const [contactFor, setContactFor] = useState<Agent | null>(null);
  const [changingPassword, setChangingPassword] = useState(false);
  const [busyId, setBusyId] = useState("");

  /** Handles an expired admin sign-in (back to the password screen) and returns the message to show. */
  const fail = useCallback((error: unknown) => {
    if (apiErrorCode(error) === "ADMIN_AUTH_REQUIRED") {
      setPhase("login");
      setAdding(null);
      setQr(null);
      setDeactivating(null);
      setDeleting(null);
      setContactFor(null);
      setChangingPassword(false);
      return "Your admin sign-in has ended. Please sign in again.";
    }
    return apiMessage(error);
  }, []);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<{ agents: Agent[] }>("/admin/agents");
      setAgents(data.agents);
      setPhase("ready");
      return data.agents;
    } catch (error) {
      const code = apiErrorCode(error);
      if (code === "ADMIN_DISABLED") setPhase("off");
      else if (code === "ADMIN_AUTH_REQUIRED") setPhase("login");
      else { toast.error(apiMessage(error)); setPhase((current) => (current === "loading" ? "login" : current)); }
      return [];
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Open the partner named in the URL (refresh, shared link) and follow Back/Forward.
  useEffect(() => {
    const sync = () => setOpenId(partnerFromUrl());
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  // A partner's page opens at the top; going back returns to the same place in the list.
  useLayoutEffect(() => { window.scrollTo({ top: openId ? 0 : listScroll.current, behavior: "instant" }); }, [openId]);

  const openPartner = (agent: Agent) => {
    if (agent.id === openId) return;
    listScroll.current = window.scrollY;
    window.history.pushState(null, "", `?partner=${agent.id}`);
    setOpenId(agent.id);
  };
  const closePartner = () => {
    window.history.pushState(null, "", window.location.pathname);
    setOpenId("");
  };

  const fetchQr = async (agent: Agent) => (await api.get<{ link: string; image: string; contact: string | null }>(`/admin/agents/${agent.id}/qr`)).data;

  const showQr = async (agent: Agent) => {
    setBusyId(agent.id);
    try { setQr({ agent, ...(await fetchQr(agent)) }); }
    catch (error) { toast.error(fail(error)); }
    finally { setBusyId(""); }
  };

  const copyLink = async (agent: Agent) => {
    try {
      await navigator.clipboard.writeText((await fetchQr(agent)).link);
      toast.success(`${agent.name}'s referral link copied`);
    } catch (error) { toast.error(fail(error)); }
  };

  const setActive = async (agent: Agent, active: boolean) => {
    try {
      await api.post(`/admin/agents/${agent.id}/active`, { active });
      await load(); // before the dialog closes, so the row never shows the old status
      setDeactivating(null);
      toast.success(active ? `${agent.name} is active again` : `${agent.name} deactivated`);
    } catch (error) { toast.error(fail(error)); }
  };

  const remove = async (agent: Agent) => {
    try {
      await api.delete(`/admin/agents/${agent.id}`);
      const archived = (await load()).some((item) => item.id === agent.id); // a partner with history is kept, archived
      setDeleting(null);
      if (!archived && openId === agent.id) closePartner();
      toast.success(archived ? `${agent.name} archived. Their numbers stay under Archived.` : `${agent.name} deleted`);
    } catch (error) { toast.error(fail(error)); }
  };

  // One of a merchant's pamphlets, from their page.
  const showPamphletQr = async (agent: Agent, pamphlet: PerformanceQr) => {
    setBusyId(pamphlet.id);
    try {
      const { data } = await api.get<{ link: string; image: string; contact: string | null }>(`/admin/agents/${agent.id}/qr`, { params: { qr: pamphlet.id } });
      setQr({ agent, ...data, label: pamphlet.label });
    } catch (error) { toast.error(fail(error)); }
    finally { setBusyId(""); }
  };

  const saveContact = async (agent: Agent, publicPhone: string | null) => {
    try {
      await api.put(`/admin/agents/${agent.id}/contact`, { publicPhone });
      await load();
      return null;
    } catch (error) { return fail(error); }
  };

  const afterAdd = async (agentId: string) => {
    setAdding(null);
    const agent = (await load()).find((item) => item.id === agentId);
    if (agent) await showQr(agent);
  };

  /** A click anywhere on a row, unless it was to select text (a number to copy). */
  const openRow = (agent: Agent) => { if (!window.getSelection()?.toString()) openPartner(agent); };

  const logout = async () => {
    await api.post("/admin/logout").catch(() => undefined);
    setAgents([]);
    setPhase("login");
  };

  // Totals include archived partners: their history still counts.
  const stats = useMemo(() => {
    const ofKind = agents.filter((agent) => kindFilter === "all" || agent.kind === kindFilter);
    const sum = (key: "referrals" | "viaQr" | "scans" | "uniqueScans" | "onboarded") => ofKind.reduce((total, agent) => total + agent[key], 0);
    const top = ofKind.reduce<Agent | null>((best, agent) => (agent.referrals > (best?.referrals ?? 0) ? agent : best), null);
    const count = (status: Agent["status"]) => ofKind.filter((agent) => agent.status === status).length;
    return {
      kinds: ofKind.length, active: count("ACTIVE"), inactive: count("INACTIVE"), archived: count("ARCHIVED"),
      referrals: sum("referrals"), viaQr: sum("viaQr"), scans: sum("scans"), uniqueScans: sum("uniqueScans"), onboarded: sum("onboarded"), top,
    };
  }, [agents, kindFilter]);

  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    const digits = query.replace(/\D/g, "");
    return agents
      .filter((agent) => kindFilter === "all" || agent.kind === kindFilter)
      .filter((agent) => filter === "all" || agent.status === filter.toUpperCase())
      .filter((agent) => !words || agent.name.toLowerCase().includes(words) || (digits.length > 0 && agent.mobile.includes(digits)))
      .sort((a, b) =>
        sort === "name" ? a.name.localeCompare(b.name)
        : sort === "newest" ? b.createdAt.localeCompare(a.createdAt)
        : sort === "scans" ? b.scans - a.scans || b.referrals - a.referrals
        : b.referrals - a.referrals || b.viaQr - a.viaQr || a.name.localeCompare(b.name));
  }, [agents, query, filter, kindFilter, sort]);

  const open = agents.find((agent) => agent.id === openId);
  const partners = kindFilter === "MERCHANT" ? "merchant" : kindFilter === "AGENT" ? "agent" : "partner";

  if (phase === "loading" || phase === "login" || phase === "off") {
    return (
      <>
        <Toaster position="top-center" richColors />
        <SignIn phase={phase} onSignedIn={load} />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#f6f8f7] text-[#0c1a13] dark:bg-[#070e0a] dark:text-[#f0fdf4]">
      <Toaster position="top-center" richColors />
      <header className="sticky top-0 z-30 bg-[#07130c] text-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- static SVG */}
            <img src="/relive-logo-light.svg" alt="Relive" width={98} height={28} className="h-6 w-auto sm:h-7" />
            <span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">Admin</span>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setChangingPassword(true)} className="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm text-white/70 transition hover:bg-white/[0.07] hover:text-white">
              <KeyRound className="size-4" aria-hidden="true" /> <span className="max-sm:sr-only">Password</span>
            </button>
            <button type="button" onClick={() => void logout()} className="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm text-white/70 transition hover:bg-white/[0.07] hover:text-white">
              <LogOut className="size-4" aria-hidden="true" /> <span className="max-sm:sr-only">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:space-y-6 sm:px-6 sm:py-8">
        {open ? (
          <PartnerDetail
            key={open.id} agent={open} busyQr={busyId} onBack={closePartner} fail={fail} onContact={() => setContactFor(open)}
            onQr={(pamphlet) => void showPamphletQr(open, pamphlet)}
            actions={<Actions agent={open} busy={busyId === open.id} onQr={showQr} onCopy={copyLink} onContact={setContactFor} onDeactivate={setDeactivating} onReactivate={(a) => void setActive(a, true)} onDelete={setDeleting} />}
          />
        ) : (<>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Agents and merchants</h1>
            <p className={`mt-1 max-w-xl text-sm ${ui.muted}`}>
              They earn a benefit when people sign up with their number or QR code. A scan only counts as a referral once the person completes the PAN step.
            </p>
          </div>
          <div className="flex w-full gap-2 sm:w-auto">
            <button type="button" onClick={() => setAdding("csv")} className={`${ui.secondary} flex-1 sm:flex-none`}>
              <Upload className="size-4" aria-hidden="true" /> Upload CSV
            </button>
            <button type="button" onClick={() => setAdding("one")} className={`${ui.primary} flex-1 sm:flex-none`}>
              <Plus className="size-4" aria-hidden="true" /> Add
            </button>
          </div>
        </div>

        <div role="radiogroup" aria-label="Show agents or merchants" className="flex w-full rounded-xl bg-[#eef3f0] p-1 sm:w-fit dark:bg-[#08150f]">
          {(["all", "AGENT", "MERCHANT"] as const).map((value) => (
            <button
              key={value} type="button" role="radio" aria-checked={kindFilter === value} onClick={() => setKindFilter(value)}
              className={`flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition sm:flex-none ${
                kindFilter === value ? "bg-white text-[#0c1a13] shadow-sm dark:bg-[#16291e] dark:text-white" : "text-[#5d7367] hover:text-[#0c1a13] dark:text-[#8ba295]"
              }`}
            >
              {value === "all" ? "Everyone" : `${KIND_LABEL[value]}s`} <span className="tabular-nums opacity-60">{agents.filter((agent) => value === "all" || agent.kind === value).length}</span>
            </button>
          ))}
        </div>

        <dl className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <Stat icon={UserCheck} label={`Active ${partners}s`} value={stats.active.toLocaleString("en-IN")} hint={`of ${plural(stats.kinds, partners)} added`} />
          <Stat icon={ScanLine} label="QR scans" value={stats.scans.toLocaleString("en-IN")} hint={`${plural(stats.uniqueScans, "unique visitor")}`} />
          <Stat
            icon={Users} label="Users referred" value={stats.referrals.toLocaleString("en-IN")}
            hint={stats.referrals ? `${stats.onboarded.toLocaleString("en-IN")} onboarded · ${stats.viaQr.toLocaleString("en-IN")} via QR` : "No referrals yet"}
          />
          <Stat
            icon={Trophy} label={`Top ${partners}`} value={stats.top?.name ?? "—"} small
            hint={stats.top ? `${plural(stats.top.referrals, "referral")}` : "No referrals yet"}
          />
        </dl>

        <section className={CARD} aria-label="Agent list">
          {agents.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-16 text-center">
              <span className="grid size-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400">
                <Users className="size-7" aria-hidden="true" />
              </span>
              <h2 className="mt-4 text-lg font-semibold">No agents or merchants yet</h2>
              <p className={`mt-1 max-w-sm text-sm ${ui.muted}`}>Add your first agent or merchant to get their QR code, or upload a CSV to add many at once.</p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <button type="button" onClick={() => setAdding("csv")} className={ui.secondary}><Upload className="size-4" aria-hidden="true" /> Upload CSV</button>
                <button type="button" onClick={() => setAdding("one")} className={ui.primary}><Plus className="size-4" aria-hidden="true" /> Add</button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-3 border-b border-[#eef3f0] p-4 sm:flex-row sm:items-center sm:p-5 dark:border-[#16291e]">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[#8aa094]" aria-hidden="true" />
                  <input
                    type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by name or number"
                    aria-label="Search agents and merchants" className={`${ui.input} h-10 pl-10`}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div role="radiogroup" aria-label="Show" className="flex min-w-0 flex-1 rounded-xl bg-[#eef3f0] p-1 dark:bg-[#08150f]">
                    {(["all", "active", "inactive", "archived"] as const).map((value) => {
                      const count = value === "all" ? stats.kinds : stats[value];
                      return (
                        <button
                          key={value} type="button" role="radio" aria-checked={filter === value} onClick={() => setFilter(value)}
                          className={`flex-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium capitalize transition sm:flex-none ${
                            filter === value ? "bg-white text-[#0c1a13] shadow-sm dark:bg-[#16291e] dark:text-white" : "text-[#5d7367] hover:text-[#0c1a13] dark:text-[#8ba295]"
                          }`}
                        >
                          {value} <span className="tabular-nums opacity-60">{count}</span>
                        </button>
                      );
                    })}
                  </div>
                  <label className="relative">
                    <span className="sr-only">Sort by</span>
                    <ArrowDownWideNarrow className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#5d7367]" aria-hidden="true" />
                    <select
                      value={sort} onChange={(event) => setSort(event.target.value as Sort)}
                      className="h-10 appearance-none rounded-xl border border-[#d8e3dc] bg-white pl-9 pr-3 text-xs font-medium outline-none focus:border-emerald-600 dark:border-[#1a3526] dark:bg-[#08150f]"
                    >
                      <option value="referrals">Most referrals</option>
                      <option value="scans">Most scans</option>
                      <option value="newest">Newest first</option>
                      <option value="name">Name A–Z</option>
                    </select>
                  </label>
                </div>
              </div>

              {shown.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <p className="font-medium">No {partners}s match{query ? ` “${query}”` : ""}</p>
                  <button type="button" onClick={() => { setQuery(""); setFilter("all"); setKindFilter("all"); }} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-400">
                    <X className="size-3.5" aria-hidden="true" /> Clear search and filters
                  </button>
                </div>
              ) : (
                <>
                  {/* Desktop: table */}
                  <table className="hidden w-full text-left text-sm md:table">
                    <thead className={`text-xs ${ui.muted}`}>
                      <tr className="border-b border-[#eef3f0] dark:border-[#16291e]">
                        <th className="py-3 pl-5 pr-3 font-medium">Name</th>
                        <th className="px-3 py-3 font-medium" title="An agent's referral code. A merchant's sign-in number, private">Mobile</th>
                        <th className="px-3 py-3 text-right font-medium">Scans</th>
                        <th className="px-3 py-3 text-right font-medium">Referred</th>
                        <th className="px-3 py-3 text-right font-medium">Onboarded</th>
                        <th className="px-3 py-3 text-right font-medium" title="Referred via QR code, per unique scan">Conversion</th>
                        <th className="px-3 py-3 font-medium">Status</th>
                        <th className="py-3 pl-3 pr-5"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eef3f0] dark:divide-[#16291e]">
                      {shown.map((agent) => (
                        <tr key={agent.id} onClick={() => openRow(agent)} className="group cursor-pointer transition hover:bg-[#f4f9f6] dark:hover:bg-[#0f2017]">
                          {/* Capped, or a long merchant name widens the table past its card ("…", full name on hover). */}
                          <td className="py-3 pl-5 pr-3"><div className="max-w-xs"><AgentName agent={agent} onOpen={openPartner} /></div></td>
                          <td className="whitespace-nowrap px-3 py-3 tabular-nums">
                            {formatMobile(agent.mobile)}
                            {agent.kind === "MERCHANT" && <ContactLine agent={agent} />}
                          </td>
                          <td className={`px-3 py-3 text-right tabular-nums ${ui.muted}`}>{agent.scans.toLocaleString("en-IN")}</td>
                          <td className="px-3 py-3 text-right text-base font-semibold tabular-nums">{agent.referrals.toLocaleString("en-IN")}</td>
                          <td className="px-3 py-3 text-right tabular-nums">{agent.onboarded.toLocaleString("en-IN")}</td>
                          <td className={`px-3 py-3 text-right tabular-nums ${ui.muted}`}>{conversion(agent)}</td>
                          <td className="px-3 py-3"><Status status={agent.status} /></td>
                          <td className="cursor-default py-3 pl-3 pr-5" onClick={(event) => event.stopPropagation()}>
                            <Actions agent={agent} busy={busyId === agent.id} onQr={showQr} onCopy={copyLink} onOpen={openPartner} onContact={setContactFor} onDeactivate={setDeactivating} onReactivate={(a) => void setActive(a, true)} onDelete={setDeleting} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {/* Phones: cards */}
                  <ul className="divide-y divide-[#eef3f0] md:hidden dark:divide-[#16291e]">
                    {shown.map((agent) => (
                      <li key={agent.id} onClick={() => openRow(agent)} className="group cursor-pointer p-4">
                        <div className="flex items-start justify-between gap-3">
                          <AgentName agent={agent} onOpen={openPartner} />
                          <Status status={agent.status} />
                        </div>
                        <dl className="mt-3 grid grid-cols-4 gap-2 rounded-xl bg-[#f6f8f7] p-3 text-center dark:bg-[#08150f]">
                          <div><dt className={`text-[11px] ${ui.muted}`}>Scans</dt><dd className="font-semibold tabular-nums">{agent.scans}</dd></div>
                          <div><dt className={`text-[11px] ${ui.muted}`}>Referred</dt><dd className="font-semibold tabular-nums">{agent.referrals}</dd></div>
                          <div><dt className={`text-[11px] ${ui.muted}`}>Onboarded</dt><dd className="font-semibold tabular-nums">{agent.onboarded}</dd></div>
                          <div><dt className={`text-[11px] ${ui.muted}`}>Mobile</dt><dd className="truncate text-xs font-medium tabular-nums leading-6">{agent.mobile}</dd></div>
                        </dl>
                        {agent.kind === "MERCHANT" && <ContactLine agent={agent} />}
                        <div className="mt-3" onClick={(event) => event.stopPropagation()}><Actions agent={agent} busy={busyId === agent.id} onQr={showQr} onCopy={copyLink} onOpen={openPartner} onContact={setContactFor} onDeactivate={setDeactivating} onReactivate={(a) => void setActive(a, true)} onDelete={setDeleting} wide /></div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </section>

        <p className={`flex items-start gap-2 text-xs ${ui.muted}`}>
          <ShieldCheck className="mt-px size-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
          Sign-ins and every change on this page are recorded. Deactivated and archived agents and merchants keep their past scans and referrals.
        </p>
        </>)}
      </main>

      {adding && (
        <AddAgentsDialog tab={adding} fail={fail} onClose={() => setAdding(null)} onAdded={(id) => void afterAdd(id)} onImported={() => void load()} />
      )}
      {qr && <QrDialog qr={qr} onClose={() => setQr(null)} />}
      {contactFor && (
        <ContactDialog name={contactFor.name} current={contactFor.publicPhone} onClose={() => setContactFor(null)} save={(publicPhone) => saveContact(contactFor, publicPhone)} />
      )}
      {changingPassword && <ChangePasswordDialog fail={fail} onClose={() => setChangingPassword(false)} />}
      {deleting && (
        <DeleteDialog
          agent={deleting} onClose={() => setDeleting(null)} onConfirm={() => remove(deleting)}
          onDeactivate={() => { setDeactivating(deleting); setDeleting(null); }}
        />
      )}
      {deactivating && <DeactivateDialog agent={deactivating} onClose={() => setDeactivating(null)} onConfirm={() => setActive(deactivating, false)} />}
    </div>
  );
}

function Stat({ icon: Icon, label, value, hint, small }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string; hint: string; small?: boolean }) {
  return (
    <div className={`${CARD} min-w-0 p-4 sm:p-5`}>
      <dt className={`flex items-center justify-between gap-2 text-xs ${ui.muted}`}>
        {label}
        <span className="grid size-7 place-items-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"><Icon className="size-3.5" /></span>
      </dt>
      <dd className={`mt-2 truncate font-semibold tracking-tight tabular-nums ${small ? "text-base sm:text-lg" : "text-2xl"}`} title={value}>{value}</dd>
      <p className="mt-0.5 truncate text-xs text-[#8aa094] dark:text-[#688274]">{hint}</p>
    </div>
  );
}

// Referred via a QR code, per unique scan.
const conversion = (agent: Agent) => (agent.uniqueScans ? `${Math.round((agent.viaQr / agent.uniqueScans) * 100)}%` : "—");

/** The name is a real link (keyboard, open in a new tab); the rest of the row is a bigger target for the same page. */
function AgentName({ agent, onOpen }: { agent: Agent; onOpen: (agent: Agent) => void }) {
  const follow = (event: React.MouseEvent) => {
    event.stopPropagation();
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    onOpen(agent);
  };
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className={`grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold ${agent.active ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-[#eef3f0] text-[#8aa094] dark:bg-[#16291e]"}`} aria-hidden="true">
        {initials(agent.name)}
      </span>
      <div className="min-w-0">
        <a
          href={`?partner=${agent.id}`} onClick={follow} title={agent.name}
          className={`block truncate font-medium underline-offset-2 group-hover:text-emerald-700 group-hover:underline ${agent.active ? "" : "text-[#5d7367] dark:text-[#8ba295]"}`}
        >
          {agent.name}
        </a>
        <p className="text-xs text-[#8aa094] dark:text-[#688274]">
          <span className={agent.kind === "MERCHANT" ? "font-medium text-sky-700 dark:text-sky-400" : ""}>{KIND_LABEL[agent.kind]}</span>
          {agent.archivedAt ? ` · Archived ${added(agent.archivedAt)}` : ` · Added ${added(agent.createdAt)}`}
        </p>
      </div>
    </div>
  );
}

/** A merchant's pamphlet contact number, under their (private) sign-in number. */
function ContactLine({ agent }: { agent: Agent }) {
  return (
    <span className="mt-0.5 block text-xs font-normal text-[#8aa094] dark:text-[#688274]">
      {agent.publicPhone ? `Pamphlets: ${formatMobile(agent.publicPhone)}` : "No pamphlet number"}
    </span>
  );
}

// onOpen: left out on the partner's own page.
function Actions({ agent, busy, onQr, onCopy, onOpen, onContact, onDeactivate, onReactivate, onDelete, wide }: {
  agent: Agent; busy: boolean; wide?: boolean; onQr: (agent: Agent) => void; onCopy: (agent: Agent) => void; onOpen?: (agent: Agent) => void;
  onContact: (agent: Agent) => void; onDeactivate: (agent: Agent) => void; onReactivate: (agent: Agent) => void; onDelete: (agent: Agent) => void;
}) {
  const item = "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-[#f2f6f4] dark:data-[highlighted]:bg-[#16291e]";
  // Archived: history only. Its QR codes no longer work; adding the number again brings it back.
  if (agent.status === "ARCHIVED") {
    return onOpen ? (
      <div className={`flex items-center gap-1.5 ${wide ? "" : "justify-end"}`}>
        <button type="button" onClick={() => onOpen(agent)} className={`${ui.secondary} h-9 px-3 text-xs ${wide ? "flex-1" : ""}`}>
          <BarChart3 className="size-3.5" aria-hidden="true" /> View details
        </button>
      </div>
    ) : null;
  }
  return (
    <div className={`flex items-center gap-1.5 ${wide ? "" : "justify-end"}`}>
      <button type="button" disabled={busy} onClick={() => onQr(agent)} className={`${ui.secondary} h-9 px-3 text-xs ${wide ? "flex-1" : ""}`}>
        {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <QrCode className="size-3.5" aria-hidden="true" />} QR code
      </button>
      {!agent.active && (
        <button type="button" onClick={() => onReactivate(agent)} className={`${ui.secondary} h-9 px-3 text-xs ${wide ? "flex-1" : ""}`}>Reactivate</button>
      )}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger aria-label={`More actions for ${agent.name}`} className="grid size-9 shrink-0 place-items-center rounded-xl text-[#5d7367] transition hover:bg-[#eef3f0] hover:text-[#0c1a13] data-[state=open]:bg-[#eef3f0] dark:hover:bg-[#16291e] dark:hover:text-white dark:data-[state=open]:bg-[#16291e]">
          <MoreHorizontal className="size-4" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-48 rounded-xl border border-[#e1e9e4] bg-white p-1 text-[#0c1a13] shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 dark:border-[#1a3526] dark:bg-[#0c1a12] dark:text-white">
            {onOpen && <DropdownMenu.Item className={item} onSelect={() => onOpen(agent)}><BarChart3 className="size-4 text-[#5d7367]" /> View details</DropdownMenu.Item>}
            <DropdownMenu.Item className={item} onSelect={() => onQr(agent)}><QrCode className="size-4 text-[#5d7367]" /> Show QR code</DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={() => onCopy(agent)}><Link2 className="size-4 text-[#5d7367]" /> Copy referral link</DropdownMenu.Item>
            {agent.kind === "MERCHANT" && (
              <DropdownMenu.Item className={item} onSelect={() => onContact(agent)}><Phone className="size-4 text-[#5d7367]" /> Pamphlet contact number</DropdownMenu.Item>
            )}
            <DropdownMenu.Separator className="my-1 h-px bg-[#eef3f0] dark:bg-[#16291e]" />
            {agent.active ? (
              <DropdownMenu.Item className={item} onSelect={() => onDeactivate(agent)}><UserX className="size-4 text-[#5d7367]" /> Deactivate</DropdownMenu.Item>
            ) : (
              <DropdownMenu.Item className={item} onSelect={() => onReactivate(agent)}><UserCheck className="size-4 text-[#5d7367]" /> Reactivate</DropdownMenu.Item>
            )}
            <DropdownMenu.Item className={`${item} text-red-700 data-[highlighted]:bg-red-50 dark:text-red-400 dark:data-[highlighted]:bg-red-950/40`} onSelect={() => onDelete(agent)}>
              <Trash2 className="size-4" /> Delete
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

function SignIn({ phase, onSignedIn }: { phase: "loading" | "login" | "off"; onSignedIn: () => Promise<unknown> }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (form: HTMLFormElement) => {
    setBusy(true);
    setError("");
    try {
      await api.post("/admin/login", { password: new FormData(form).get("password") });
      await onSignedIn();
      // Still here (a page that opened has replaced this form): the browser dropped the cookie, or the list didn't load.
      setError("Your password is right, but the page didn't open. Check that your browser allows cookies, then try again.");
      setBusy(false);
    } catch (requestError) {
      setError(apiErrorCode(requestError) === "ADMIN_PASSWORD_WRONG" ? "That password isn't right. Check it and try again." : apiMessage(requestError));
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#07130c] px-4 py-10">
      <div className="pointer-events-none absolute -top-40 left-1/2 size-[36rem] -translate-x-1/2 rounded-full bg-emerald-500/15 blur-3xl" aria-hidden="true" />
      <div className="relative w-full max-w-sm">
        {/* eslint-disable-next-line @next/next/no-img-element -- static SVG */}
        <img src="/relive-logo-light.svg" alt="Relive" width={98} height={28} className="mx-auto h-8 w-auto" />
        <div className="mt-8 rounded-2xl bg-white p-6 text-[#0c1a13] shadow-2xl sm:p-7 dark:bg-[#0c1a12] dark:text-white">
          {phase === "loading" ? (
            <div className="flex h-48 items-center justify-center" aria-busy="true" aria-label="Loading">
              <Loader2 className="size-6 animate-spin text-emerald-600" />
            </div>
          ) : phase === "off" ? (
            <div className="py-2 text-center">
              <h1 className="text-lg font-semibold">No admin password yet</h1>
              <p className={`mt-1.5 text-sm ${ui.muted}`}>
                Ask a developer to set one with <code className="rounded bg-[#eef3f0] px-1 py-0.5 text-xs dark:bg-[#16291e]">npm run admin-password -w backend</code>
              </p>
            </div>
          ) : (
            <form onSubmit={(event) => { event.preventDefault(); void submit(event.currentTarget); }}>
              <span className="grid size-11 place-items-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400">
                <ShieldCheck className="size-5" aria-hidden="true" />
              </span>
              <h1 className="mt-4 text-xl font-semibold tracking-tight">Agents admin</h1>
              <p className={`mt-1 text-sm ${ui.muted}`}>Add company agents, share their QR codes and see who they bring to Relive.</p>
              <label htmlFor="password" className="mt-6 block text-sm font-medium">Admin password</label>
              <div className="relative mt-1.5">
                <input
                  id="password" name="password" type={show ? "text" : "password"} autoComplete="current-password" required autoFocus
                  aria-invalid={error ? true : undefined} aria-describedby={error ? "password-error" : undefined}
                  onChange={() => error && setError("")} className={`${ui.input} pr-11`}
                />
                <button type="button" onClick={() => setShow((value) => !value)} aria-label={show ? "Hide password" : "Show password"} className="absolute right-1.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-[#5d7367] hover:bg-[#f2f6f4] dark:hover:bg-[#12241a]">
                  {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              {error && <p id="password-error" role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{error}</p>}
              <button type="submit" disabled={busy} className={`${ui.primary} mt-5 h-11 w-full`}>
                {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} {busy ? "Signing in…" : "Sign in"}
              </button>
            </form>
          )}
        </div>
        {/* admin.relive.co.in is also the merchants' address: a shop owner who lands here goes on to their own sign-in. */}
        <a
          href="/merchant/login"
          className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/15 text-sm font-semibold text-white transition hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-400/30"
        >
          <Store className="size-4" aria-hidden="true" /> Shop owner? Merchant sign-in <ArrowRight className="size-4" aria-hidden="true" />
        </a>
        <p className="mt-6 text-center text-xs text-white/40">For Relive staff only. Sign-ins are recorded.</p>
      </div>
    </div>
  );
}
