"use client";

// One partner's own page (partner-board.tsx, ?partner=<id>), for whoever is above them: who they are, then a CSP's
// numbers as the CSP sees them (partner-performance.tsx), or a distributor's network (`team`). For the Super Admin only
// (the server doesn't send it to distributors): each customer's loan status, where scans happen, and the other details
// of the uploaded sheet.

import { isManager, refersCustomers } from "@relive/shared";
import { Archive, ArrowLeft, ExternalLink, Loader2, MapPin, Pencil, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { formatMobile, KIND_LABEL, plural, ui, type Agent, type Fail } from "./agent-admin-dialogs";
import { CARD, Content, day, dayTime, Hero, initials, num, SCANS, Section, share, Waiting } from "./dashboard-ui";
import { PerformanceView, type Performance, type PerformanceQr } from "./partner-performance";

// above: who they work under, if the viewer can see them. onMove, onForm (what they filled in when they joined): Super Admin only. team: a distributor's network.
export function PartnerDetail({ base, agent, above, actions, team, busyQr, onBack, onOpen, onQr, onContact, onMove, onForm, onCustomer, fail }: {
  base: string; agent: Agent; above?: Agent; actions: React.ReactNode; team: (data: Performance) => React.ReactNode; busyQr: string; onBack: () => void;
  onOpen: (agent: Agent) => void; onQr: (qr: PerformanceQr) => void; onContact: () => void; onMove?: () => void; onForm?: () => void; onCustomer?: (id: string) => void; fail: Fail;
}) {
  const [data, setData] = useState<Performance | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    api.get<Performance>(`${base}/${agent.id}/performance`)
      .then((response) => setData(response.data))
      .catch((requestError) => setError(fail(requestError)));
  }, [base, agent.id, attempt, fail]);

  const activity = data?.activity;
  const merchant = agent.kind === "MERCHANT";
  const when = (iso: string | null | undefined) => (activity ? (iso ? dayTime(iso) : "Never") : error ? "—" : "…");
  const pencil = "ml-1 inline-grid size-6 place-items-center rounded-md align-middle text-emerald-300 transition hover:bg-white/10";
  return (
    <>
      <Hero
        back={(
          <button type="button" onClick={onBack} className="-ml-2 mb-4 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-white/70 transition hover:bg-white/[0.07] hover:text-white">
            <ArrowLeft className="size-4" aria-hidden="true" /> All partners
          </button>
        )}
        avatar={(
          <span className={`grid size-14 shrink-0 place-items-center rounded-2xl text-lg font-semibold sm:size-16 sm:text-xl ${agent.active ? "bg-emerald-400 text-[#04140b]" : "bg-white/15 text-white/70"}`} aria-hidden="true">
            {initials(agent.name)}
          </span>
        )}
        title={agent.name} actions={actions}
        below={(
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-emerald-200">{KIND_LABEL[agent.kind]}</span>
            <Status status={agent.status} />
          </div>
        )}
      >
        <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-white/10 pt-5 text-sm sm:grid-cols-3 lg:flex lg:flex-wrap lg:gap-x-12">
          <Fact label={agent.kind === "AGENT" ? "Mobile (referral code)" : "Sign-in number (private)"}>{formatMobile(agent.mobile)}</Fact>
          {agent.person && <Fact label="Name">{[agent.person, agent.city].filter(Boolean).join(", ")}</Fact>}
          {(above || onMove) && (
            <Fact label="Works under">
              {above ? (
                <a
                  href={`?partner=${above.id}`} className="text-emerald-300 underline-offset-2 hover:underline"
                  onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); onOpen(above); }}
                >
                  {above.name}
                </a>
              ) : "Relive directly"}
              {onMove && agent.status !== "ARCHIVED" && (
                <button type="button" onClick={onMove} aria-label="Change who they work under" className={pencil}><Pencil className="size-3.5" aria-hidden="true" /></button>
              )}
            </Fact>
          )}
          {merchant && (
            <Fact label="Number on pamphlets">
              {agent.publicPhone ? formatMobile(agent.publicPhone) : "None"}
              {agent.status !== "ARCHIVED" && (
                <button type="button" onClick={onContact} aria-label="Change the number on pamphlets" className={pencil}><Pencil className="size-3.5" aria-hidden="true" /></button>
              )}
            </Fact>
          )}
          {agent.kind !== "AGENT" && <Fact label="Last signed in">{when(activity?.lastSignInAt)}</Fact>}
          {refersCustomers(agent.kind) && <Fact label="Last QR scan">{when(activity?.lastScanAt)}</Fact>}
          <Fact label={agent.archivedAt ? "Deleted" : "Added"}>{day(agent.archivedAt ?? agent.createdAt)}</Fact>
          {onForm && <Fact label="Form and documents"><button type="button" onClick={onForm} className="text-emerald-300 underline-offset-2 hover:underline">Open</button></Fact>}
        </dl>
      </Hero>

      <Content>
        {data ? (
          <>
            {isManager(agent.kind) ? <>{team(data)}<Details details={data.details} /></> : (
              <PerformanceView
                data={data} busyQr={busyQr} onQr={agent.status === "ARCHIVED" ? undefined : onQr} commission={THEIR_COMMISSION} onCustomer={onCustomer}
                beside={data.areas && <div className="grid gap-5"><Areas base={base} agentId={agent.id} located={data.areas.located} scans={data.totals.scans} /><Details details={data.details} beside /></div>}
              />
            )}
          </>
        ) : error ? (
          <div className={`${CARD} flex flex-col items-center px-6 py-14 text-center`} role="alert">
            <p className="font-medium">Couldn&apos;t load {agent.name}&apos;s numbers</p>
            <p className={`mt-1 max-w-sm text-sm ${ui.muted}`}>{error}</p>
            <button type="button" onClick={() => { setError(""); setAttempt(attempt + 1); }} className={`${ui.secondary} mt-4`}><RotateCw className="size-4" aria-hidden="true" /> Try again</button>
          </div>
        ) : <Waiting />}
      </Content>
    </>
  );
}

export const THEIR_COMMISSION = {
  title: "Commission", hint: (uploaded: string) => `From the sheet uploaded ${uploaded}`, empty: "They appear once the Super Admin uploads a sheet with this partner's figures.",
};

export function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-white/55">{label}</dt>
      <dd className="mt-1 font-medium tabular-nums">{children}</dd>
    </div>
  );
}

export function Status({ status }: { status: Agent["status"] }) {
  if (status === "ARCHIVED") {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-dashed border-[#b9c8bf] bg-white px-2.5 py-1 text-xs font-medium text-[#5d7367]">
        <Archive className="size-3" aria-hidden="true" /> Deleted
      </span>
    );
  }
  const active = status === "ACTIVE";
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${active ? "bg-emerald-50 text-emerald-800" : "bg-[#eef3f0] text-[#5d7367]"}`}>
      <span className={`size-1.5 rounded-full ${active ? "bg-emerald-500" : "bg-[#9aaea3]"}`} aria-hidden="true" /> {active ? "Active" : "Switched off"}
    </span>
  );
}

/** The other columns of the uploaded sheet: WhatsApp number, email, firm name... */
function Details({ details, beside }: { details: Performance["details"]; beside?: boolean }) {
  if (!details?.length) return null;
  return (
    <Section title="Other details" hint="From the sheet. Only the Super Admin sees this">
      <dl className={`mt-4 grid grid-cols-1 gap-x-4 gap-y-4 text-sm sm:grid-cols-2 ${beside ? "lg:grid-cols-1" : "lg:grid-cols-4"}`}>
        {details.map(({ label, value }) => (
          <div key={label} className="min-w-0">
            <dt className={`text-xs ${ui.muted}`}>{label}</dt>
            <dd className="mt-1 font-medium break-words whitespace-pre-line">{value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

// ─── Where scans happen ──────────────────────────────────────────────────────

type Places = { places: { name: string; lat: number; lng: number; scans: number }[]; other: number };

/** Scans per city. Only ever city and state on screen, never coordinates; a click opens the busiest spot on a map. */
function Areas({ base, agentId, located, scans }: { base: string; agentId: string; located: number; scans: number }) {
  const [found, setFound] = useState<Places | null>(null); // null: still looking, a few seconds the first time
  useEffect(() => {
    if (!located) return;
    api.get<Places>(`${base}/${agentId}/places`).then(({ data }) => setFound(data)).catch(() => setFound({ places: [], other: located }));
  }, [base, agentId, located]);
  const most = Math.max(found?.places[0]?.scans ?? 1, found?.other ?? 0);
  const bar = (count: number) => <span className="mt-1.5 block h-2 rounded-r-[4px]" style={{ width: `${share(count, most)}%`, background: SCANS }} aria-hidden="true" />;
  const note = `grid flex-1 place-items-center py-10 text-center text-sm ${ui.muted}`;
  return (
    <Section title="Where scans happen" hint={`${num(located)} of ${plural(scans, "scan")} shared a location`}>
      {!located ? (
        <p className={note}>No locations yet. Customers can refuse to share theirs.</p>
      ) : !found ? (
        <p className={note} role="status"><span className="inline-flex items-center gap-2"><Loader2 className="size-4 animate-spin" aria-hidden="true" /> Finding the cities…</span></p>
      ) : found.places.length === 0 ? (
        <p className={note}>The city names can&apos;t be loaded right now. Please try again later.</p>
      ) : (
        <>
          <ul className="mt-4 space-y-4 text-sm">
            {found.places.map(({ name, lat, lng, scans: count }) => (
              <li key={name}>
                <div className="flex items-start justify-between gap-3">
                  <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1.5 font-medium text-emerald-700 hover:underline">
                    <MapPin className="size-3.5 shrink-0" aria-hidden="true" /> {name} <ExternalLink className="size-3 shrink-0" aria-hidden="true" /><span className="sr-only">(opens a map)</span>
                  </a>
                  <span className="font-semibold tabular-nums">{num(count)}</span>
                </div>
                {bar(count)}
              </li>
            ))}
            {found.other > 0 && (
              <li>
                <div className="flex justify-between gap-3"><span className={`pl-5 ${ui.muted}`}>Other places</span><span className="font-semibold tabular-nums">{num(found.other)}</span></div>
                {bar(found.other)}
              </li>
            )}
          </ul>
          <p className={`mt-4 text-[11px] ${ui.muted}`}>
            Place names © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline underline-offset-2">OpenStreetMap contributors</a>
          </p>
        </>
      )}
    </Section>
  );
}
