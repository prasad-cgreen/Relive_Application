"use client";

// One customer's page, for the Super Admin only, opened from the list of customers (customer-board.tsx) or from their partner's
// page (partner-board.tsx): their credit score and loans, what they need, where they opened the QR link, and what happened
// until their report was ready (backend: services/customer.ts).

import { AlertCircle, ArrowLeft, Download, ExternalLink, Loader2, MapPin, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, downloadFile } from "../lib/api";
import { formatMobile, plural, rupees, ui, type Fail } from "./agent-admin-dialogs";
import { CARD, Choice, Content, day, dayTime, Hero, initials, LINE, num, Row, Section, Waiting } from "./dashboard-ui";
import { Fact } from "./partner-detail";
import { CATEGORY, NO_REPORT, type LoanCategory, type NoReportReason } from "./partner-performance";

type Spot = { lat: number; lng: number };
type Loan = {
  type: string; lender: string; accountNumber: string; open: boolean; openDate: string | null; amount: number | null; balance: number; overdue: number; daysLate: number;
  mark: { category: Exclude<LoanCategory, "OTHER">; settled: boolean } | null; // what this loan alone makes the loan status; null: a normal loan
};
type Customer = {
  id: string; name: string | null; mobile: string | null; mobileLast4: string; signedUpAt: string; registeredAt: string | null;
  pan: { last4: string; verified: boolean; removed: boolean } | null;
  referral: { source: "QR" | "MANUAL"; partner: { id: string; name: string } | null; qrLabel: string | null; place: (Spot & { accuracyM: number | null; address: string | null }) | null } | null;
  needs: { answers: string[]; words: string | null } | null; // what they said at signup
  helpRequests: { id: string; at: string; topic: string; account: string | null; question: string; time: string; language: string }[]; // newest first
  visits: { id: string; at: string; partner: string; place: Spot | null }[]; // newest first
  fetches: { at: string; outcome: "READY" | NoReportReason }[]; // newest first
  // enquiries: the lenders who looked at their credit report, newest first; null: the bureau gave no list.
  // noHistory: both bureaus know nothing about them. bureau, score and band are null then. pdf: the bureau's own PDF was saved. old: over 30 days.
  report: {
    noHistory: boolean; pdf: boolean; old: boolean; category: LoanCategory | null; retrievedAt: string; bureau: string | null; score: number | null; band: string | null; totalBalance: number; loans: Loan[];
    enquiriesLast6Months: number | null; enquiries: { lender: string; date: string | null; purpose: string | null; amount: number | null }[] | null;
  } | null;
};

const BUREAU: Record<string, string> = { CRIF: "CRIF High Mark", EXPERIAN: "Experian" };

export function CustomerDetail({ id, backTo, onBack, fail }: { id: string; backTo: string; onBack: () => void; fail: Fail }) {
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    api.get<Customer>(`/admin/customers/${id}`).then(({ data }) => setCustomer(data)).catch((requestError) => setError(fail(requestError)));
  }, [id, attempt, fail]);

  const name = customer ? customer.name ?? "No name saved" : error ? "Customer" : "…";
  const report = customer?.report;
  return (
    <>
      <Hero
        back={(
          <button type="button" onClick={onBack} className="-ml-2 mb-4 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-white/70 transition hover:bg-white/[0.07] hover:text-white">
            <ArrowLeft className="size-4" aria-hidden="true" /> {backTo}
          </button>
        )}
        avatar={(
          <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-emerald-400 text-lg font-semibold text-[#04140b] sm:size-16 sm:text-xl" aria-hidden="true">
            {customer?.name ? initials(customer.name) : "?"}
          </span>
        )}
        title={name}
        below={(
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-emerald-200">Customer</span>
            {customer && <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${report ? "bg-emerald-50 text-emerald-800" : "bg-[#eef3f0] text-[#5d7367]"}`}>{report ? "Onboarded" : customer.registeredAt ? "Registered" : "Only signed in"}</span>}
          </div>
        )}
      >
        {customer && (
          <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-white/10 pt-5 text-sm sm:grid-cols-3 lg:flex lg:flex-wrap lg:gap-x-12">
            <Fact label="Mobile">{customer.mobile ? formatMobile(customer.mobile) : `###### ${customer.mobileLast4}`}</Fact>
            <Fact label="PAN">{customer.pan ? `Ends in ${customer.pan.last4}${customer.pan.removed ? " (removed later)" : customer.pan.verified ? "" : " (not checked)"}` : "Not given"}</Fact>
            <Fact label="Came from"><CameFrom referral={customer.referral} /></Fact>
            <Fact label="Signed up">{dayTime(customer.signedUpAt)}</Fact>
          </dl>
        )}
      </Hero>

      <Content>
        {customer ? (
          <Row top>
            <div className="grid min-w-0 gap-5">
              <CreditReport customer={customer} fail={fail} />
              <SignUpPlace referral={customer.referral} />
            </div>
            <div className="grid min-w-0 gap-5 lg:col-span-2">
              <Needs customer={customer} />
              <Loans loans={report?.loans ?? []} hasReport={Boolean(report)} />
              {report && !report.noHistory && <Enquiries report={report} />}
              <History customer={customer} />
            </div>
          </Row>
        ) : error ? (
          <div className={`${CARD} flex flex-col items-center px-6 py-14 text-center`} role="alert">
            <p className="font-medium">Couldn&apos;t load this customer</p>
            <p className={`mt-1 max-w-sm text-sm ${ui.muted}`}>{error}</p>
            <button type="button" onClick={() => { setError(""); setAttempt(attempt + 1); }} className={`${ui.secondary} mt-4`}><RotateCw className="size-4" aria-hidden="true" /> Try again</button>
          </div>
        ) : <Waiting />}
      </Content>
    </>
  );
}

function CameFrom({ referral }: { referral: Customer["referral"] }) {
  if (!referral) return "Relive directly";
  const how = referral.source === "QR" ? referral.qrLabel ?? "main QR code" : "typed the referral code";
  if (!referral.partner) return `Another customer, ${how}`;
  return <><a href={`?partner=${referral.partner.id}`} className="text-emerald-300 underline-offset-2 hover:underline">{referral.partner.name}</a>, {how}</>;
}

// ─── What they need ──────────────────────────────────────────────────────────

/** Their answers at signup, and their "Get help" requests, which are also emailed to the team. */
function Needs({ customer: { needs, helpRequests } }: { customer: Customer }) {
  if (!needs && !helpRequests.length) {
    return <Section title="What they need"><p className={`mt-2 text-sm ${ui.muted}`}>They haven&apos;t told us yet, and haven&apos;t asked for help.</p></Section>;
  }
  return (
    <Section title="What they need">
      {needs && (
        <div className="mt-4 text-sm">
          <h3 className={`text-xs ${ui.muted}`}>They said at signup</h3>
          {needs.answers.map((answer) => <p key={answer} className="mt-1 font-medium">{answer}</p>)}
          {needs.words && <p className="mt-1 break-words whitespace-pre-line">“{needs.words}”</p>}
        </div>
      )}
      {helpRequests.length > 0 && (
        <div className={`mt-4 text-sm ${needs ? `border-t pt-4 ${LINE}` : ""}`}>
          <h3 className={`text-xs ${ui.muted}`}>They asked for help {helpRequests.length > 1 && `${num(helpRequests.length)} times, newest first`}</h3>
          <ul className="mt-2 space-y-4">
            {helpRequests.map((request) => (
              <li key={request.id}>
                <p className="font-medium">{request.topic} <span className={`ml-1 text-xs font-normal ${ui.muted}`}>{dayTime(request.at)}</span></p>
                <p className="mt-1 break-words whitespace-pre-line">{request.question}</p>
                <p className={`mt-1 text-xs ${ui.muted}`}>
                  Call: {request.time === "No preference" ? "any time" : request.time.toLowerCase()} · Language: {request.language}{request.account && ` · About: ${request.account}`}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

// ─── Score and loans ─────────────────────────────────────────────────────────

function CreditReport({ customer: { id, name, mobileLast4, registeredAt, report, fetches }, fail }: { customer: Customer; fail: Fail }) {
  const [busy, setBusy] = useState(false);
  if (!report || report.noHistory) {
    const [last] = fetches;
    const why = registeredAt ? NO_REPORT[last && last.outcome !== "READY" ? last.outcome : last ? "UNKNOWN" : "NOT_REQUESTED"]
      : { label: "Stopped before giving their name", happened: "They only confirmed their mobile number.", todo: "They can sign in again and finish." };
    return (
      <Section title="Credit score">
        <p className="mt-4 text-sm font-semibold">{report ? "No credit history" : why.label}</p>
        <p className={`mt-1 text-sm ${ui.muted}`}>{report ? "Experian and CRIF know of no loan or credit card." : `${why.happened} ${why.todo}`}</p>
      </Section>
    );
  }
  const bureau = BUREAU[report.bureau ?? ""] ?? report.bureau;
  const download = async () => {
    setBusy(true);
    const pulled = new Date(report.retrievedAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // 2026-12-27
    try {
      await downloadFile(`/admin/customers/${id}/report-pdf`, `${name ?? "Customer"} ${mobileLast4} ${bureau} report ${pulled}.pdf`);
      toast.success("The credit report is downloaded");
    } catch (error) { toast.error(fail(error)); }
    finally { setBusy(false); }
  };
  const open = report.loans.filter((loan) => loan.open);
  const late = open.filter((loan) => loan.overdue > 0);
  // The loans that make the loan status what it is.
  const causes = report.loans.filter((loan) => loan.mark?.category === report.category);
  const figures = [
    { label: "Still to pay, all loans", value: rupees(report.totalBalance) },
    { label: "Overdue now", value: rupees(late.reduce((sum, loan) => sum + loan.overdue, 0)), note: late.length ? `on ${plural(late.length, "loan")}` : undefined },
    { label: "Open loans and cards", value: num(open.length) },
    { label: "Closed", value: num(report.loans.length - open.length) },
  ];
  return (
    <Section title="Credit score" hint={`${bureau}, ${day(report.retrievedAt)}`}>
      <p className="mt-4 text-5xl font-semibold tracking-tight">{report.score}</p>
      {report.band && <p className={`mt-1 text-sm ${ui.muted}`}>{report.band}</p>}
      {report.category && (
        <p className="mt-3 flex items-center gap-2 text-sm">
          <span className={ui.muted}>Loan status</span>
          <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${CATEGORY[report.category].tag}`}>{CATEGORY[report.category].label}</span>
        </p>
      )}
      {causes.length > 0 && (
        <p className={`mt-1.5 text-xs ${ui.muted}`}>
          Because of {causes[0]!.lender} ({causes[0]!.type}{!causes[0]!.open && ", closed"}){causes.length > 1 && ` and ${plural(causes.length - 1, "more loan")}`}
        </p>
      )}
      {report.old && (
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
          <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          This report is over 30 days old, so the score and loans may have changed. A new one comes when the customer refreshes it on their dashboard.
        </p>
      )}
      <dl className={`mt-5 space-y-3 border-t ${LINE} pt-4 text-sm`}>
        {figures.map(({ label, value, note }) => (
          <div key={label} className="flex items-baseline justify-between gap-3">
            <dt className={ui.muted}>{label}</dt>
            <dd className="text-right font-semibold tabular-nums">{value}{note && <span className={`block text-xs font-normal ${ui.muted}`}>{note}</span>}</dd>
          </div>
        ))}
      </dl>
      {report.pdf ? (
        <button type="button" disabled={busy} onClick={() => void download()} className={`${ui.secondary} mt-5 w-full`}>
          {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />} {busy ? "Downloading…" : "Download credit report"}
        </button>
      ) : <p className={`mt-5 text-xs ${ui.muted}`}>The bureau&apos;s PDF of this report wasn&apos;t saved, so it can&apos;t be downloaded.</p>}
    </Section>
  );
}

function Loans({ loans, hasReport }: { loans: Loan[]; hasReport: boolean }) {
  const [shown, setShown] = useState<"OPEN" | "CLOSED">("OPEN");
  const rows = loans.filter((loan) => loan.open === (shown === "OPEN"));
  const closed = loans.filter((loan) => !loan.open).length;
  return (
    <Section
      title="Loans and cards" hint={loans.length ? "Most overdue first" : undefined}
      aside={loans.length > 0 && (
        <Choice
          label="Show loans" value={shown} onChange={setShown}
          options={[{ value: "OPEN", label: "Open", count: loans.length - closed }, { value: "CLOSED", label: "Closed", count: closed }]}
        />
      )}
    >
      {rows.length === 0 ? (
        <p className={`grid flex-1 place-items-center py-10 text-center text-sm ${ui.muted}`}>
          {!hasReport ? "Loans show here once their credit report is ready." : loans.length === 0 ? "No loans or cards in their report." : shown === "OPEN" ? "No open loans." : "No closed loans."}
        </p>
      ) : (
        // Open loans all show; the closed ones can be over a hundred, so they scroll.
        <ul className={`relative mt-3 divide-y divide-[#eef3f0] ${shown === "CLOSED" ? "max-h-[32rem] overflow-y-auto" : ""}`}>
          {rows.map((loan, index) => (
            <li key={`${loan.lender}-${loan.accountNumber}-${index}`} className="flex items-start justify-between gap-4 py-3 pr-2 text-sm">
              <div className="min-w-0">
                <p className="font-medium break-words">
                  {loan.lender}
                  {loan.mark && <span className={`ml-2 inline-block rounded-full px-2 py-0.5 align-middle text-[11px] font-medium ${CATEGORY[loan.mark.category].tag}`}>{CATEGORY[loan.mark.category].label}{loan.mark.settled && ", settled"}</span>}
                </p>
                <p className={`text-xs ${ui.muted}`}>
                  {[loan.type, loan.openDate && `since ${day(loan.openDate)}`, loan.amount ? `${rupees(loan.amount)} ${/card/i.test(loan.type) ? "limit" : "loan"}` : null].filter(Boolean).join(" · ")}
                </p>
              </div>
              <div className="shrink-0 text-right">
                {(loan.open || loan.balance > 0) && <p className="tabular-nums"><span className={`text-xs ${ui.muted}`}>To pay</span> <span className="font-semibold">{rupees(loan.balance)}</span></p>}
                {loan.overdue > 0 && <p className="text-xs font-medium tabular-nums text-red-700">{rupees(loan.overdue)} overdue{loan.daysLate > 0 && `, ${plural(loan.daysLate, "day")} late`}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** Lenders who looked at their credit report, usually because they asked for a loan or card there. */
function Enquiries({ report: { enquiries, enquiriesLast6Months: recent } }: { report: NonNullable<Customer["report"]> }) {
  const all = enquiries ?? [];
  return (
    <Section
      title="Credit enquiries" hint={all.length ? "Lenders who checked their credit, newest first" : undefined}
      aside={recent !== null && <span className={`text-xs tabular-nums ${ui.muted}`}>{num(recent)} in the 6 months before the report</span>}
    >
      {all.length === 0 ? (
        <p className={`mt-4 text-sm ${ui.muted}`}>{enquiries ? "No lender has checked their credit." : "The bureau gave no list of enquiries."}</p>
      ) : (
        <ul className="relative mt-3 max-h-[32rem] divide-y divide-[#eef3f0] overflow-y-auto">
          {all.map((enquiry, index) => (
            <li key={index} className="flex items-start justify-between gap-4 py-3 pr-2 text-sm">
              <div className="min-w-0">
                <p className="font-medium break-words">{enquiry.lender}</p>
                <p className={`text-xs ${ui.muted}`}>{[enquiry.purpose ?? "Loan type not given", enquiry.amount && `asked for ${rupees(enquiry.amount)}`].filter(Boolean).join(" · ")}</p>
              </div>
              <p className={`shrink-0 text-xs tabular-nums ${ui.muted}`}>{enquiry.date ? day(enquiry.date) : "No date"}</p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// ─── Where and when ──────────────────────────────────────────────────────────

const MapLink = ({ lat, lng, children }: Spot & { children: React.ReactNode }) => (
  <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-start gap-1.5 font-medium text-emerald-700 hover:underline">
    <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
    <span className="min-w-0 break-words">{children} <ExternalLink className="ml-0.5 inline size-3" aria-hidden="true" /><span className="sr-only">(opens a map)</span></span>
  </a>
);

/** The place of the QR link they registered with. The GPS is their phone's, so it isn't always the shop. */
function SignUpPlace({ referral }: { referral: Customer["referral"] }) {
  const place = referral?.place;
  return (
    <Section title="Where they signed up" hint={place ? "From their phone's GPS, when they opened the QR link" : undefined}>
      {place ? (
        <div className="mt-4 text-sm">
          <MapLink lat={place.lat} lng={place.lng}>{place.address ?? "Open on the map"}</MapLink>
          <p className={`mt-2 text-xs tabular-nums ${ui.muted}`}>GPS {place.lat.toFixed(5)}, {place.lng.toFixed(5)}{place.accuracyM !== null && `, accurate to ${num(place.accuracyM)} m`}</p>
        </div>
      ) : (
        <p className={`mt-4 text-sm ${ui.muted}`}>{referral?.source === "QR" ? "Not known. Customers can refuse to share their location." : "Not known. It is only saved for customers who come through a QR code."}</p>
      )}
    </Section>
  );
}

type Step = { key: string; at: string; title: string; note?: string; place?: Spot; tone: "good" | "bad" | "plain" };

/** Every visit, the registration and every try for a credit report in one list, newest first. */
function History({ customer: { id, visits, fetches, registeredAt, signedUpAt } }: { customer: Customer }) {
  const located = visits.some((visit) => visit.place);
  const [names, setNames] = useState<Record<string, string | null> | null>(null); // null: still looking, a few seconds the first time
  useEffect(() => {
    if (!located) return;
    api.get<Record<string, string | null>>(`/admin/customers/${id}/places`).then(({ data }) => setNames(data)).catch(() => setNames({}));
  }, [id, located]);

  const steps: Step[] = [
    ...visits.map((visit): Step => ({ key: visit.id, at: visit.at, title: `Opened ${visit.partner}'s QR link`, place: visit.place ?? undefined, tone: "plain" })),
    { key: "signed-up", at: signedUpAt, title: "Signed up with their mobile number", tone: "plain" } satisfies Step,
    ...(registeredAt ? [{ key: "registered", at: registeredAt, title: "Registered: gave their name", tone: "plain" } satisfies Step] : []),
    ...fetches.map(({ at, outcome }): Step => (outcome === "READY"
      ? { key: at, at, title: "Credit report ready", tone: "good" }
      : { key: at, at, title: `No credit report: ${NO_REPORT[outcome].label.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase())}`, note: NO_REPORT[outcome].happened, tone: "bad" })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const dot = { good: "bg-emerald-500", bad: "bg-red-500", plain: "bg-[#b9c8bf]" };
  return (
    <Section title="What happened" hint="Newest first">
      <ol className="mt-4 space-y-4 text-sm">
        {steps.map((step) => (
          <li key={step.key} className="flex gap-3">
            <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${dot[step.tone]}`} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-medium break-words">{step.title}</p>
              <p className={`text-xs ${ui.muted}`}>{dayTime(step.at)}{step.note && ` · ${step.note}`}</p>
              {step.place && <p className="mt-1 text-xs"><MapLink {...step.place}>{names ? names[step.key] ?? "Open on the map" : "Finding the place…"}</MapLink></p>}
            </div>
          </li>
        ))}
      </ol>
      {located && (
        <p className={`mt-4 text-[11px] ${ui.muted}`}>
          Place names © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline underline-offset-2">OpenStreetMap contributors</a>
        </p>
      )}
    </Section>
  );
}
