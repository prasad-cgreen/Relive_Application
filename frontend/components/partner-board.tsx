"use client";

// The dashboard of whoever manages partners: the Super Admin (app/admin/agents, every partner) and super distributors and
// distributors (app/network, the partners under them). Who manages whom, everyone's numbers and commission, then the list:
// add partners one by one or from a sheet, share QR codes, switch them off, and (Super Admin only) move or delete.
// Kept plain on purpose (28 Dec 2026): it is for people who see it for the first time, so every number says what it counts.
// The server decides who is in the list and what is allowed; `viewer` only decides which buttons show.
// Clicking a partner opens their own page (partner-detail.tsx) at ?partner=<id>: a query, not a path, because the admin
// address serves the Super Admin's page at "/" (proxy.ts). &customer=<id> on top of that opens one of their customers
// (customer-detail.tsx), for the Super Admin only. A distributor's page is the same overview, of their network.
// With onboarding switched on (components/onboarding), Add partner asks only for the level and the number, those who aren't
// approved yet show above the list, and the Super Admin opens one at ?onboarding=<id>.
// Deleting a partner with history archives it (shown in All and under Archived) so the numbers stay.

import { isManager, MANAGED_KINDS, PARENT_KIND, PARTNER_KINDS, refersCustomers, type PartnerKind } from "@relive/shared";
import {
  ArrowDownWideNarrow, ArrowRightLeft, BadgeCheck, BarChart3, ChevronRight, CornerDownRight, FileCheck2, IndianRupee, Link2, Loader2, MoreHorizontal, Phone, Plus, QrCode, ScanLine, Search, ShieldCheck, Trash2,
  Upload, UserCheck, Users, UserX, X,
} from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "../lib/api";
import {
  AddAgentsDialog, ContactDialog, DeactivateDialog, DeleteDialog, formatMobile, KIND_LABEL, kindNoun, LEVEL_DOES, MoveDialog, plural, QrDialog, rupees, ui, type Agent, type AgentQr,
  type Fail, type Kind, type Viewer,
} from "./agent-admin-dialogs";
import {
  ActivityCard, addCommissions, CARD, Choice, CommissionCard, Content, day, Hero, initials, Kpis, LEVEL_LOOK, num, onDark, PaidBar, REGISTERED, Row, Section, share,
  type CommissionFigures, type Day,
} from "./dashboard-ui";
import { CustomerDetail } from "./customer-detail";
import { DownloadReport } from "./download-report";
import { NewPartners, useNewPartners, type Start } from "./onboarding/manager";
import { Note } from "./onboarding/parts";
import { Review } from "./onboarding/review";
import { PartnerDetail, Status, THEIR_COMMISSION } from "./partner-detail";
import type { PerformanceQr } from "./partner-performance";

type Filter = "all" | "active" | "inactive" | "archived";
type KindFilter = "all" | PartnerKind;
type Sort = "team" | "referrals" | "scans" | "commission" | "pending" | "newest" | "name";

/** A partner with their whole network's numbers added to their own, and how many (not archived) work under them. Commission stays their own. */
type Partner = Agent & { team: number; distributors: number; csps: number };

const NUMBERS = ["scans", "uniqueScans", "referrals", "viaQr", "onboarded"] as const;
type Numbers = Record<(typeof NUMBERS)[number], number>;
const addUp = (agents: Numbers[]) => Object.fromEntries(NUMBERS.map((key) => [key, agents.reduce((sum, agent) => sum + agent[key], 0)])) as Numbers;

function withNetworks(agents: Agent[]): Partner[] {
  const under = new Map<string, Agent[]>();
  for (const agent of agents) if (agent.parentId) under.set(agent.parentId, [...(under.get(agent.parentId) ?? []), agent]);
  const total = (agent: Agent): Partner => {
    const team = (under.get(agent.id) ?? []).map(total);
    const current = team.filter((member) => member.status !== "ARCHIVED"); // archived ones count in the numbers only
    const of = (kind: Kind) => current.filter((member) => member.kind === kind).length;
    return {
      ...agent, ...addUp([agent, ...team]), team: current.length, distributors: of("DISTRIBUTOR"), csps: of("MERCHANT") + current.reduce((sum, member) => sum + member.csps, 0),
    };
  };
  return agents.map(total);
}

const fromUrl = (name: "partner" | "customer" | "onboarding") => new URLSearchParams(window.location.search).get(name) ?? "";

/** `base`: the API path these partners live at. `load`: fetches the list again and returns it. `switcher`: the Super Admin's way to the customers. */
export function PartnerBoard({ viewer, base, agents, load, fail, title, intro, switcher }: {
  viewer: Viewer; base: string; agents: Agent[]; load: () => Promise<Agent[]>; fail: Fail; title: string; intro: string; switcher?: React.ReactNode;
}) {
  const kinds: readonly PartnerKind[] = viewer === "ADMIN" ? PARTNER_KINDS : MANAGED_KINDS[viewer];
  const [overview, setOverview] = useState<{ days: Day[]; commission: CommissionFigures | null } | null>(null);
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [adding, setAdding] = useState<{ tab: "one" | "csv"; start: { kind: PartnerKind; parentId?: string } } | null>(null);
  const [qr, setQr] = useState<AgentQr | null>(null);
  const [openId, setOpenId] = useState(""); // the partner whose page is open; "" = the list
  const [customerId, setCustomerId] = useState(""); // Super Admin: the open partner's customer whose page is open
  const [reviewId, setReviewId] = useState(""); // Super Admin: the onboarding form that is open, of a new partner or of the open one
  const newPartners = useNewPartners(base, fail);
  const [starting, setStarting] = useState<Start | null>(null); // adding someone with onboarding
  const listScroll = useRef(0);
  const partnerScroll = useRef(0);
  const listTop = useRef<HTMLElement>(null);
  const [deactivating, setDeactivating] = useState<Partner | null>(null);
  const [deleting, setDeleting] = useState<Partner | null>(null);
  const [moving, setMoving] = useState<Partner | null>(null);
  const [contactFor, setContactFor] = useState<Partner | null>(null);
  const [busyId, setBusyId] = useState("");

  // Open the partner named in the URL (refresh, shared link) and follow Back/Forward.
  useEffect(() => {
    const sync = () => { setOpenId(fromUrl("partner")); setCustomerId(viewer === "ADMIN" ? fromUrl("customer") : ""); setReviewId(viewer === "ADMIN" ? fromUrl("onboarding") : ""); };
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [viewer]);
  // A partner's page opens at the top; going back returns to the same place in the list. The same for a customer's page.
  useLayoutEffect(() => { window.scrollTo({ top: openId || reviewId ? 0 : listScroll.current, behavior: "instant" }); }, [openId, reviewId]);
  useLayoutEffect(() => { if (openId) window.scrollTo({ top: customerId ? 0 : partnerScroll.current, behavior: "instant" }); }, [openId, customerId]);
  // Again whenever the list was loaded again.
  useEffect(() => {
    api.get<{ days: Day[]; commission: CommissionFigures | null }>(`${base}/overview`).then(({ data }) => setOverview(data)).catch((error) => toast.error(fail(error)));
  }, [base, agents, fail]);

  const openPartner = (agent: Agent) => {
    if (agent.id === openId) return;
    if (!openId) listScroll.current = window.scrollY;
    partnerScroll.current = 0;
    window.history.pushState(null, "", `?partner=${agent.id}`);
    setOpenId(agent.id);
  };
  const openCustomer = (id: string) => {
    partnerScroll.current = window.scrollY;
    window.history.pushState(null, "", `?partner=${openId}&customer=${id}`);
    setCustomerId(id);
  };
  const closeCustomer = () => {
    window.history.pushState(null, "", `?partner=${openId}`);
    setCustomerId("");
  };
  const closePartner = () => {
    window.history.pushState(null, "", window.location.pathname);
    setOpenId("");
    setCustomerId("");
  };

  const openReview = (id: string) => {
    if (!openId) listScroll.current = window.scrollY;
    window.history.pushState(null, "", openId ? `?partner=${openId}&onboarding=${id}` : `?onboarding=${id}`);
    setReviewId(id);
  };
  const closeReview = () => {
    window.history.pushState(null, "", openId ? `?partner=${openId}` : window.location.pathname);
    setReviewId("");
  };

  const fetchQr = async (agent: Agent) => (await api.get<{ link: string; image: string; contact: string | null }>(`${base}/${agent.id}/qr`)).data;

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
      await api.post(`${base}/${agent.id}/active`, { active });
      await load(); // before the dialog closes, so the row never shows the old status
      setDeactivating(null);
      toast.success(active ? `${agent.name} is switched on again` : `${agent.name} is switched off`);
    } catch (error) { toast.error(fail(error)); }
  };

  const remove = async (agent: Agent) => {
    try {
      await api.delete(`${base}/${agent.id}`);
      const archived = (await load()).some((item) => item.id === agent.id); // a partner with history is kept, archived
      setDeleting(null);
      if (!archived && openId === agent.id) closePartner();
      toast.success(archived ? `${agent.name} deleted. Their past numbers stay under Deleted.` : `${agent.name} deleted`);
    } catch (error) { toast.error(fail(error)); }
  };

  const move = async (agent: Agent, parentId: string | null) => {
    try {
      await api.put(`${base}/${agent.id}/parent`, { parentId });
      const under = (await load()).find((item) => item.id === parentId);
      setMoving(null);
      toast.success(under ? `${agent.name} now works under ${under.name}` : `${agent.name} is now directly under Relive`);
      return null;
    } catch (error) { return fail(error); }
  };

  // One of a CSP's pamphlets, from their page.
  const showPamphletQr = async (agent: Agent, pamphlet: PerformanceQr) => {
    setBusyId(pamphlet.id);
    try {
      const { data } = await api.get<{ link: string; image: string; contact: string | null }>(`${base}/${agent.id}/qr`, { params: { qr: pamphlet.id } });
      setQr({ agent, ...data, label: pamphlet.label });
    } catch (error) { toast.error(fail(error)); }
    finally { setBusyId(""); }
  };

  const saveContact = async (agent: Agent, publicPhone: string | null) => {
    try {
      await api.put(`${base}/${agent.id}/contact`, { publicPhone });
      await load();
      return null;
    } catch (error) { return fail(error); }
  };

  const afterAdd = async (agentId: string) => {
    setAdding(null);
    const agent = (await load()).find((item) => item.id === agentId);
    if (agent && refersCustomers(agent.kind)) await showQr(agent);
  };

  const partners = useMemo(() => withNetworks(agents), [agents]);
  const open = partners.find((agent) => agent.id === openId);
  const above = (agent: Agent) => partners.find((item) => item.id === agent.parentId);
  /** Everyone under a manager, both levels down. */
  const networkOf = (manager: Partner) => partners.filter((agent) => agent.parentId === manager.id || above(agent)?.parentId === manager.id);
  const noun = kindFilter !== "all" ? kindNoun(kindFilter) : kinds.length === 1 ? kindNoun(kinds[0]!) : "partner";
  const shown = kindFilter === "all" ? partners : partners.filter((agent) => agent.kind === kindFilter);
  // With onboarding on, only the Super Admin can still add partners at once, with a sheet.
  const uploads = newPartners.on === false || (newPartners.on && viewer === "ADMIN");
  const addTo = (start: { kind: PartnerKind; parentId?: string }) => (newPartners.on ? setStarting(start) : setAdding({ tab: "one", start }));
  const add = (tab: "one" | "csv") => (tab === "one" && newPartners.on ? setStarting(kindFilter === "all" ? {} : { kind: kindFilter }) : setAdding({ tab, start: { kind: kindFilter !== "all" ? kindFilter : viewer === "ADMIN" ? "MERCHANT" : kinds[0]! } }));

  const actions = (agent: Partner, options: { wide?: boolean; own?: boolean } = {}) => (
    <Actions
      agent={agent} viewer={viewer} busy={busyId === agent.id} wide={options.wide} onQr={showQr} onCopy={copyLink} onOpen={options.own ? undefined : openPartner}
      onContact={setContactFor} onMove={setMoving} onDeactivate={setDeactivating} onReactivate={(a) => void setActive(a, true)} onDelete={setDeleting}
    />
  );
  const list = (rows: Partner[], rowNoun: string, empty: React.ReactNode, more: { teams?: boolean; onClear?: () => void } = {}) => (
    <PartnerList rows={rows} noun={rowNoun} empty={empty} above={above} hideAbove={openId} actions={actions} onOpen={openPartner} {...more} />
  );
  const showLevel = (kind: PartnerKind) => {
    setKindFilter(kind);
    listTop.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // A distributor's own page: their network, then the partners right under them.
  const teamOf = (manager: Partner, days: Day[], commission: CommissionFigures | null) => {
    if (!isManager(manager.kind)) return null;
    const kind = MANAGED_KINDS[manager.kind][0];
    const team = partners.filter((agent) => agent.parentId === manager.id);
    const start = { kind, parentId: manager.id };
    return (
      <>
        <Overview people={networkOf(manager)} days={days} onOpen={openPartner} own={<CommissionCard {...THEIR_COMMISSION} commission={commission} />} networkTitle="Their network's commission" />
        <section className={CARD} aria-label={`${KIND_LABEL[kind]}s under ${manager.name}`}>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-6 sm:pt-5">
            <h2 className="font-semibold tracking-tight">{KIND_LABEL[kind]}s under {manager.name} <Count value={team.length} /></h2>
            {manager.status !== "ARCHIVED" && (
              <div className="flex gap-2">
                {uploads && <button type="button" onClick={() => setAdding({ tab: "csv", start })} className={ui.secondary}><Upload className="size-4" aria-hidden="true" /> Upload sheet</button>}
                <button type="button" disabled={newPartners.on === null} onClick={() => addTo(start)} className={ui.primary}><Plus className="size-4" aria-hidden="true" /> Add {kindNoun(kind)}</button>
              </div>
            )}
          </div>
          {list(team, kindNoun(kind), <p className={`px-6 py-12 text-center text-sm ${ui.muted}`}>No {kindNoun(kind)}s under them yet.</p>)}
        </section>
      </>
    );
  };

  // The new partners above the list. On a distributor's page only the windows to add someone.
  const onboarding = newPartners.on && (
    <NewPartners
      list={!openId} viewer={viewer} base={base} me={title} kinds={kinds} agents={agents} rows={newPartners.rows} load={newPartners.load} fail={fail}
      starting={starting} onStarted={() => setStarting(null)} onReview={openReview}
    />
  );

  return (
    <>
      {reviewId ? (
        <Review key={reviewId} base={base} id={reviewId} agents={agents} backTo={open ? open.name : "All partners"} onBack={closeReview} onChanged={() => Promise.all([load(), newPartners.load()])} fail={fail} />
      ) : open ? (
        <>
          {customerId && <CustomerDetail key={customerId} id={customerId} backTo={open.name} onBack={closeCustomer} fail={fail} />}
          {/* Only hidden behind a customer's page, so going back is instant and in the same place. */}
          <div hidden={Boolean(customerId)}>
            <PartnerDetail
              key={open.id} base={base} agent={open} above={above(open)} busyQr={busyId} onBack={closePartner} onOpen={openPartner} fail={fail}
              onContact={() => setContactFor(open)} onMove={viewer === "ADMIN" && PARENT_KIND[open.kind] ? () => setMoving(open) : undefined}
              onQr={(pamphlet) => void showPamphletQr(open, pamphlet)} actions={actions(open, { own: true })}
              onForm={open.onboardingId ? () => openReview(open.onboardingId!) : undefined}
              onCustomer={viewer === "ADMIN" ? openCustomer : undefined} team={(data) => teamOf(open, data.activity.days, data.commission)}
            />
            {onboarding}
          </div>
        </>
      ) : (
        <>
          <Hero
            back={switcher} title={title} below={<p className="mt-1.5 max-w-2xl text-sm text-white/65">{intro}</p>}
            actions={(
              <>
                <DownloadReport path={`${base}/report`} everyone={viewer === "ADMIN"} onboarding={viewer === "ADMIN" ? `${base}/onboardings/report` : undefined} fail={fail} />
                {uploads && <button type="button" onClick={() => add("csv")} className={onDark.secondary}><Upload className="size-4" aria-hidden="true" /> Upload sheet</button>}
                <button type="button" disabled={newPartners.on === null} onClick={() => add("one")} className={onDark.primary}><Plus className="size-4" aria-hidden="true" /> Add {kinds.length > 1 ? "partner" : kindNoun(kinds[0]!)}</button>
              </>
            )}
          >
            {kinds.length > 1 && <Levels kinds={kinds} agents={agents} onPick={showLevel} />}
          </Hero>
          <Content>
            {newPartners.on && !newPartners.rows.length && !agents.length && viewer !== "ADMIN" && <Note tone="good"><strong>You&apos;re approved.</strong> Add your first {kindNoun(kinds[0]!)} with the button above. The customers they bring in are counted here.</Note>}
            {onboarding}
            <Overview
              people={partners} days={overview?.days} onOpen={openPartner}
              own={viewer === "ADMIN" ? undefined : (
                <CommissionCard
                  title="Your commission" hint={(uploaded) => `Updated by Relive on ${uploaded}`} commission={overview?.commission}
                  empty="Relive adds your enquiries, settlements and payments here."
                />
              )}
              networkTitle={viewer === "ADMIN" ? "Commission" : "Your network's commission"}
              onUpload={viewer === "ADMIN" ? () => add("csv") : undefined}
            />

            <section ref={listTop} className={`${CARD} scroll-mt-20`} aria-label="Partner list">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-6 sm:pt-5">
                <h2 className="font-semibold tracking-tight">{kinds.length > 1 ? "All partners" : <>Your {kindNoun(kinds[0]!)}s <Count value={agents.length} /></>}</h2>
                {kinds.length > 1 && (
                  <Choice
                    label="Show which level" value={kindFilter} onChange={setKindFilter}
                    options={(["all", ...kinds] as const).map((value) => ({
                      value, label: value === "all" ? "Everyone" : `${KIND_LABEL[value]}s`, count: agents.filter((agent) => value === "all" || agent.kind === value).length,
                    }))}
                  />
                )}
              </div>
              {list(shown, noun, (
                <div className="flex flex-col items-center px-6 py-16 text-center">
                  <span className="grid size-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-700"><Users className="size-7" aria-hidden="true" /></span>
                  <h3 className="mt-4 text-lg font-semibold">No {noun}s yet</h3>
                  <p className={`mt-1 max-w-sm text-sm ${ui.muted}`}>Add your first {noun}{uploads ? ", or upload a sheet to add many at once" : newPartners.on ? ". They show here once Relive has approved them" : ""}.</p>
                </div>
              ), { teams: kinds.length > 1 && kindFilter === "all", onClear: kindFilter === "all" ? undefined : () => setKindFilter("all") })}
            </section>

            <p className={`flex items-start gap-2 text-xs ${ui.muted}`}>
              <ShieldCheck className="mt-px size-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
              Every change on this page is recorded. Partners you switch off or delete keep their past numbers.
            </p>
          </Content>
        </>
      )}

      {adding && (
        <AddAgentsDialog
          tab={adding.tab} start={adding.start} base={base} viewer={viewer} kinds={kinds} agents={agents} fail={fail}
          onClose={() => setAdding(null)} onAdded={(id) => void afterAdd(id)} onImported={() => void load()}
        />
      )}
      {qr && <QrDialog qr={qr} onClose={() => setQr(null)} />}
      {contactFor && (
        <ContactDialog name={contactFor.name} current={contactFor.publicPhone} onClose={() => setContactFor(null)} save={(publicPhone) => saveContact(contactFor, publicPhone)} />
      )}
      {moving && <MoveDialog agent={moving} agents={agents} onClose={() => setMoving(null)} save={(parentId) => move(moving, parentId)} />}
      {deleting && (
        <DeleteDialog
          agent={deleting} team={deleting.team} onClose={() => setDeleting(null)} onConfirm={() => remove(deleting)}
          onDeactivate={() => { setDeactivating(deleting); setDeleting(null); }}
        />
      )}
      {deactivating && <DeactivateDialog agent={deactivating} onClose={() => setDeactivating(null)} onConfirm={() => setActive(deactivating, false)} />}
    </>
  );
}

// ─── The overview ────────────────────────────────────────────────────────────

const Count = ({ value }: { value: number }) => <span className={`ml-1 font-normal tabular-nums ${ui.muted}`}>{num(value)}</span>;

/** Who manages whom, and how many of each there are. A click shows them in the list. */
function Levels({ kinds, agents, onPick }: { kinds: readonly PartnerKind[]; agents: Agent[]; onPick: (kind: PartnerKind) => void }) {
  const count = (kind: Kind) => agents.filter((agent) => agent.kind === kind && agent.status !== "ARCHIVED").length;
  const tile = (kind: PartnerKind) => (
    <button
      type="button" onClick={() => onPick(kind)}
      className="flex h-full w-full items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-left transition hover:bg-white/[0.12] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/20"
    >
      <span className="text-3xl font-semibold tabular-nums">{num(count(kind))}</span>
      <span className="min-w-0"><span className="block text-sm font-semibold">{KIND_LABEL[kind]}{count(kind) === 1 ? "" : "s"}</span><span className="block text-xs text-white/65">{LEVEL_DOES[kind]}</span></span>
    </button>
  );
  const chain = kinds.filter((kind) => kind !== "AGENT");
  // Agents work directly under Relive, so they stand beside the chain and not in it.
  return (
    <div className="mt-7 flex flex-col gap-4 lg:flex-row lg:gap-6">
      <ol aria-label="Who manages whom" className="flex flex-1 flex-col gap-1.5 sm:flex-row sm:gap-2">
        {chain.map((kind, index) => (
          <Fragment key={kind}>
            {index > 0 && <li className="grid shrink-0 place-items-center text-white/40" aria-hidden="true"><ChevronRight className="size-5 max-sm:rotate-90" /></li>}
            <li className="sm:flex-1">{tile(kind)}</li>
          </Fragment>
        ))}
      </ol>
      {kinds.includes("AGENT") && <div className="border-white/15 max-lg:border-t max-lg:pt-4 lg:w-64 lg:border-l lg:pl-6">{tile("AGENT")}</div>}
    </div>
  );
}

/** One number and, in a sentence, what it counts. */
function Figure({ icon: Icon, label, value, children }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string; children: React.ReactNode }) {
  return (
    <div className={`${CARD} min-w-0 p-4 sm:p-5`}>
      <dt className="flex items-center gap-2.5 text-sm font-semibold">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-700"><Icon className="size-4" /></span> {label}
      </dt>
      <dd className="mt-3 text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">{value}</dd>
      <dd className={`mt-1.5 text-[13px] leading-snug ${ui.muted}`}>{children}</dd>
    </div>
  );
}

/**
 * A network at a glance. `people`: everyone in it, with networks added up; only their own numbers are summed here, through
 * the partners who bring in customers. Archived partners count in the numbers. `own`: the commission card of the
 * distributor whose network it is; without one, the CSPs who bring in most take its place.
 */
function Overview({ people, days, own, networkTitle, onUpload, onOpen }: {
  people: Partner[]; days: Day[] | undefined; own?: React.ReactNode; networkTitle: string; onUpload?: () => void; onOpen: (agent: Agent) => void;
}) {
  const totals = addUp(people.filter((agent) => refersCustomers(agent.kind)));
  const commission = addCommissions(people.map((agent) => agent.commission));
  return (
    <>
      <Kpis label="Totals">
        <Figure icon={ScanLine} label="QR scans" value={num(totals.scans)}>Times a QR code was scanned so far, by {num(totals.uniqueScans)} different {totals.uniqueScans === 1 ? "person" : "people"}</Figure>
        <Figure icon={FileCheck2} label="Registered" value={num(totals.referrals)}>People who signed up and gave their PAN</Figure>
        <Figure icon={BadgeCheck} label="Onboarded" value={num(totals.onboarded)}>Registered people whose credit report is ready</Figure>
        <Figure icon={IndianRupee} label={networkTitle} value={commission ? rupees(commission.total ?? 0) : "—"}>
          {commission ? (
            <>
              <PaidBar commission={commission} className="mb-2 mt-0.5 h-1.5" />
              {rupees(commission.paid ?? 0)} paid, <span className="font-semibold text-[#0c1a13]">{rupees(commission.pending ?? 0)} still to pay</span>
            </>
          ) : onUpload ? <>No figures yet. <button type="button" onClick={onUpload} className="font-medium text-emerald-700 hover:underline">Upload your sheet</button></> : "No figures yet"}
        </Figure>
      </Kpis>
      <Row>
        <ActivityCard days={days} className="lg:col-span-2" />
        {own ?? <TopCsps csps={people.filter((agent) => agent.kind === "MERCHANT" && agent.status !== "ARCHIVED")} onOpen={onOpen} />}
      </Row>
    </>
  );
}

function TopCsps({ csps, onOpen }: { csps: Partner[]; onOpen: (agent: Agent) => void }) {
  const top = csps.filter((agent) => agent.referrals > 0).sort((a, b) => b.referrals - a.referrals || b.onboarded - a.onboarded).slice(0, 5);
  return (
    <Section title="Top CSPs" hint="Who brought in the most registered people">
      {top.length === 0 ? <p className={`grid flex-1 place-items-center py-10 text-center text-sm ${ui.muted}`}>No one has registered yet.</p> : (
        <ol className="mt-4 flex flex-1 flex-col gap-4">
          {top.map((agent, index) => (
            <li key={agent.id} className="flex items-center gap-3 text-sm">
              <span className={`w-4 shrink-0 text-right font-semibold tabular-nums ${ui.muted}`}>{index + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="flex items-baseline justify-between gap-3">
                  <PartnerLink agent={agent} onOpen={onOpen} className="min-w-0 truncate font-medium" />
                  <span className="shrink-0 font-semibold tabular-nums">{num(agent.referrals)}</span>
                </p>
                <span className="mt-1.5 block h-2 rounded-r-[4px] bg-[#f3f6f4]" aria-hidden="true">
                  <span className="block h-full rounded-r-[4px]" style={{ width: `${share(agent.referrals, top[0]!.referrals)}%`, background: REGISTERED }} />
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

// ─── The list ────────────────────────────────────────────────────────────────

const LEVEL_ORDER: readonly Kind[] = PARTNER_KINDS;
/** Everyone right under their manager, in the order given. depth: how many levels in. Someone whose manager isn't in the list starts a team. */
function inTeams(rows: Partner[]): { agent: Partner; depth: number }[] {
  const here = new Set(rows.map((agent) => agent.id));
  const team = (agent: Partner, depth: number): { agent: Partner; depth: number }[] => [
    { agent, depth }, ...rows.filter((one) => one.parentId === agent.id).flatMap((one) => team(one, depth + 1)),
  ];
  return rows.filter((agent) => !agent.parentId || !here.has(agent.parentId))
    .sort((a, b) => LEVEL_ORDER.indexOf(a.kind) - LEVEL_ORDER.indexOf(b.kind)).flatMap((agent) => team(agent, 0));
}

/**
 * Search, status filter, sorting, and the partners as a table (cards on smaller screens). `hideAbove`: whose page this is on.
 * `teams`: the list has more than one level, and starts with everyone under their manager.
 */
function PartnerList({ rows, noun, empty, above, hideAbove, actions, onOpen, teams, onClear }: {
  teams?: boolean; rows: Partner[]; noun: string; empty: React.ReactNode; above: (agent: Agent) => Partner | undefined; hideAbove: string;
  actions: (agent: Partner, options?: { wide?: boolean }) => React.ReactNode; onOpen: (agent: Agent) => void; onClear?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [picked, setSort] = useState<Sort>("team");
  const sort = picked === "team" && !teams ? "referrals" : picked;
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    const digits = query.replace(/\D/g, "");
    const found = rows
      .filter((agent) => filter === "all" || agent.status === filter.toUpperCase())
      .filter((agent) => !words || agent.name.toLowerCase().includes(words) || (digits.length > 0 && agent.mobile.includes(digits)))
      .sort((a, b) =>
        sort === "name" ? a.name.localeCompare(b.name)
        : sort === "newest" ? b.createdAt.localeCompare(a.createdAt)
        : sort === "scans" ? b.scans - a.scans || b.referrals - a.referrals
        : sort === "commission" || sort === "pending" ? commissionFor(sort, b) - commissionFor(sort, a) || a.name.localeCompare(b.name)
        : b.referrals - a.referrals || b.viaQr - a.viaQr || a.name.localeCompare(b.name));
    return sort === "team" ? inTeams(found) : found.map((agent) => ({ agent, depth: 0 }));
  }, [rows, query, filter, sort]);
  /** A click anywhere on a row, unless it was to select text (a number to copy). */
  const openRow = (agent: Agent) => { if (!window.getSelection()?.toString()) onOpen(agent); };
  const nameOf = (agent: Partner, depth = 0) => <PartnerName agent={agent} depth={depth} above={depth > 0 || agent.parentId === hideAbove ? undefined : above(agent)} onOpen={onOpen} />;
  if (rows.length === 0) return empty;
  const statuses = ([["all", "All"], ["active", "Active"], ["inactive", "Switched off"], ["archived", "Deleted"]] as const)
    .map(([value, label]) => ({ value, label, count: rows.filter((agent) => value === "all" || agent.status === value.toUpperCase()).length }))
    .filter(({ value, count }) => count > 0 || value === filter);

  return (
    <>
      <div className="flex flex-col gap-3 border-b border-[#eef3f0] px-4 py-4 sm:px-6 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[#5d7367]" aria-hidden="true" />
          <input
            type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by name or number"
            aria-label={`Search ${noun}s`} className={`${ui.input} h-10 pl-10`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Only when someone is switched off or deleted: until then there is nothing to choose. */}
          {statuses.length > 2 && <Choice label="Show" value={filter} onChange={setFilter} className="min-w-0 max-sm:w-full" options={statuses} />}
          <label className="relative max-sm:flex-1">
            <span className="sr-only">Sort by</span>
            <ArrowDownWideNarrow className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#5d7367]" aria-hidden="true" />
            <select
              value={sort} onChange={(event) => setSort(event.target.value as Sort)}
              className="h-10 w-full appearance-none rounded-xl border border-[#d8e3dc] bg-white pl-9 pr-3 text-xs font-medium outline-none focus:border-emerald-600 focus:ring-4 focus:ring-emerald-600/10"
            >
              {teams && <option value="team">By team</option>}
              <option value="referrals">Most registered</option>
              <option value="scans">Most scans</option>
              <option value="commission">Highest commission</option>
              <option value="pending">Most commission to pay</option>
              <option value="newest">Newest first</option>
              <option value="name">Name A–Z</option>
            </select>
          </label>
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <p className="font-medium">No {noun}s match{query ? ` “${query}”` : ""}</p>
          <button type="button" onClick={() => { setQuery(""); setFilter("all"); onClear?.(); }} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-emerald-700 hover:underline">
            <X className="size-3.5" aria-hidden="true" /> Clear search and filters
          </button>
        </div>
      ) : (
        <>
          {/* Large screens: table */}
          <table className="hidden w-full table-fixed text-left text-sm xl:table">
            <thead className={`text-xs ${ui.muted}`}>
              <tr className="border-b border-[#eef3f0]">
                <th className="py-3 pl-6 pr-3 font-medium">Name</th>
                <th className="w-44 px-3 py-3 font-medium" title="An agent's referral code. Everyone else's sign-in number, private">Mobile</th>
                <th className="w-20 px-3 py-3 text-right font-medium" title="A distributor's numbers include everyone under them">Scans</th>
                <th className="w-24 px-3 py-3 text-right font-medium">Registered</th>
                <th className="w-24 px-3 py-3 text-right font-medium">Onboarded</th>
                <th className="w-40 px-3 py-3 pl-6 font-medium" title="Their own, from the latest sheet">Commission</th>
                <th className="w-52 py-3 pl-3 pr-6"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef3f0]">
              {shown.map(({ agent, depth }) => (
                <tr key={agent.id} onClick={() => openRow(agent)} className="group cursor-pointer transition hover:bg-[#f4f9f6]">
                  <td className="py-3 pl-6 pr-3">{nameOf(agent, depth)}</td>
                  <td className="whitespace-nowrap px-3 py-3 tabular-nums">
                    {formatMobile(agent.mobile)}
                    {agent.kind === "MERCHANT" && <ContactLine agent={agent} />}
                  </td>
                  <td className={`px-3 py-3 text-right tabular-nums ${ui.muted}`}>{num(agent.scans)}</td>
                  <td className="px-3 py-3 text-right text-base font-semibold tabular-nums">{num(agent.referrals)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{num(agent.onboarded)}</td>
                  <td className="px-3 py-3 pl-6"><CommissionCell commission={agent.commission} /></td>
                  <td className="cursor-default py-3 pl-3 pr-6" onClick={(event) => event.stopPropagation()}>{actions(agent)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Smaller screens: cards */}
          <ul className="grid gap-3 p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-3 xl:hidden">
            {shown.map(({ agent }) => (
              <li key={agent.id} onClick={() => openRow(agent)} className="group flex min-w-0 cursor-pointer flex-col rounded-xl border border-[#e1e9e4] p-4">
                {nameOf(agent)}
                <p className={`mt-3 text-xs tabular-nums ${ui.muted}`}>{formatMobile(agent.mobile)}{agent.publicPhone && ` · pamphlets ${formatMobile(agent.publicPhone)}`}</p>
                <dl className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-[#f3f6f4] px-3 py-2.5 text-center">
                  {([["Scans", agent.scans], ["Registered", agent.referrals], ["Onboarded", agent.onboarded]] as const).map(([label, value]) => (
                    <div key={label}><dt className={`text-[11px] ${ui.muted}`}>{label}</dt><dd className="font-semibold tabular-nums">{num(value)}</dd></div>
                  ))}
                </dl>
                <div className="mt-3 text-sm"><p className={`text-[11px] ${ui.muted}`}>Commission</p>{agent.commission ? <CommissionCell commission={agent.commission} wide /> : <p className={ui.muted}>No figures yet</p>}</div>
                <div className="mt-auto pt-3" onClick={(event) => event.stopPropagation()}>{actions(agent, { wide: true })}</div>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** To sort by: people without figures come last. */
const commissionFor = (sort: "commission" | "pending", agent: Agent) => agent.commission?.[sort === "commission" ? "total" : "pending"] ?? -Infinity;

/** Total, then paid beside pending. */
function CommissionCell({ commission, wide }: { commission: CommissionFigures | null; wide?: boolean }) {
  if (!commission || commission.total === null) return <span className={ui.muted}>—</span>;
  const { total, pending } = commission;
  const left = pending !== null && (pending === 0 ? "All paid" : `${rupees(pending)} to pay`);
  if (wide) {
    return (
      <span className="block tabular-nums">
        <span className="flex items-baseline justify-between gap-3"><span className="font-semibold">{rupees(total)}</span>{left && <span className={`text-xs ${ui.muted}`}>{left}</span>}</span>
        <PaidBar commission={commission} className="mt-1.5 h-1.5" />
      </span>
    );
  }
  return (
    <span className="block tabular-nums">
      <span className="font-semibold">{rupees(total)}</span>
      <PaidBar commission={commission} className="mt-1.5 h-1.5 max-w-32" />
      {left && <span className={`mt-1 block text-xs ${ui.muted}`}>{left}</span>}
    </span>
  );
}

/** Who works under a distributor: "2 distributors, 5 CSPs". */
const teamText = (agent: Partner) =>
  agent.kind === "SUPER_DISTRIBUTOR" ? `${plural(agent.distributors, "distributor")}, ${plural(agent.csps, "CSP")}` : plural(agent.csps, "CSP");

/** A real link (keyboard, open in a new tab) to a partner's page. */
function PartnerLink({ agent, onOpen, className }: { agent: Agent; onOpen: (agent: Agent) => void; className: string }) {
  const follow = (event: React.MouseEvent) => {
    event.stopPropagation();
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    onOpen(agent);
  };
  return <a href={`?partner=${agent.id}`} onClick={follow} title={agent.name} className={`${className} underline-offset-2 hover:text-emerald-700 hover:underline`}>{agent.name}</a>;
}

/** The rest of the row is a bigger target for the same page. */
function PartnerName({ agent, depth, above, onOpen }: { agent: Partner; depth: number; above?: Agent; onOpen: (agent: Agent) => void }) {
  const details = [
    isManager(agent.kind) && teamText(agent),
    above && `under ${above.name}`,
    agent.archivedAt ? `Deleted ${day(agent.archivedAt)}` : PARENT_KIND[agent.kind] && !agent.parentId && `not under a ${kindNoun(PARENT_KIND[agent.kind]!)} yet`,
  ].filter(Boolean).join(" · ");
  const look = LEVEL_LOOK[agent.kind];
  return (
    <div className="flex min-w-0 items-center gap-3" style={{ paddingLeft: Math.max(0, depth - 1) * 28 }}>
      {depth > 0 && <CornerDownRight className="-mr-1 size-4 shrink-0 text-[#9db3a6]" aria-hidden="true" />}
      <span className={`grid size-10 shrink-0 place-items-center rounded-xl text-xs font-semibold ${agent.active ? look.avatar : "bg-[#eef3f0] text-[#5d7367]"}`} aria-hidden="true">{initials(agent.name)}</span>
      <div className="min-w-0">
        <p className="flex min-w-0 items-center gap-2">
          <PartnerLink agent={agent} onOpen={onOpen} className={`min-w-0 truncate font-medium group-hover:text-emerald-700 ${agent.active ? "" : "text-[#5d7367]"}`} />
          {agent.status !== "ACTIVE" && <Status status={agent.status} />}
        </p>
        <p className={`mt-1 flex min-w-0 items-center gap-1.5 text-xs ${ui.muted}`} title={details}>
          <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-none ${look.badge}`}>{KIND_LABEL[agent.kind]}</span>
          <span className="truncate">{details}</span>
        </p>
      </div>
    </div>
  );
}

/** A CSP's pamphlet contact number, under their (private) sign-in number. */
function ContactLine({ agent }: { agent: Agent }) {
  return agent.publicPhone && <span className={`mt-0.5 block text-xs font-normal ${ui.muted}`}>Pamphlets: {formatMobile(agent.publicPhone)}</span>;
}

// ─── What can be done to a partner ───────────────────────────────────────────

// onOpen: left out on the partner's own page.
function Actions({ agent, viewer, busy, onQr, onCopy, onOpen, onContact, onMove, onDeactivate, onReactivate, onDelete, wide }: {
  agent: Partner; viewer: Viewer; busy: boolean; wide?: boolean; onQr: (agent: Partner) => void; onCopy: (agent: Partner) => void; onOpen?: (agent: Partner) => void;
  onContact: (agent: Partner) => void; onMove: (agent: Partner) => void; onDeactivate: (agent: Partner) => void; onReactivate: (agent: Partner) => void;
  onDelete: (agent: Partner) => void;
}) {
  const item = "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-[#f2f6f4]";
  const button = `${ui.secondary} h-9 whitespace-nowrap px-3 text-xs ${wide ? "flex-1" : ""}`;
  // Archived: history only. Its QR codes no longer work; adding the number again brings it back.
  if (agent.status === "ARCHIVED") {
    return onOpen ? (
      <div className={`flex items-center gap-1.5 ${wide ? "" : "justify-end"}`}>
        <button type="button" onClick={() => onOpen(agent)} className={button}><BarChart3 className="size-3.5" aria-hidden="true" /> View details</button>
      </div>
    ) : null;
  }
  const refers = refersCustomers(agent.kind);
  const admin = viewer === "ADMIN";
  const reactivate = !agent.active && !agent.locked;
  return (
    <div className={`flex items-center gap-1.5 ${wide ? "" : "justify-end"}`}>
      {refers ? (
        <button type="button" disabled={busy} onClick={() => onQr(agent)} className={button}>
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <QrCode className="size-3.5" aria-hidden="true" />} QR code
        </button>
      ) : onOpen && (
        <button type="button" onClick={() => onOpen(agent)} className={button}><Users className="size-3.5" aria-hidden="true" /> View team</button>
      )}
      {reactivate && <button type="button" onClick={() => onReactivate(agent)} className={button}>Switch on</button>}
      {agent.locked && (
        <span className={`text-xs ${onOpen ? ui.muted : "text-white/65"}`}>Switched off by Relive{viewer === "DISTRIBUTOR" ? " or your super distributor" : ""}</span>
      )}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          aria-label={`More actions for ${agent.name}`}
          className={`grid size-9 shrink-0 place-items-center rounded-xl transition ${onOpen ? "text-[#5d7367] hover:bg-[#eef3f0] hover:text-[#0c1a13] data-[state=open]:bg-[#eef3f0]" : "bg-white/10 text-white hover:bg-white/20"}`}
        >
          <MoreHorizontal className="size-4" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-48 rounded-xl border border-[#e1e9e4] bg-white p-1 text-[#0c1a13] shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 dark:border-[#1a3526] dark:bg-[#0c1a12] dark:text-white">
            {onOpen && <DropdownMenu.Item className={item} onSelect={() => onOpen(agent)}><BarChart3 className="size-4 text-[#5d7367]" /> View details</DropdownMenu.Item>}
            {refers && <DropdownMenu.Item className={item} onSelect={() => onQr(agent)}><QrCode className="size-4 text-[#5d7367]" /> Show QR code</DropdownMenu.Item>}
            {refers && <DropdownMenu.Item className={item} onSelect={() => onCopy(agent)}><Link2 className="size-4 text-[#5d7367]" /> Copy referral link</DropdownMenu.Item>}
            {agent.kind === "MERCHANT" && (
              <DropdownMenu.Item className={item} onSelect={() => onContact(agent)}><Phone className="size-4 text-[#5d7367]" /> Pamphlet contact number</DropdownMenu.Item>
            )}
            {admin && PARENT_KIND[agent.kind] && (
              <DropdownMenu.Item className={item} onSelect={() => onMove(agent)}><ArrowRightLeft className="size-4 text-[#5d7367]" /> Change who they work under</DropdownMenu.Item>
            )}
            {agent.active && <DropdownMenu.Item className={item} onSelect={() => onDeactivate(agent)}><UserX className="size-4 text-[#5d7367]" /> Switch off</DropdownMenu.Item>}
            {reactivate && <DropdownMenu.Item className={item} onSelect={() => onReactivate(agent)}><UserCheck className="size-4 text-[#5d7367]" /> Switch on</DropdownMenu.Item>}
            {admin && (
              <DropdownMenu.Item className={`${item} text-red-700 data-[highlighted]:bg-red-50`} onSelect={() => onDelete(agent)}>
                <Trash2 className="size-4" /> Delete
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}
