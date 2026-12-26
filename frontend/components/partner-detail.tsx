"use client";

// One partner's own page (partner-board.tsx, ?partner=<id>), for whoever is above them: who they are, then a CSP's
// numbers as the CSP sees them (partner-performance.tsx), or a distributor's network (`team`). For the Super Admin only
// (the server doesn't send it to distributors): each customer's loan status, where scans happen, and the other details
// of the uploaded sheet.

import { isManager, refersCustomers } from "@relive/shared";
import { Archive, ArrowLeft, ExternalLink, MapPin, Pencil, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { formatMobile, KIND_LABEL, plural, ui, type Agent, type Fail } from "./agent-admin-dialogs";
import { CARD, Content, day, dayTime, Hero, initials, num, SCANS, Section, share, Waiting } from "./dashboard-ui";
import { PerformanceView, type Performance, type PerformanceQr } from "./partner-performance";

// above: who they work under, if the viewer can see them. onMove: Super Admin only. team: a distributor's network.
export function PartnerDetail({ base, agent, above, actions, team, busyQr, onBack, onOpen, onQr, onContact, onMove, fail }: {
  base: string; agent: Agent; above?: Agent; actions: React.ReactNode; team: (data: Performance) => React.ReactNode; busyQr: string; onBack: () => void;
  onOpen: (agent: Agent) => void; onQr: (qr: PerformanceQr) => void; onContact: () => void; onMove?: () => void; fail: Fail;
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
          <Fact label={agent.archivedAt ? "Archived" : "Added"}>{day(agent.archivedAt ?? agent.createdAt)}</Fact>
        </dl>
      </Hero>

      <Content>
        {data ? (
          <>
            {isManager(agent.kind) ? <>{team(data)}<Details details={data.details} /></> : (
              <PerformanceView
                data={data} busyQr={busyQr} onQr={agent.status === "ARCHIVED" ? undefined : onQr} commission={THEIR_COMMISSION}
                beside={data.areas && <div className="grid gap-5"><Areas base={base} agentId={agent.id} areas={data.areas} scans={data.totals.scans} /><Details details={data.details} beside /></div>}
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
        <Archive className="size-3" aria-hidden="true" /> Archived
      </span>
    );
  }
  const active = status === "ACTIVE";
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${active ? "bg-emerald-50 text-emerald-800" : "bg-[#eef3f0] text-[#5d7367]"}`}>
      <span className={`size-1.5 rounded-full ${active ? "bg-emerald-500" : "bg-[#9aaea3]"}`} aria-hidden="true" /> {active ? "Active" : "Inactive"}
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

function Areas({ base, agentId, areas, scans }: { base: string; agentId: string; areas: NonNullable<Performance["areas"]>; scans: number }) {
  // City and state, by coordinates. They come a few seconds later the first time; until then, or if that fails, the
  // coordinates stand alone.
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const any = areas.top.length > 0;
  useEffect(() => {
    if (!any) return;
    api.get<{ places: { lat: number; lng: number; name: string | null }[] }>(`${base}/${agentId}/places`)
      .then(({ data }) => setNames(new Map(data.places.flatMap(({ lat, lng, name }) => (name ? [[`${lat},${lng}`, name]] : [])))))
      .catch(() => undefined);
  }, [base, agentId, any]);
  const most = areas.top[0]?.scans ?? 1;
  return (
    <Section title="Where scans happen" hint={`${num(areas.located)} of ${plural(scans, "scan")} shared a location, accurate to about 100\u00a0m.`}>
      {areas.top.length === 0 ? (
        <p className={`grid flex-1 place-items-center py-10 text-center text-sm ${ui.muted}`}>No locations yet. Customers can refuse to share theirs.</p>
      ) : (
        <ul className="mt-4 space-y-4">
          {areas.top.map(({ lat, lng, scans: count }) => {
            const name = names.get(`${lat},${lng}`);
            const spot = `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
            return (
              <li key={`${lat},${lng}`} className="text-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium tabular-nums text-emerald-700 hover:underline">
                      <MapPin className="size-3.5 shrink-0" aria-hidden="true" /> {name ?? spot} <ExternalLink className="size-3 shrink-0" aria-hidden="true" /><span className="sr-only">(opens a map)</span>
                    </a>
                    {name && <span className={`block pl-5 text-xs tabular-nums ${ui.muted}`}>{spot}</span>}
                  </div>
                  <span className="font-semibold tabular-nums">{num(count)}</span>
                </div>
                <span className="mt-1.5 block h-2 rounded-r-[4px]" style={{ width: `${share(count, most)}%`, background: SCANS }} aria-hidden="true" />
              </li>
            );
          })}
        </ul>
      )}
      {names.size > 0 && (
        <p className={`mt-4 text-[11px] ${ui.muted}`}>
          Place names © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline underline-offset-2">OpenStreetMap contributors</a>
        </p>
      )}
    </Section>
  );
}
