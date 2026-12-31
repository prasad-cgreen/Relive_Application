"use client";

// The Super Admin's check, at ?onboarding=<id> (partner-board.tsx): what was typed beside the photo it came from, and what
// doesn't fit marked first. A wrong level or a wrong person above is put right here, before approving, and any detail or photo
// can be edited at any time. After that it stays as the partner's form and documents. Every time a photo is opened is recorded.
import { aLevel, calledAs, hasFirm, LEVEL_NAME, ONBOARDING_STEPS, PARENT_KIND, PARTNER_KINDS, photoLabel, type OnboardingReview, type OnboardingStep, type PartnerKind, type PhotoKind } from "@relive/shared";
import { AlertTriangle, ArrowLeft, Check, CheckCircle2, ExternalLink, Loader2, Pencil, RotateCw, Undo2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { api, apiErrorCode } from "../../lib/api";
import { KIND_LABEL, Modal, ui, type Agent, type Fail } from "../agent-admin-dialogs";
import { Content, day, dayTime, Hero, Row, Section, Waiting } from "../dashboard-ui";
import { EditPart } from "./form";
import { Chain, chainTo, Coordinates, Details, detailsOf, last4, lookalikes, MUST, Note, placed, Problem, StatusBadge, StoredPhoto, Upline, uplinesFor, useStoredPhoto } from "./parts";

/** What only a person can compare, one photo at a time. */
const comparisons = ({ details, kind }: OnboardingReview): { kind: PhotoKind; rows: [string, string][]; tick: string }[] => [
  { kind: "panFront", rows: [["Name", details.name], ["PAN", details.pan]], tick: "The name and PAN are the same on the card" },
  { kind: "bankProof", rows: [["Account", details.account.replace(/(\d{4})(?=\d)/g, "$1 ")], ["IFSC", details.ifsc], ["Bank", [details.bank, details.branch].filter(Boolean).join(", ")]], tick: "The account number is the same, digit by digit" },
  { kind: "aadhaarFront", rows: [["Name", details.name], ["Last 4 digits", details.aadhaarLast4]], tick: "It is the same person" },
  { kind: "aadhaarBack", rows: [["Full address", [details.address, details.city, details.pin].filter(Boolean).join(", ")]], tick: "The address is the same" },
  hasFirm(kind)
    ? { kind: "shop", rows: [["Firm", details.firm], ["Shop address", [details.shopAddress, details.city].filter(Boolean).join(", ")]], tick: "It is this person, at this shop" }
    : { kind: "shop", rows: [["Name", details.name], ["Work address", [details.shopAddress, details.city].filter(Boolean).join(", ")]], tick: "It is the person on the PAN and Aadhaar" },
];
const REASONS: { step: OnboardingStep; reason: string }[] = [
  { step: 0, reason: "The name or firm name needs to be corrected." },
  { step: 1, reason: "The address or the selfie needs to be corrected." },
  { step: 2, reason: "A document photo is hard to read. Please take it again in good light." },
  { step: 3, reason: "The account number doesn't match the passbook photo. Please check each digit." },
];

/** onChanged: their place or status is different now, so the lists have to be loaded again. */
export function Review({ base, id, agents, backTo, onBack, onChanged, fail }: { base: string; id: string; agents: Agent[]; backTo: string; onBack: () => void; onChanged: () => Promise<unknown>; fail: Fail }) {
  const path = `${base}/onboardings/${id}`;
  const [review, setReview] = useState<OnboardingReview | null>(null);
  const [problem, setProblem] = useState("");
  const [same, setSame] = useState<Partial<Record<PhotoKind, boolean>>>({});
  const [big, setBig] = useState<PhotoKind | null>(null);
  const [sending, setSending] = useState(false);
  const [placing, setPlacing] = useState<"LEVEL" | "UPLINE" | null>(null);
  const [editing, setEditing] = useState<0 | 1 | 2 | 3 | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get<OnboardingReview>(path).then(({ data }) => { setReview(data); setProblem(""); }, (error) => { setReview(null); setProblem(fail(error)); }), [path, fail]);
  useEffect(() => { void load(); }, [load]);

  const back = <button type="button" onClick={onBack} className="-ml-2 mb-4 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-white/70 transition hover:bg-white/[0.07] hover:text-white"><ArrowLeft className="size-4" aria-hidden="true" /> {backTo}</button>;
  if (!review) {
    return (
      <>
        <Hero back={back} title="New partner" />
        <Content>
          {problem ? (
            <Section title="This can't be opened now">
              <p role="alert" className="mt-2 text-sm">{problem}</p>
              <button type="button" onClick={() => { setProblem(""); void load(); }} className={`${ui.secondary} mt-4 self-start`}><RotateCw className="size-4" aria-hidden="true" /> Try again</button>
            </Section>
          ) : <Waiting />}
        </Content>
      </>
    );
  }

  /** The message to show. If someone else changed something in the meantime, everything has to be looked at again. */
  const wentWrong = (error: unknown) => {
    if (apiErrorCode(error) === "ONBOARDING_CHANGED") { setSame({}); void load(); }
    return fail(error);
  };
  const approve = async () => {
    setBusy(true);
    try {
      await api.post(`${path}/approve`, { version: review.version });
      await onChanged();
      toast.success(`${title} is approved and can start.`);
      onBack();
    } catch (error) {
      toast.error(wentWrong(error));
      setBusy(false);
    }
  };
  const sendBack = async (step: OnboardingStep, reason: string) => {
    try {
      await api.post(`${path}/send-back`, { version: review.version, step, reason });
      await onChanged();
      toast.success("Sent back. They see the reason and fix only that part.");
      onBack();
      return "";
    } catch (error) { return wentWrong(error); }
  };
  const place = async (kind: PartnerKind, to: Agent | undefined) => {
    try {
      const { data } = await api.put<OnboardingReview>(`${path}/placement`, { version: review.version, kind, parentId: to?.id ?? null });
      setReview(data);
      setPlacing(null);
      void onChanged();
      toast.success(`Now ${aLevel(kind)} ${to ? `under ${placed(to)}` : "directly under Relive"}.`);
      return "";
    } catch (error) { return wentWrong(error); }
  };

  const edited = () => {
    setEditing(null);
    setSame({}); // to be compared with the photos again
    void load();
    void onChanged();
    toast.success("Saved.");
  };

  const { details, status, photos, checks, kind: level } = review;
  const title = calledAs(level, details) || `New ${LEVEL_NAME[level]}, number ending ${last4(review.mobile)}`;
  const done = status === "APPROVED";
  const wrong = checks.filter((check) => !check.ok);
  const list = comparisons(review);
  const left = list.filter(({ kind }) => !same[kind]).length;
  const uplineOpen = details.placement === "WRONG";
  const noFirm = hasFirm(level) && !details.firm; // they were an agent first
  const stored = `${path}/form`;

  return (
    <>
      <Hero back={back} title={title} below={<div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-white/70"><StatusBadge status={status} /> {[KIND_LABEL[level], details.name].filter(Boolean).join(" · ")}</div>} />
      <Content>
        <Row top>
          <div className="min-w-0 space-y-5 lg:col-span-2">
            {!done && (
              <Section title={wrong.length ? `${wrong.length} thing${wrong.length === 1 ? "" : "s"} to look at` : "Nothing looks wrong"} hint="Relive compares these by itself.">
                <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                  {[...wrong, ...checks.filter((check) => check.ok)].map((check) => (
                    <li key={check.title} className={`flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-sm ${check.ok ? "bg-[#f7faf8]" : "bg-amber-50 text-amber-950 sm:col-span-2"}`}>
                      {check.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-700" aria-label="Fine" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-label="Look at this" />}
                      <span className="min-w-0 [overflow-wrap:anywhere]"><span className="block font-medium">{check.title}</span><span className={check.ok ? ui.muted : ""}>{check.text}</span></span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            <Section title="All details" hint={review.consentAt ? `Everything they filled in. They agreed on ${day(review.consentAt)} that Relive keeps it.` : "Everything they filled in so far."}>
              <div className="mt-4 grid gap-x-8 gap-y-6 md:grid-cols-2">
                {detailsOf({ ...details, kind: level, mobile: review.mobile, createdAt: review.createdAt, above: review.above }).map(({ step, rows }) => (
                  <section key={step} aria-label={ONBOARDING_STEPS[step]}>
                    <div className="flex items-center justify-between gap-3 border-b border-[#eef3f0] pb-2">
                      <h3 className="text-sm font-semibold">{ONBOARDING_STEPS[step]}</h3>
                      <button type="button" onClick={() => setEditing(step)} aria-label={`Edit: ${ONBOARDING_STEPS[step]}`} className="inline-flex items-center gap-1 text-[13px] font-medium text-emerald-700 hover:underline"><Pencil className="size-3.5" aria-hidden="true" /> Edit</button>
                    </div>
                    <Details rows={rows} />
                  </section>
                ))}
              </div>
            </Section>
            <Section title={status === "WAITING" ? "Compare with the photos" : "Photos"} hint={status === "WAITING" ? "Tick each one after you have looked. Tap a photo to make it bigger." : "Tap a photo to make it bigger."}>
              <ul className="mt-4 space-y-3">
                {list.map(({ kind, rows, tick }) => (
                  <li key={kind} className="grid gap-4 rounded-xl border border-[#e1e9e4] p-3.5 sm:grid-cols-[13rem_1fr]">
                    {photos[kind] ? (
                      <button type="button" onClick={() => setBig(kind)} aria-label={`Make bigger: ${photoLabel(kind, level)}`} className="overflow-hidden rounded-lg border border-[#e1e9e4] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-600/25"><StoredPhoto base={stored} kind={kind} label={photoLabel(kind, level)} at={photos[kind].at} className="h-32 w-full object-cover" /></button>
                    ) : <span className="grid h-32 place-items-center rounded-lg border border-[#e1e9e4] text-xs text-red-700">No photo</span>}
                    <div className="flex min-w-0 flex-col">
                      <p className="text-sm font-semibold">{photoLabel(kind, level)}</p>
                      <dl className="mt-2 space-y-1 text-sm">{rows.map(([label, value]) => <div key={label} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2"><dt className={ui.muted}>{label}</dt><dd className="font-medium tabular-nums [overflow-wrap:anywhere]">{value || "—"}</dd></div>)}</dl>
                      {kind === "shop" && details.place && <p className="mt-1 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2 text-sm"><span className={ui.muted}>GPS</span><Coordinates place={details.place} /></p>}
                      {status === "WAITING" && <label className="mt-auto flex items-center gap-2.5 pt-3 text-sm"><input type="checkbox" checked={Boolean(same[kind])} onChange={(event) => setSame((current) => ({ ...current, [kind]: event.target.checked }))} className="size-4 accent-emerald-700" /> {tick}</label>}
                    </div>
                  </li>
                ))}
              </ul>
              {(["panBack", "other1", "other2"] as const).some((kind) => photos[kind]) && (
                <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
                  <span className={ui.muted}>Also sent:</span>
                  {(["panBack", "other1", "other2"] as const).filter((kind) => photos[kind]).map((kind) => <button key={kind} type="button" onClick={() => setBig(kind)} className={`${ui.secondary} h-9`}>{photoLabel(kind, level)}</button>)}
                  {details.otherDoc && <span className="font-medium">{details.otherDoc}</span>}
                </div>
              )}
            </Section>
          </div>
          <div className="min-w-0 space-y-5 lg:sticky lg:top-24">
            {!done && (
              <Section title="Level and who they work under">
                <p className="mt-3 text-lg font-semibold tracking-tight">{KIND_LABEL[level]}</p>
                <div className="mt-1"><Chain above={review.above} last={title} /></div>
                {uplineOpen && <div className="mt-3"><Note tone="look">They wrote: “{details.placementNote}”</Note></div>}
                <div className="mt-4 space-y-2">
                  <button type="button" onClick={() => setPlacing("LEVEL")} className={`${ui.secondary} w-full`}>Change level</button>
                  {PARENT_KIND[level] && <button type="button" onClick={() => setPlacing("UPLINE")} className={`${ui.secondary} w-full`}>Change who they work under</button>}
                </div>
              </Section>
            )}
            {!done && (
              <Section title="Your decision">
                <div className="mt-3 space-y-2">
                  {status === "DRAFT" || status === "SENT_BACK" ? <p className={`text-sm ${ui.muted}`}>{status === "DRAFT" ? "They are still filling it in." : `Sent back to them: ${review.sentBack?.reason ?? ""}`} You can decide after they submit it.</p> : (
                    <>
                      {status === "OTP_PENDING" ? <p className="text-sm text-amber-900">First the OTP. Until their number is confirmed, you can look and edit, but not approve.</p>
                        : uplineOpen ? <p className="text-sm text-amber-900">First settle their level and who they work under.</p>
                          : noFirm ? <p className="text-sm text-amber-900">Their firm name is missing, and {aLevel(level)} needs one. Add it with Edit at Basic information.</p>
                          : left > 0 && <p className={`text-sm ${ui.muted}`}>{left} photo{left === 1 ? "" : "s"} still to compare.</p>}
                      <button type="button" disabled={busy || left > 0 || uplineOpen || noFirm || status !== "WAITING"} onClick={() => void approve()} className={`${ui.primary} h-11 w-full`}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Check className="size-4" aria-hidden="true" />} Approve</button>
                      <button type="button" disabled={busy} onClick={() => setSending(true)} className={`${ui.secondary} h-11 w-full`}><Undo2 className="size-4" aria-hidden="true" /> Send back</button>
                    </>
                  )}
                </div>
              </Section>
            )}
            <Section title="What happened" hint="Kept for good, so you can see who did what.">
              <ol className="mt-3 space-y-3 text-sm">{review.history.map((entry, index) => <li key={index}><span className="block [overflow-wrap:anywhere]">{entry.what}</span><span className={`block text-xs ${ui.muted}`}>{entry.by} · {dayTime(entry.at)}</span></li>)}</ol>
            </Section>
          </div>
        </Row>
      </Content>
      {big && <BigPhoto base={stored} kind={big} label={photoLabel(big, level)} at={photos[big]?.at} rows={list.find(({ kind }) => kind === big)?.rows ?? (big === "panBack" ? [["PAN", details.pan]] : [["Document", details.otherDoc || "No name given"]])} onClose={() => setBig(null)} />}
      {editing !== null && <EditPart key={`${editing} ${review.version}`} base={stored} step={editing} first={review} fail={fail} onClose={() => setEditing(null)} onSaved={edited} />}
      {sending && <SendBack onClose={() => setSending(false)} onSend={sendBack} />}
      {placing && <Place key={review.version} review={review} title={title} agents={agents} withLevel={placing === "LEVEL"} onClose={() => setPlacing(null)} onChange={place} />}
    </>
  );
}

function BigPhoto({ base, kind, label, at, rows, onClose }: { base: string; kind: PhotoKind; label: string; at?: string; rows: [string, string][]; onClose: () => void }) {
  const { url, failed, again } = useStoredPhoto(base, kind, at);
  return (
    <Modal open onOpenChange={(open) => !open && onClose()} title={label} description={rows.map(([label, value]) => `${label}: ${value || "—"}`).join(" · ")}>
      {url ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- comes with the sign-in, not from a public address */}
          <img src={url} alt={label} className="w-full rounded-xl border border-[#e1e9e4]" />
          <a href={url} target="_blank" rel="noopener" className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 hover:underline"><ExternalLink className="size-4" aria-hidden="true" /> Open in full size</a>
        </>
      ) : failed ? <button type="button" onClick={again} className={ui.secondary}><RotateCw className="size-4" aria-hidden="true" /> The photo didn&apos;t load. Try again</button>
        : <div className="grid h-64 place-items-center"><Loader2 className="size-6 animate-spin text-emerald-600" aria-label="Loading the photo" /></div>}
    </Modal>
  );
}

function SendBack({ onClose, onSend }: { onClose: () => void; onSend: (step: OnboardingStep, reason: string) => Promise<string> }) {
  const [step, setStep] = useState<OnboardingStep | null>(null);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (step === null) return setProblem("Choose the part to fix");
    if (reason.trim().length < 5) return setProblem("Write what they should do");
    setBusy(true);
    setProblem(await onSend(step, reason.trim()));
    setBusy(false);
  };
  return (
    <Modal open onOpenChange={(open) => !open && onClose()} title="Send back" description="They get an email with your reason. They keep everything they filled in, and are taken to the part you choose.">
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <div role="radiogroup" aria-label="Which part?" className="grid grid-cols-2 gap-2">
          {REASONS.map((one) => <button key={one.step} type="button" role="radio" aria-checked={step === one.step} onClick={() => { setStep(one.step); setReason(one.reason); setProblem(""); }} className={`rounded-xl border px-3 py-2.5 text-sm font-medium ${step === one.step ? "border-emerald-700 bg-emerald-50" : "border-[#d8e3dc] hover:bg-[#f4f8f6]"}`}>{ONBOARDING_STEPS[one.step]}</button>)}
        </div>
        <div><label htmlFor="reason" className={`text-sm font-medium ${MUST}`}>What should they fix?</label><textarea id="reason" value={reason} onChange={(event) => { setReason(event.target.value); setProblem(""); }} rows={3} maxLength={300} className={`${ui.input} mt-1.5 h-auto py-2.5`} /><Problem>{problem}</Problem></div>
        <button type="submit" disabled={busy} className={`${ui.primary} h-11 w-full`}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Send back</button>
      </form>
    </Modal>
  );
}

/** Another person above, or another level, which needs another person above as well. */
function Place({ review, title, agents, withLevel, onClose, onChange }: { review: OnboardingReview; title: string; agents: Agent[]; withLevel: boolean; onClose: () => void; onChange: (level: PartnerKind, to: Agent | undefined) => Promise<string> }) {
  const { kind: current, parentId, details } = review;
  const [level, setLevel] = useState<PartnerKind | null>(withLevel ? null : current);
  const [pickedId, setPicked] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const chain = chainTo(agents, parentId);
  const picked = agents.find((one) => one.id === pickedId);
  const needs = level && PARENT_KIND[level]; // the level above, or none for a super distributor
  // Those in the same part of the network first.
  const near = (one: Agent) => Number(one.parentId !== null && one.parentId === chain.at(-1)?.parentId);
  const uplines = needs ? uplinesFor(agents, needs).sort((a, b) => near(b) - near(a)) : [];
  const alike = picked ? lookalikes(picked, uplines) : [];
  const choose = (to: PartnerKind) => { setLevel(to); setPicked(chain.find((one) => one.kind === PARENT_KIND[to])?.id ?? null); };
  const submit = async () => {
    if (!level) return;
    setBusy(true);
    setProblem(await onChange(level, needs ? picked : undefined));
    setBusy(false);
  };
  return (
    <Modal open onOpenChange={(open) => !open && onClose()} title={withLevel ? "Change level" : "Change who they work under"} description={details.placementNote ? `They wrote: “${details.placementNote}”` : withLevel ? `${title} was added as ${aLevel(current)}. Everything they filled in stays.` : "Pick from the list. Check the place and the number too."}>
      <div className="space-y-4">
        {withLevel && (
          <div role="radiogroup" aria-label="New level" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {PARTNER_KINDS.map((one) => (
              <button key={one} type="button" role="radio" aria-checked={level === one} disabled={one === current} onClick={() => choose(one)} className={`rounded-xl border px-2 py-2.5 text-sm font-medium disabled:opacity-50 ${level === one ? "border-emerald-700 bg-emerald-50" : "border-[#d8e3dc] hover:bg-[#f4f8f6]"}`}>
                {KIND_LABEL[one]}{one === current && <span className="block text-xs font-normal">Now</span>}
              </button>
            ))}
          </div>
        )}
        {level && needs && (
          <div>
            {withLevel && <p className={`mb-2 text-sm font-medium ${MUST}`}>Which {LEVEL_NAME[needs]} do they work under?</p>}
            <div role="radiogroup" aria-label="Works under" className="max-h-64 space-y-2 overflow-y-auto">
              {uplines.map((one) => (
                <button key={one.id} type="button" role="radio" aria-checked={pickedId === one.id} disabled={!withLevel && one.id === parentId} onClick={() => setPicked(one.id)} className={`block w-full rounded-xl border px-3.5 py-2.5 text-left text-sm disabled:opacity-50 ${pickedId === one.id ? "border-emerald-700 bg-emerald-50" : "border-[#d8e3dc] hover:bg-[#f4f8f6]"}`}>
                  <Upline one={one} agents={agents} />{one.id === parentId && <span className="text-xs">They are here now</span>}
                </button>
              ))}
              {!uplines.length && <p className={`text-sm ${ui.muted}`}>There is no approved {LEVEL_NAME[needs]} yet.</p>}
            </div>
          </div>
        )}
        {alike.length > 0 && <Note tone="look">Careful: {alike.map((one) => `${placed(one)} (${last4(one.mobile)})`).join(" and ")} has almost the same name.</Note>}
        {level && (picked || !needs) && <div className="rounded-xl bg-[#f3f6f4] p-3.5"><p className={`mb-1.5 text-xs ${ui.muted}`}>This is where they will be:</p><Chain above={chainTo(agents, needs ? pickedId : null)} last={`${title} (${KIND_LABEL[level]})`} /></div>}
        <Problem>{problem}</Problem>
        <button type="button" disabled={busy || !level || Boolean(needs && !picked)} onClick={() => void submit()} className={`${ui.primary} h-11 w-full`}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} {!withLevel ? "Move them" : level ? `Make them ${aLevel(level)}` : "Choose the new level"}</button>
      </div>
    </Modal>
  );
}
