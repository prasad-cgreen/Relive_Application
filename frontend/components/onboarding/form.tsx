"use client";

// The new partner's form: five short steps, in place of their dashboard until they are approved. Whoever added them can also
// fill it in, from their own dashboard. It is saved while they type, and the OTP from the partner's phone is asked after
// everything is submitted, so nobody is lost when it doesn't arrive. The server checks everything again (services/onboarding.ts).
import {
  aboutKm, BANKS, COARSE_LOCATION, firstOpenStep, IFSC_CODE, isAadhaar, kmBetween, knownBank, hasFirm, aLevel, metres, NEEDED_PHOTOS, ONBOARDING_STEPS, PAN_CODE, panOdd, panSoFar, photoLabel, PIN_CODE, problemsIn,
  refersCustomers, STATES, type OnboardingProblems, type OnboardingStep, type OnboardingView, type PhotoKind,
} from "@relive/shared";
import { ArrowLeft, ArrowRight, CheckCircle2, Clock, Loader2, MapPin, Pencil, RotateCw, Send } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, apiErrorCode, apiErrorDetails, apiMessage, apiRetryAfter } from "../../lib/api";
import { KIND_LABEL, Modal, ui, type Fail } from "../agent-admin-dialogs";
import { day } from "../dashboard-ui";
import { branchesOf, districtsOf, findIfsc, findPin, placesLike, placesOf, type Branch, type Place } from "./lookups";
import { Coordinates, Details, detailsOf, Field, last4, MUST, Note, PhotoField, PickOrType, Problem, SelectField, StoredPhoto, TextField, whoIs } from "./parts";
import { useForm, type Changes, type Chosen, type Form } from "./use-form";

/** SELF: the new partner. HELPER: a distributor, who can't open the photos again. STAFF: the Super Admin. */
export type Who = "SELF" | "HELPER" | "STAFF";
type Shared = { base: string; who: Who; onView: (view: OnboardingView) => void; gone: (error: unknown) => boolean; onDone?: () => void; onSaved?: () => void };
const SIGNED_OUT = new Set(["ONBOARDING_AUTH_REQUIRED", "MERCHANT_AUTH_REQUIRED", "ADMIN_AUTH_REQUIRED"]);
const CHANGED = new Set(["ONBOARDING_CLOSED", "ONBOARDING_NOT_FOUND"]);

/** `fail`: deals with an ended sign-in, and returns the message to show. onDone: closes it (a manager's window). onSaved: something changed that their list shows. */
export function OnboardingForm({ base, who, fail, onDone, onSaved }: { base: string; who: Who; fail: Fail; onDone?: () => void; onSaved?: () => void }) {
  const [view, setView] = useState<OnboardingView | null>(null);
  const [problem, setProblem] = useState("");
  const [sendNow, setSendNow] = useState(false); // submitted here just now, so the OTP goes out at once
  const load = useCallback(() => api.get<OnboardingView>(base).then(({ data }) => { setView(data); setProblem(""); }, (error) => { setView(null); setProblem(fail(error)); }), [base, fail]);
  useEffect(() => { void load(); }, [load]);
  const gone = useCallback((error: unknown) => {
    const code = apiErrorCode(error) ?? "";
    if (SIGNED_OUT.has(code)) { fail(error); return true; }
    if (CHANGED.has(code)) { void load(); return true; }
    return false;
  }, [fail, load]);
  const onView = useCallback((next: OnboardingView) => { setSendNow(next.status === "OTP_PENDING"); setView(next); onSaved?.(); }, [onSaved]);

  if (problem) {
    return (
      <div role="alert" className="p-6 text-center">
        <p className="text-sm">{problem}</p>
        <button type="button" onClick={() => { setProblem(""); void load(); }} className={`${ui.secondary} mt-4`}><RotateCw className="size-4" aria-hidden="true" /> Try again</button>
      </div>
    );
  }
  if (!view) return <div className="grid h-64 place-items-center" aria-busy="true" aria-label="Loading the form"><Loader2 className="size-6 animate-spin text-emerald-600" /></div>;
  const shared = { base, who, onView, gone, onDone, onSaved };
  if (view.status === "OTP_PENDING") return <ConfirmNumber key={view.mobile} view={view} sendNow={sendNow} {...shared} />;
  if (view.status === "WAITING" || view.status === "APPROVED") return <Waiting view={view} who={who} onDone={onDone} again={load} />;
  return <Steps key={view.id + view.status} first={view} {...shared} />;
}

// ─── The OTP, after everything is saved ──────────────────────────────────────

/** Not now is fine too: signing in later confirms it as well, and so does reading the OTP to whoever added them. */
function ConfirmNumber({ view, sendNow, base, who, onView, gone, onDone }: Shared & { view: OnboardingView; sendNow: boolean }) {
  const [sent, setSent] = useState<{ transactionId: string; devOtp?: string } | null>(null);
  const [otp, setOtp] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState<"" | "SEND" | "CHECK">("");
  const [problem, setProblem] = useState("");
  const helping = who !== "SELF";
  const digit4 = last4(view.mobile);

  const send = useCallback(async () => {
    setBusy("SEND");
    setProblem("");
    try {
      const { data } = await api.post<{ transactionId: string; resendAfterSeconds: number; devOtp?: string }>(`${base}/otp`);
      setSent(data);
      setOtp("");
      setSeconds(data.resendAfterSeconds);
    } catch (error) {
      if (gone(error)) return;
      if (apiErrorCode(error) === "RESEND_TOO_SOON") setSeconds(apiRetryAfter(error) ?? 10);
      if (apiErrorCode(error) === "OTP_NOT_NEEDED") return void api.get<OnboardingView>(base).then(({ data }) => onView(data), gone); // confirmed in the meantime, by signing in
      setProblem(apiMessage(error));
    } finally {
      setBusy("");
    }
  }, [base, gone, onView]);
  const started = useRef(false);
  useEffect(() => {
    if (!sendNow || started.current) return;
    started.current = true; // one SMS, however often this runs
    void send();
  }, [sendNow, send]);
  useEffect(() => {
    if (seconds <= 0) return;
    const timer = window.setTimeout(() => setSeconds((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  const check = async () => {
    if (!sent) return;
    if (!/^\d{6}$/.test(otp)) return setProblem("Enter the 6-digit OTP");
    setBusy("CHECK");
    setProblem("");
    try {
      const { data } = await api.post<OnboardingView>(`${base}/otp/verify`, { transactionId: sent.transactionId, otp });
      onView(data);
    } catch (error) {
      if (gone(error)) return;
      setBusy("");
      setOtp("");
      if (["OTP_EXPIRED", "OTP_ATTEMPTS_EXCEEDED", "OTP_ALREADY_USED", "OTP_TRANSACTION_NOT_FOUND"].includes(apiErrorCode(error) ?? "")) setSent(null);
      setProblem(apiMessage(error));
    }
  };

  return (
    <div className="p-5">
      <p role="status" className="flex items-center gap-2 text-sm font-semibold text-emerald-800"><CheckCircle2 className="size-5 shrink-0" aria-hidden="true" /> The details are saved</p>
      <h2 className="mt-3 text-xl font-semibold tracking-tight">Last thing: confirm {helping ? "their" : "your"} number</h2>
      <p className={`mb-5 mt-1 text-sm ${ui.muted}`}>
        {sent ? `We sent an OTP to the number ending ${digit4}.` : `An OTP goes to the number ending ${digit4}.`} {helping ? "Ask them to read it out to you." : "Relive checks your details after this."}
      </p>
      {sent ? (
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void check(); }}>
          <Field label="OTP" value={otp} onChange={(value) => { setOtp(value.replace(/\D/g, "").slice(0, 6)); setProblem(""); }} inputMode="numeric" autoComplete="one-time-code" autoFocus problem={problem} hint={sent.devOtp && `Test mode: the OTP is ${sent.devOtp}.`} />
          <button type="submit" disabled={busy !== ""} className={`${ui.primary} h-11 w-full`}>{busy === "CHECK" && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Confirm</button>
          <p className="text-center text-sm">
            {seconds > 0 ? <span className={ui.muted}>Send again in {seconds} s</span> : <button type="button" disabled={busy !== ""} onClick={() => void send()} className={linkButton}>Send the OTP again</button>}
          </p>
        </form>
      ) : (
        <>
          <button type="button" disabled={busy !== "" || seconds > 0} onClick={() => void send()} className={`${ui.primary} h-11 w-full`}>{busy === "SEND" ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Send className="size-4" aria-hidden="true" />} {seconds > 0 ? `Send the OTP in ${seconds} s` : "Send the OTP"}</button>
          <Problem>{problem}</Problem>
        </>
      )}
      {onDone && <button type="button" onClick={onDone} className={`${ui.secondary} mt-3 h-11 w-full`}>Do this later</button>}
      <p className={`mt-4 text-sm ${ui.muted}`}>{helping ? "Can't do it now? Nothing is lost. They can sign in with this number later, or you tap Enter OTP in your list." : "Can't do it now? Nothing is lost. Sign in with this number later, and the OTP you get then confirms it."}</p>
      {!view.mobileConfirmed && <CorrectNumber ask="No OTP on the phone?" save="Save and send a new OTP" mobile={view.mobile} base={base} gone={gone} onSaved={onView} />}
    </div>
  );
}

/** Only until the number is confirmed: after that it is how they sign in. `first`: saves what is still being typed. */
function CorrectNumber({ ask, save, mobile, base, gone, first, onSaved }: { ask: string; save: string; mobile: string; base: string; gone: Shared["gone"]; first?: () => Promise<boolean>; onSaved: (view: OnboardingView) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  if (typed === null) return <p className={`mt-3 text-sm ${ui.muted}`}>{ask} <button type="button" onClick={() => setTyped(mobile)} className="font-medium text-emerald-700 underline underline-offset-2">Correct the number</button></p>;
  const submit = async () => {
    if (!/^[6-9]\d{9}$/.test(typed)) return setProblem("Enter a 10-digit mobile number");
    if (typed === mobile) return setTyped(null);
    setBusy(true);
    try {
      if (first && !(await first())) return setProblem("This can't be saved now. Check your connection and try again");
      const { data } = await api.put<OnboardingView>(`${base}/mobile`, { mobile: typed });
      setTyped(null);
      onSaved(data);
    } catch (error) {
      if (!gone(error)) setProblem(apiMessage(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="mt-5 space-y-3 border-t border-[#eef3f0] pt-5" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <Field label="The right mobile number" value={typed} onChange={(value) => { setTyped(digits(value, 10)); setProblem(""); }} problem={problem} inputMode="tel" autoComplete="off" />
      <button type="submit" disabled={busy} className={`${ui.secondary} w-full`}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} {save}</button>
    </form>
  );
}

// ─── The steps ───────────────────────────────────────────────────────────────

/** Red messages go away as soon as that answer changes. */
const FIXES: Record<string, string> = { aadhaarLast4: "aadhaar", pinLookup: "pin", ifscLookup: "ifsc" };

/** What is wrong, in red below each answer until it changes. `top`: where to look for the first one. */
function useProblems({ set: save, setPhoto: sendPhoto }: Pick<ReturnType<typeof useForm>, "set" | "setPhoto">, top: React.RefObject<HTMLDivElement | null>) {
  const [problems, setProblems] = useState<OnboardingProblems>({});
  const settled = (keys: string[]) => setProblems((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !keys.includes(key))));
  const set = (changes: Changes) => { save(changes); settled(Object.keys(changes).flatMap((key) => [key, FIXES[key] ?? key])); };
  const setPhoto = async (kind: PhotoKind, photo: Chosen | null) => { const wrong = await sendPhoto(kind, photo); if (!wrong) settled([kind]); return wrong; };
  const show = (found: OnboardingProblems) => {
    setProblems(found);
    window.setTimeout(() => top.current?.querySelector("[role=alert]")?.scrollIntoView({ block: "center" }), 0);
  };
  return { problems, setProblems, set, setPhoto, show };
}

function Steps({ first, base, who, onView, gone, onDone, onSaved }: Shared & { first: OnboardingView }) {
  const saved = useForm(base, first, gone, onSaved);
  const { form, flush, saving, problem: notSaved, replace } = saved;
  const [step, setStep] = useState<OnboardingStep>(() => form.sentBack?.step ?? firstOpenStep(form));
  const [reached, setReached] = useState<OnboardingStep>(() => (form.sentBack ? 4 : firstOpenStep(form)));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const top = useRef<HTMLDivElement>(null);
  const { problems, setProblems, set, setPhoto, show } = useProblems(saved, top);
  const moved = useRef(false);
  const helping = who !== "SELF";
  useEffect(() => { if (moved.current) top.current?.scrollIntoView({ block: "start" }); moved.current = true; }, [step]);

  const go = (to: OnboardingStep) => { setProblems({}); setFailed(""); setStep(to); setReached((now) => Math.max(now, to) as OnboardingStep); };
  /** Runs one thing at a time, and says what went wrong. */
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setFailed("");
    try { await work(); }
    catch (error) { if (!gone(error)) setFailed(apiMessage(error)); }
    finally { setBusy(false); }
  };
  const next = () => {
    const found = problemsIn(step, form);
    if (Object.keys(found).length) return show(found);
    // Someone fixing what was sent back goes straight to the last look.
    const to = (form.sentBack ? 4 : step + 1) as OnboardingStep;
    if (to < 4) { void flush(); return go(to); }
    // The last look shows what is saved, not only what is on this screen.
    void run(async () => {
      if (!(await flush())) return setFailed("This can't be saved now. Check your connection and try again");
      replace((await api.get<OnboardingView>(base)).data);
      go(4);
    });
  };
  const submit = () => {
    const open = firstOpenStep(form);
    if (open < 4) { go(open); return show(problemsIn(open, form)); }
    const found = problemsIn(4, form);
    if (Object.keys(found).length) return show(found);
    void run(async () => {
      if (!(await flush())) return setFailed("This can't be saved now. Check your connection and try again");
      try {
        onView((await api.post<OnboardingView>(`${base}/submit`, { consent: true })).data);
      } catch (error) {
        const missing = apiErrorCode(error) === "ONBOARDING_INCOMPLETE" ? apiErrorDetails(error) as { step: OnboardingStep; problems: OnboardingProblems } | undefined : undefined;
        if (!missing) throw error;
        replace((await api.get<OnboardingView>(base)).data);
        go(missing.step);
        show(missing.problems);
      }
    });
  };
  const body: Body = { form, problems, set, setPhoto, stored: who === "HELPER" ? null : base };

  return (
    <div ref={top} className="scroll-mt-20">
      <div className="border-b border-[#eef3f0] p-5 pb-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-xl font-semibold tracking-tight">{ONBOARDING_STEPS[step]}</h2>
          <p className={`text-xs ${ui.muted}`}>Step {step + 1} of 5</p>
        </div>
        <ol className="mt-3 flex gap-1.5" aria-label="Steps">
          {ONBOARDING_STEPS.map((name, index) => (
            <li key={name} className="flex-1">
              <button type="button" disabled={index > reached || busy} onClick={() => go(index as OnboardingStep)} aria-label={name} aria-current={index === step ? "step" : undefined} className="block w-full py-1.5">
                <span className={`block h-1.5 rounded-full ${index === step ? "bg-emerald-600" : index <= reached ? "bg-emerald-200" : "bg-[#e6eeea]"}`} />
              </button>
            </li>
          ))}
        </ol>
      </div>
      <div className="space-y-5 p-5">
        {!helping && step === 0 && !form.sentBack && <p className={`text-sm ${ui.muted}`}><strong className="block text-base text-[#0c1a13]">Welcome to Relive</strong>Fill in these 5 steps, then confirm your number with an OTP. Your dashboard opens after Relive has approved you.</p>}
        {form.sentBack && <Note tone="look"><strong>Relive sent this back.</strong> {form.sentBack.reason}{form.sentBack.step !== step && step !== 4 && <button type="button" onClick={() => go(form.sentBack!.step)} className="ml-1 font-semibold underline">Go there</button>}</Note>}
        {helping && step === 0 && <Note tone="good">You are filling this in for them. At the end they check everything, and an OTP goes to their phone.</Note>}
        {helping && step === 4 && <Note tone="look"><strong>Now hand them the phone.</strong> They read everything and tick the box at the bottom.</Note>}
        {step < 4 && <p className={`text-xs ${ui.muted}`}><span className="font-semibold text-red-600">*</span> has to be filled in</p>}
        {step === 0 && <BasicInformation {...body} correct={!form.mobileConfirmed && <CorrectNumber ask="Is it wrong?" save="Save this number" mobile={form.mobile} base={base} gone={gone} first={flush} onSaved={(view) => { replace(view); onSaved?.(); }} />} />}
        {step === 1 && <AreaOfOperations {...body} />}
        {step === 2 && <Kyc {...body} />}
        {step === 3 && <BankDetails {...body} />}
        {step === 4 && <CheckAll {...body} go={go} />}
        <Problem>{failed}</Problem>
        <button type="button" disabled={busy} onClick={step === 4 ? submit : next} className={`${ui.primary} h-12 w-full text-base`}>
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          {step === 4 ? <>{!busy && <Send className="size-4" aria-hidden="true" />} Save and submit</> : <>{form.sentBack ? "Save and check" : `Next: ${ONBOARDING_STEPS[step + 1]}`} <ArrowRight className="size-4" aria-hidden="true" /></>}
        </button>
        <div className="flex items-center justify-between gap-3">
          {step > 0 ? <button type="button" disabled={busy} onClick={() => go((step - 1) as OnboardingStep)} className={`inline-flex items-center gap-1.5 text-sm font-medium ${ui.muted} hover:text-[#0c1a13]`}><ArrowLeft className="size-4" aria-hidden="true" /> Back</button> : <span />}
          {saving === "FAILED" ? <span role="alert" className="text-right text-xs text-red-700">Not saved yet. {notSaved} <button type="button" onClick={() => void flush()} className="font-semibold underline">Try again</button></span>
            : saving === "SAVING" ? <span className={`text-xs ${ui.muted}`}>Saving…</span>
              : onDone ? <button type="button" onClick={onDone} className={`text-sm font-medium ${ui.muted} hover:text-[#0c1a13]`}>Saved. Finish later</button> : <span className={`text-xs ${ui.muted}`}>Saved. You can finish later.</span>}
        </div>
      </div>
    </div>
  );
}

/** stored: where photos that were added earlier can be seen, or null for a distributor. */
type Body = { editing?: boolean; form: Form; problems: OnboardingProblems; set: (changes: Changes) => void; setPhoto: (kind: PhotoKind, photo: Chosen | null) => Promise<string | null>; stored: string | null };

/** Two answers as big buttons. */
function YesNo({ label, yes, no, value, onChange }: { label: string; yes: string; no: string; value: boolean | null; onChange: (yes: boolean) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="mt-3 grid grid-cols-2 gap-2">
      {[true, false].map((answer) => (
        <button
          key={String(answer)} type="button" role="radio" aria-checked={value === answer} onClick={() => onChange(answer)}
          className={`rounded-xl border px-3 py-2.5 text-sm font-medium transition ${value === answer ? (answer ? "border-emerald-700 bg-emerald-700 text-white" : "border-amber-600 bg-amber-50 text-amber-950") : "border-[#d8e3dc] bg-white hover:bg-[#f4f8f6]"}`}
        >
          {answer ? yes : no}
        </button>
      ))}
    </div>
  );
}

const photoField = (kind: PhotoKind, { form, problems, setPhoto, stored }: Body) => <PhotoField key={kind} kind={kind} level={form.kind} photo={form.photos[kind]} stored={stored} problem={problems[kind]} onChange={(photo) => setPhoto(kind, photo)} />;
const digits = (value: string, most: number) => value.replace(/\D/g, "").slice(0, most);
const Finding = ({ children }: { children: string }) => <p role="status" className={`-mt-3 flex items-center gap-2 text-xs ${ui.muted}`}><Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> {children}</p>;
const linkButton = "text-[13px] font-medium text-emerald-700 underline underline-offset-2";

// ─── 1. Basic information ────────────────────────────────────────────────────

/** editing: the Super Admin puts something right. The level and who they work under have their own window. */
function BasicInformation({ form, problems, set, correct, editing }: Body & { correct: React.ReactNode }) {
  const upline = form.above.at(-1);
  const same = form.whatsapp === form.mobile;
  return (
    <>
      <div className="grid grid-cols-2 gap-3"><Field label="Date" value={day(form.createdAt)} filled /><Field label="Onboarding type" value={KIND_LABEL[form.kind]} filled /></div>
      {!editing && <section className={`space-y-4 rounded-xl border p-4 ${problems.placement ? "border-red-300" : "border-[#d8e3dc]"}`}>
        {form.above.map((one) => <Field key={one.kind} label={`${KIND_LABEL[one.kind]} name`} value={[one.name, one.city].filter(Boolean).join(", ")} hint={`${one.person ? `${one.person}, ` : ""}number ending ${one.mobileLast4}`} filled />)}
        <div>
          <p className={`text-sm ${MUST}`}>You will be <strong>{aLevel(form.kind)}</strong>{upline ? <> under <strong>{[upline.name, upline.city].filter(Boolean).join(", ")}</strong></> : ", directly under Relive"}.</p>
          <YesNo label="Is this right?" yes="Yes, that's right" no="No, that's wrong" value={form.placement === null ? null : form.placement === "RIGHT"} onChange={(yes) => set({ placement: yes ? "RIGHT" : "WRONG", ...(yes && { placementNote: "" }) })} />
          <Problem>{problems.placement}</Problem>
        </div>
        {form.placement === "WRONG" && <Field must label="What should it be?" value={form.placementNote} onChange={(placementNote) => set({ placementNote })} problem={problems.placementNote} placeholder="For example: CSP under Patil Traders, Thane" maxLength={120} hint="Your level, and who you work under. You can carry on: Relive corrects it before approving you." />}
      </section>}
      <Field must label={`${KIND_LABEL[form.kind]} name`} value={form.name} onChange={(name) => set({ name })} problem={problems.name} autoComplete="name" maxLength={80} hint="Your full name, as on your PAN card." />
      {hasFirm(form.kind) && <Field must label="Firm name" value={form.firm} onChange={(firm) => set({ firm })} problem={problems.firm} maxLength={80} hint="As on the shop's or office's name board." />}
      <div>
        <Field label="Mobile no." value={form.mobile} filled hint={form.mobileConfirmed ? "Confirmed with the OTP." : "The OTP goes to this number after you submit, so check each digit."} />
        {correct}
      </div>
      <div>
        <label className="mb-3 flex items-center gap-2.5 text-sm"><input type="checkbox" checked={same} onChange={(event) => set({ whatsapp: event.target.checked ? form.mobile : "" })} className="size-4 accent-emerald-700" /> My WhatsApp is on this same number</label>
        <Field must label="WhatsApp no." value={form.whatsapp} filled={same} onChange={(value) => set({ whatsapp: digits(value, 10) })} problem={problems.whatsapp} inputMode="tel" />
      </div>
      <Field must label="Email ID" type="email" value={form.email} onChange={(email) => set({ email: email.trim() })} problem={problems.email} maxLength={120} autoComplete="email" placeholder="name@example.com" hint="Relive writes to this address when you are approved." />
    </>
  );
}

// ─── 2. Area of operations ───────────────────────────────────────────────────

const inOrder = (names: string[]) => [...new Set(names)].filter(Boolean).sort((a, b) => a.localeCompare(b));
/** A list for these answers ("" while they aren't chosen yet). list: null when it couldn't be loaded. */
function useList<T>(ask: (...of: string[]) => Promise<T[]>, of: string) {
  const [loaded, setLoaded] = useState<{ of: string; list: T[] | null } | null>(null);
  useEffect(() => {
    if (!of) return;
    let here = true;
    ask(...of.split("|")).then((list) => here && setLoaded({ of, list }), () => here && setLoaded({ of, list: null }));
    return () => { here = false; };
  }, [ask, of]);
  return of && loaded?.of === of ? loaded : null;
}

/** Both ways: the PIN code fills in the place, or choosing the place fills in the PIN code. */
function AreaOfOperations(body: Body) {
  const { form, problems, set } = body;
  const { pin, place } = form;
  const shop = hasFirm(form.kind); // an agent has no shop
  const [offices, setOffices] = useState<Place[]>([]);
  const [same, setSame] = useState(form.address !== "" && form.shopAddress === form.address);
  const [locating, setLocating] = useState(false);
  const [blocked, setBlocked] = useState("");
  const latest = useRef(pin);
  useEffect(() => { if (PIN_CODE.test(pin)) findPin(pin).then(({ places }) => setOffices(places), () => undefined); }, [pin]);
  const cities = inOrder(offices.filter((one) => one.pin === pin).map((one) => one.name));
  const byHand = form.pinLookup === "OFFLINE";
  // Choosing the place: as long as there is no PIN code, or when that is how it was found.
  const [choosing, setChoosing] = useState(false);
  const unknown = form.pinLookup === "MISSING"; // our lists don't have this PIN code: it stays, and the place is chosen by hand
  const byPlace = !byHand && (pin === "" || choosing || unknown);
  const locked = !byHand && !byPlace;
  // The district's talukas, to choose from: the lists don't have one for the newest PIN codes.
  const [noTaluka, setNoTaluka] = useState(form.pinLookup === "FOUND" && !form.taluka);
  const districts = useList(districtsOf, byPlace ? form.state : "");
  const places = useList(placesOf, (byPlace || noTaluka) && form.state && form.district ? `${form.state}|${form.district}` : "");
  const inDistrict = places?.list ?? [];
  const inTaluka = form.taluka ? inDistrict.filter((one) => !one.taluka || one.taluka === form.taluka) : [];
  const pinsOf = (city: string) => inOrder(inTaluka.filter((one) => one.name === city).map((one) => one.pin));
  const pins = pinsOf(form.city);

  const listPin = unknown && pins.length === 1 ? pins[0]! : ""; // the lists know this place, with another PIN code
  // Typed, and not one of the places in this taluka: perhaps it is in the next one, or spelled a little differently.
  const alike = byPlace && !pin && form.city && !pins.length ? placesLike(inDistrict, form) : [];
  const ownCity = useRef(""); // a place that no list has, kept while its PIN code is typed

  const cleared = { pin: "", pinLookup: null, pinSpot: null } as const;
  const measureFrom = (next: string) => void findPin(next).then(({ spot }) => { if (latest.current === next) set({ pinSpot: spot }); }, () => undefined);
  const choosePin = async (next: string) => {
    latest.current = next;
    if (byPlace && !unknown) ownCity.current = pins.length ? "" : form.city;
    if (!next) ownCity.current = "";
    setChoosing(false);
    setNoTaluka(false);
    set({ ...cleared, pin: next, state: "", district: "", taluka: "", city: "" });
    if (!PIN_CODE.test(next)) return;
    const answer = await findPin(next).catch(() => null);
    if (latest.current !== next) return; // typed on in the meantime
    if (!answer) return set({ pinLookup: "OFFLINE" });
    const { lookup, state, district, places: found, spot } = answer;
    if (lookup === "MISSING") return set({ pinLookup: "MISSING", state, district });
    const taluka = found[0]?.taluka ?? "";
    setNoTaluka(!taluka);
    set({ pinLookup: "FOUND", pinSpot: spot, state, district, taluka, city: ownCity.current || (found.length === 1 ? found[0]!.name : "") });
  };
  const choosePlace = (chosen: Partial<Pick<Form, "state" | "district" | "taluka" | "city">>) => {
    if (unknown) return set(chosen);
    latest.current = "";
    setChoosing(true);
    set({ ...cleared, ...chosen });
  };
  const takePin = (next: string) => { latest.current = next; set({ pin: next, pinLookup: "FOUND" }); measureFrom(next); };
  const pickAlike = (one: Place) => { choosePlace({ taluka: one.taluka || form.taluka, city: one.name }); takePin(one.pin); };
  const chooseCity = (city: string) => {
    choosePlace({ city });
    if (unknown) return;
    const found = pinsOf(city);
    if (found.length === 1) takePin(found[0]!);
  };
  const locate = () => {
    if (!navigator.geolocation) return setBlocked("This browser can't give a location. Open the form in Chrome or Safari.");
    setBlocked("");
    setLocating(true);
    // Precise first. Indoors that can take too long, and then the phone's normal location is better than none.
    const ask = (precise: boolean) => navigator.geolocation.getCurrentPosition(
      ({ coords, timestamp }) => { setLocating(false); set({ place: { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy, at: new Date(timestamp).toISOString() } }); },
      (error) => {
        const denied = error.code === error.PERMISSION_DENIED;
        if (precise && !denied) return ask(false);
        setLocating(false);
        setBlocked(denied ? "Location is blocked. Allow it for this website in your browser's settings, then try again." : "No location yet. Switch on Location on this phone, go outside and try again.");
      },
      { enableHighAccuracy: precise, timeout: 20_000, maximumAge: 0 },
    );
    ask(true);
  };
  const km = place && form.pinSpot ? kmBetween(form.pinSpot, place) : null;

  return (
    <>
      {byPlace && !unknown && pins.length > 1
        ? <SelectField must label="Pincode" value={pin} options={pins} onChange={(next) => (next ? takePin(next) : choosePlace({}))} problem={problems.pin} hint="This place has more than one PIN code. Choose yours." />
        : <Field must label="Pincode" value={pin} onChange={(value) => void choosePin(digits(value, 6))} problem={problems.pin} inputMode="numeric" autoComplete="postal-code" hint={byHand ? "The PIN code list can't be reached now. Fill in the rest by hand." : pin ? undefined : "Fills in the place below. Don't know it? Choose the place, and the PIN code fills in."} />}
      {unknown && <Note tone="look">{listPin ? <>In our lists, {form.city} has PIN code <strong>{listPin}</strong>. <button type="button" onClick={() => { setChoosing(true); takePin(listPin); }} className="font-semibold underline">Use {listPin}</button></> : <>This PIN code isn&apos;t in our lists, so check each digit. If it is right, check the state and district, choose the rest of the place below and carry on.</>}</Note>}
      {PIN_CODE.test(pin) && !form.pinLookup && <Finding>Looking up the PIN code…</Finding>}
      {locked && <button type="button" onClick={() => void choosePin("")} className={`${linkButton} -mt-2 block`}>Clear, and choose the place instead</button>}
      <div className="grid gap-5 sm:grid-cols-2 sm:gap-3">
        {locked ? <Field must label="State" value={form.state} filled placeholder="From the PIN code" problem={problems.state} /> : <SelectField must label="State" value={form.state} options={Object.keys(STATES)} onChange={(state) => (byHand ? set({ state }) : choosePlace({ state, district: "", taluka: "", city: "" }))} problem={problems.state} />}
        {byPlace ? (
          <>
            <SelectField must label="District" value={form.district} options={districts?.list ?? []} disabled={!districts?.list} onChange={(district) => choosePlace({ district, taluka: "", city: "" })} problem={problems.district} />
            <PickOrType key={`taluka of ${form.district}`} must label="Taluka" value={form.taluka} options={inOrder(inDistrict.map((one) => one.taluka))} disabled={!form.district} onChange={(taluka) => choosePlace({ taluka, city: "" })} problem={problems.taluka} />
            <PickOrType key={`city of ${form.district} ${form.taluka}`} must label="City / village" value={form.city} options={inOrder(inTaluka.map((one) => one.name))} disabled={!form.taluka} onChange={chooseCity} problem={problems.city} />
          </>
        ) : (
          <>
            <Field must label="District" value={form.district} filled={locked} onChange={(district) => set({ district })} maxLength={80} placeholder={byHand ? undefined : "From the PIN code"} problem={problems.district} />
            {noTaluka ? <PickOrType must key={`taluka for ${pin}`} label="Taluka" value={form.taluka} options={inOrder(inDistrict.map((one) => one.taluka))} onChange={(taluka) => set({ taluka })} problem={problems.taluka} hint={places ? "Not in the PIN code lists. Choose yours." : "Loading the talukas of this district…"} /> : <Field must label="Taluka" value={form.taluka} filled={form.pinLookup !== "FOUND" && !byHand} onChange={(taluka) => set({ taluka })} maxLength={80} placeholder={form.pinLookup || byHand ? undefined : "From the PIN code"} problem={problems.taluka} />}
            <PickOrType key={pin} must label="City / village" value={form.city} options={cities} onChange={(city) => { const taluka = offices.find((one) => one.pin === pin && one.name === city)?.taluka; set({ city, ...(taluka && { taluka }) }); }} problem={problems.city} />
          </>
        )}
      </div>
      {byPlace && ((form.state && !districts) || (form.district && !places)) && <Finding>Loading the places…</Finding>}
      {byPlace && (districts?.list === null || places?.list === null) && <Problem>The list of places can&apos;t be reached now. Type the PIN code instead</Problem>}
      {alike.length > 0 && (
        <section aria-label="Places with this name" className="space-y-2">
          <p className="text-sm font-medium">Is it one of these?</p>
          <Results empty="" items={alike.map((one) => ({ key: `${one.pin} ${one.taluka} ${one.name}`, title: `${one.name}, ${one.pin}`, text: [one.taluka, form.district].filter(Boolean).join(", "), pick: () => pickAlike(one) }))} />
        </section>
      )}
      {byPlace && form.city.trim().length > 2 && !pin && places?.list && !pins.length && !alike.length && <Note tone="look">We can&apos;t find a place with this name in {form.district}. Type its PIN code above, and the name stays.</Note>}
      <TextField must label="Full address" value={form.address} onChange={(address) => set({ address, ...(same && { shopAddress: address }) })} problem={problems.address} hint="Your home address, as on your Aadhaar." />
      <div>
        <label className="mb-3 flex items-center gap-2.5 text-sm"><input type="checkbox" checked={same} onChange={(event) => { setSame(event.target.checked); set({ shopAddress: event.target.checked ? form.address : "" }); }} className="size-4 accent-emerald-700" /> {shop ? "The shop is at this same address" : "I work from this same address"}</label>
        {!same && <TextField must label={shop ? "Shop address" : "Work address"} value={form.shopAddress} onChange={(shopAddress) => set({ shopAddress })} problem={problems.shopAddress} />}
      </div>
      {/* The selfie is taken where they work, so that is the moment to ask for the location too. */}
      <PhotoField kind="shop" level={form.kind} photo={form.photos.shop} stored={body.stored} problem={problems.shop} onChange={(photo) => { if (photo && !place && !locating) locate(); return body.setPhoto("shop", photo); }} />
      <fieldset className={`rounded-xl border p-3 ${problems.place || blocked ? "border-red-300" : "border-[#d8e3dc]"}`}>
        <legend className={`px-1 text-sm font-medium ${MUST}`}>GPS location</legend>
        <div className="grid grid-cols-2 gap-3"><Field label="Latitude" value={place ? place.lat.toFixed(6) : ""} filled placeholder="Not saved yet" /><Field label="Longitude" value={place ? place.lng.toFixed(6) : ""} filled placeholder="Not saved yet" /></div>
        <button type="button" onClick={locate} disabled={locating} className={`${ui.secondary} mt-3 w-full`}>{locating ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <MapPin className="size-4" aria-hidden="true" />} {locating ? "Getting the location…" : place ? "Get the location again" : "Get the location"}</button>
        {place ? (
          <div className="mt-3 space-y-2">
            <p className="text-sm"><Coordinates place={place} /></p>
            {place.accuracy > COARSE_LOCATION && <Note tone="look">Only accurate to about {metres(place.accuracy)}. Computers often can&apos;t do better. On a phone, switch on precise location and stand outside.</Note>}
            {km !== null && <Note tone={km <= 10 ? "good" : "look"}>{km <= 10 ? `${aboutKm(km)} from the middle of PIN ${pin}. That fits.` : `About ${km} km from PIN ${pin}. Do this again when you are ${shop ? "at the shop" : "where you work"}.`}</Note>}
          </div>
        ) : <p className={`mt-2 text-xs ${ui.muted}`}>Do this {shop ? "while standing at the shop" : "at the place where you work"}. The numbers can&apos;t be typed.</p>}
        <Problem>{blocked || problems.place}</Problem>
      </fieldset>
    </>
  );
}

function Results({ items, empty }: { items: { key: string; title: string; text: string; pick: () => void }[]; empty: string }) {
  if (!items.length) return <p role="status" className={`text-sm ${ui.muted}`}>{empty}</p>;
  return (
    <ul className="max-h-60 space-y-1.5 overflow-y-auto">
      {items.map((one) => <li key={one.key}><button type="button" onClick={one.pick} className="block w-full rounded-lg border border-[#d8e3dc] bg-white px-3 py-2 text-left text-sm hover:border-emerald-600"><span className="block font-medium">{one.title}</span><span className={`block text-xs ${ui.muted}`}>{one.text}</span></button></li>)}
    </ul>
  );
}

// ─── 3. User KYC ─────────────────────────────────────────────────────────────

const PAN_LOOKS = "A PAN has 5 letters, 4 digits and 1 letter, like ABCDE1234F";
function Kyc(body: Body) {
  const { form, problems, set } = body;
  // The whole number stays here on the screen. Only its last 4 digits are sent, once the number is right.
  const [aadhaar, setAadhaar] = useState("");
  const wrong = aadhaar.length === 12 && !isAadhaar(aadhaar);
  const odd = panOdd(form.pan, form.name);
  return (
    <>
      <Field
        must label="Aadhaar number" value={aadhaar.replace(/(\d{4})(?=\d)/g, "$1 ")} onChange={(value) => { const next = digits(value, 12); setAadhaar(next); set({ aadhaarLast4: isAadhaar(next) ? last4(next) : "" }); }}
        problem={wrong ? "This isn't a correct Aadhaar number. Check each digit" : problems.aadhaar}
        inputMode="numeric" autoComplete="off" placeholder={!aadhaar && form.aadhaarLast4 ? `XXXX XXXX ${form.aadhaarLast4}, already checked` : "12 digits"}
        hint="Checked for typing mistakes on this phone. Relive only gets the last 4 digits."
      />
      {(["aadhaarFront", "aadhaarBack"] as const).map((kind) => photoField(kind, body))}
      <Field
        must label="PAN number" value={form.pan} onChange={(value) => set({ pan: value.replace(/[^A-Z0-9]/g, "").slice(0, 10) })} problem={problems.pan ?? (panSoFar(form.pan) ? undefined : PAN_LOOKS)} autoComplete="off" spellCheck={false}
        placeholder="ABCDE1234F" className="tracking-wider placeholder:tracking-normal" hint="5 letters, 4 digits, 1 letter."
      />
      {PAN_CODE.test(form.pan) && !problems.pan && (odd ? <Note tone="look">{odd}. Check the PAN and your name.</Note> : <Note tone="good">This PAN is written correctly{form.name ? " and fits your name" : ""}. Relive compares your name with the photo of the card.</Note>)}
      {PAN_CODE.test(form.pan) && form.panUsed && <Note tone="look">This PAN is already used by another partner. You can carry on, but Relive will check it before approving.</Note>}
      {(["panFront", "panBack"] as const).map((kind) => photoField(kind, body))}
      <Field label="Other document name / number (optional)" value={form.otherDoc} onChange={(otherDoc) => set({ otherDoc })} maxLength={80} />
      {(["other1", "other2"] as const).map((kind) => photoField(kind, body))}
    </>
  );
}

// ─── 4. Bank details ─────────────────────────────────────────────────────────

const hidden = { WebkitTextSecurity: "disc" } as React.CSSProperties; // dots like a password, without the browser offering to save it
function BankDetails(body: Body) {
  const { form, problems, set } = body;
  const latest = useRef(form.ifsc);
  const [words, setWords] = useState("");
  const found = form.ifscLookup === "FOUND";
  // The branches show while the name or city is typed. A long number is never sent: it could be the account number, typed in
  // the wrong box.
  const [answer, setAnswer] = useState<{ asked: string; total: number; list: Branch[] | null } | null>(null);
  const search = words.trim().length < 2 ? "" : words.trim().replaceAll("|", " ");
  const isNumber = /\d{5}/.test(words.replace(/\s/g, ""));
  const asked = !found && form.ifscLookup !== "OFFLINE" && form.bank && form.bankState && search && !isNumber ? [form.bank, form.bankState, search].join("|") : "";
  useEffect(() => {
    if (!asked) return;
    const [bank, state, text] = asked.split("|") as [string, string, string];
    let here = true;
    const timer = window.setTimeout(() => branchesOf(bank, state, text).then((one) => here && setAnswer({ asked, ...one }), () => here && setAnswer({ asked, total: 0, list: null })), 400);
    return () => { here = false; window.clearTimeout(timer); };
  }, [asked]);
  const branches = asked && answer?.asked === asked ? answer : null;
  /** Most accounts are in the state where the partner works. */
  const chooseBank = (bank: string) => set({ bank, ...(knownBank(bank).bankType && { bankType: knownBank(bank).bankType }), ...(!form.bankState && { bankState: form.state }) });

  const fill = ({ bank, bankType, branch, state }: Branch) => set({ ifscLookup: "FOUND", bank, bankType, bankState: state, branch });
  const chooseIfsc = async (next: string) => {
    latest.current = next;
    // Only what the IFSC had filled in goes away; what was picked to find a branch stays.
    set({ ifsc: next, ifscLookup: null, ...(found && { bankType: "", bank: "", bankState: "", branch: "" }) });
    if (!IFSC_CODE.test(next)) return;
    const looked = await findIfsc(next).catch(() => ({ lookup: "OFFLINE" as const, branch: null }));
    if (latest.current !== next) return; // typed on in the meantime
    if (looked.branch) fill(looked.branch);
    else set({ ifscLookup: looked.lookup });
  };
  const pick = (one: Branch) => { latest.current = one.ifsc; setWords(""); set({ ifsc: one.ifsc }); fill(one); };

  return (
    <>
      <p className={`text-sm ${ui.muted}`}>Your commission is paid here, so copy the numbers from your passbook, not from memory.</p>
      <Field must label="IFSC code" value={form.ifsc} onChange={(value) => void chooseIfsc(value.replace(/[^A-Z0-9]/g, "").slice(0, 11))} problem={form.ifscLookup === "MISSING" ? "There is no such IFSC. Check it against the passbook" : problems.ifsc} autoComplete="off" spellCheck={false} placeholder="ABCD0123456" className="tracking-wider placeholder:tracking-normal" hint={form.ifscLookup === "OFFLINE" ? "This IFSC can't be looked up now. Fill in the rest by hand." : "Fills in the bank and branch. Don't know it? Choose your bank and branch below."} />
      {IFSC_CODE.test(form.ifsc) && !form.ifscLookup && <Finding>Looking up the IFSC…</Finding>}
      <SelectField must label="Bank type" value={form.bankType} options={Object.keys(BANKS)} locked={found && knownBank(form.bank).bankType !== ""} onChange={(bankType) => set({ bankType, ...(!found && { bank: "" }) })} problem={problems.bankType} />
      {found ? <Field must label="Bank name" value={form.bank} filled /> : <PickOrType key={form.bankType} must label="Bank name" value={form.bank} options={BANKS[form.bankType] ?? Object.values(BANKS).flat()} onChange={chooseBank} problem={problems.bank} />}
      <SelectField must label="Bank branch state" value={form.bankState} options={Object.keys(STATES)} locked={found && form.bankState !== ""} onChange={(bankState) => set({ bankState })} problem={problems.bankState} />
      {found ? <Field must label="Bank branch name" value={form.branch} filled={form.branch !== ""} onChange={(branch) => set({ branch })} maxLength={160} problem={problems.branch} /> : form.ifscLookup === "OFFLINE" ? <Field must label="Bank branch name" value={form.branch} onChange={(branch) => set({ branch })} maxLength={160} problem={problems.branch} /> : (
        <div className="space-y-3">
          <Field must label="Bank branch name" type="search" value={words} onChange={setWords} problem={isNumber ? "Type the branch or city here, not a number" : problems.branch} hint={form.bank && form.bankState ? "Start typing the branch or city, and the matching branches show here." : "Choose the bank and its state first."} />
          {asked && !branches && <Finding>Loading the branches…</Finding>}
          {branches && !branches.list && <Problem>The branches can&apos;t be loaded now. Type the IFSC from the passbook instead</Problem>}
          {branches?.list && <Results empty="No branch found. Try the city, or type the IFSC from the passbook." items={branches.list.map((one) => ({ key: one.ifsc, title: one.branch, text: `${one.city}, ${one.ifsc}`, pick: () => pick(one) }))} />}
          {branches?.list && branches.total > branches.list.length && <p className={`text-xs ${ui.muted}`}>Showing {branches.list.length} of {branches.total.toLocaleString("en-IN")} branches. Type more of the name to find yours.</p>}
        </div>
      )}
      {/* A new number has to be typed twice again. */}
      <Field must label="Account number" value={form.account} onChange={(value) => set({ account: digits(value, 18), ...(form.accountAgain === form.account && { accountAgain: "" }) })} problem={problems.account} inputMode="numeric" autoComplete="off" />
      {/* Pasting would repeat the same mistake. */}
      <Field must label="Re-enter bank account no." value={form.accountAgain} onChange={(value) => set({ accountAgain: digits(value, 18) })} onPaste={(event) => event.preventDefault()} style={hidden} problem={problems.accountAgain} inputMode="numeric" autoComplete="off" hint={form.accountAgain && form.accountAgain === form.account ? "Both are the same." : "Type it again from the passbook. Pasting is switched off here."} />
      {form.accountUsed && <Note tone="look">This account is already used by another partner. You can carry on, but Relive will check it before approving.</Note>}
      {photoField("bankProof", body)}
    </>
  );
}

// ─── 5. One last look ────────────────────────────────────────────────────────

function CheckAll({ form, problems, set, stored, go }: Body & { go: (step: OnboardingStep) => void }) {
  const kindsIn = (step: OnboardingStep): PhotoKind[] => [...NEEDED_PHOTOS[step], ...(step === 2 ? (["other1", "other2"] as const).filter((kind) => form.photos[kind]) : [])];
  const small = "h-14 w-20 rounded-lg border border-[#e1e9e4] object-cover";
  const picture = (kind: PhotoKind) => {
    const photo = form.photos[kind];
    const label = photoLabel(kind, form.kind);
    if (!photo) return <span key={kind} className="text-xs text-red-700">{label}: missing</span>;
    // eslint-disable-next-line @next/next/no-img-element -- a photo from this device
    if (photo.url) return <img key={kind} src={photo.url} alt={label} title={label} className={small} />;
    return stored ? <StoredPhoto key={kind} base={stored} kind={kind} label={label} className={small} /> : <span key={kind} className="inline-flex items-center gap-1 text-xs text-emerald-800"><CheckCircle2 className="size-3.5" aria-hidden="true" /> {label}</span>;
  };
  return (
    <>
      <p className={`text-sm ${ui.muted}`}>Read each line once. A mistake is easy to fix now, and slow to fix later.</p>
      {detailsOf(form).map(({ step, rows }) => (
        <section key={step} aria-label={ONBOARDING_STEPS[step]} className="rounded-xl border border-[#d8e3dc] p-4">
          <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">{ONBOARDING_STEPS[step]}</h3><button type="button" onClick={() => go(step)} aria-label={`Change: ${ONBOARDING_STEPS[step]}`} className="inline-flex items-center gap-1 text-[13px] font-medium text-emerald-700 hover:underline"><Pencil className="size-3.5" aria-hidden="true" /> Change</button></div>
          <Details rows={rows} />
          {kindsIn(step).length > 0 && <div className="mt-3 flex flex-wrap items-center gap-2">{kindsIn(step).map(picture)}</div>}
        </section>
      ))}
      <div>
        <label className="flex items-start gap-2.5 text-sm"><input type="checkbox" checked={form.consent} onChange={(event) => set({ consent: event.target.checked })} className="mt-0.5 size-4 shrink-0 accent-emerald-700" /> <span className={MUST}>These details are mine and correct. Relive may keep them, with the photos of my documents, to check who I am and pay my commission.</span></label>
        <Problem>{problems.consent}</Problem>
      </div>
    </>
  );
}

// ─── The Super Admin puts something right ─────────────────────────────────────

/** One part of the form, whatever its status, also after the approval. Nothing changes before Save. */
export function EditPart({ base, step, first, fail, onClose, onSaved }: { base: string; step: 0 | 1 | 2 | 3; first: OnboardingView; fail: Fail; onClose: () => void; onSaved: () => void }) {
  const gone = useCallback((error: unknown) => { if (!SIGNED_OUT.has(apiErrorCode(error) ?? "")) return false; fail(error); return true; }, [fail]);
  const saved = useForm(base, first, gone, undefined, true);
  const { form, changed, saveAll } = saved;
  const top = useRef<HTMLDivElement>(null);
  const { problems, set, setPhoto, show } = useProblems(saved, top);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [leaving, setLeaving] = useState(false);
  const open = first.status === "DRAFT" || first.status === "SENT_BACK"; // still being filled in, so it needn't be complete
  const save = async () => {
    const found = open ? {} : problemsIn(step, form);
    if (Object.keys(found).length) return show(found);
    setBusy(true);
    const wrong = await saveAll();
    setBusy(false);
    if (wrong === null) onSaved(); else setFailed(wrong);
  };
  const close = () => (changed ? setLeaving(true) : onClose());
  const body: Body = { editing: true, form, problems, set, setPhoto, stored: base };
  const correct = first.status !== "APPROVED" && (
    <CorrectNumber ask={form.mobileConfirmed ? "Is it wrong? A new number needs an OTP again." : "Is it wrong?"} save="Save this number" mobile={form.mobile} base={base} gone={gone} first={async () => (await saveAll()) === null} onSaved={onSaved} />
  );
  return (
    <Modal open onOpenChange={(stay) => !stay && close()} title={`Edit: ${ONBOARDING_STEPS[step]}`} description="Nothing changes before you save. The history shows what you changed.">
      <div ref={top} className="space-y-5">
        {step === 0 && <BasicInformation {...body} correct={correct} />}
        {step === 1 && <AreaOfOperations {...body} />}
        {step === 2 && <Kyc {...body} />}
        {step === 3 && <BankDetails {...body} />}
        <Problem>{failed}</Problem>
        {leaving ? (
          <div role="alert" className="rounded-xl bg-amber-50 p-3.5 text-sm text-amber-950">
            <p className="font-medium">Your changes aren&apos;t saved yet.</p>
            <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => { setLeaving(false); void save(); }} className={ui.primary}>Save</button><button type="button" onClick={onClose} className={ui.secondary}>Close without saving</button></div>
          </div>
        ) : (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" disabled={busy} onClick={close} className={`${ui.secondary} h-11`}>Cancel</button>
            <button type="button" disabled={busy || !changed} onClick={() => void save()} className={`${ui.primary} h-11`}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Save</button>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ─── After submitting ────────────────────────────────────────────────────────

function Waiting({ view, who, onDone, again }: { view: OnboardingView; who: Who; onDone?: () => void; again: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const self = who === "SELF";
  const upline = view.above.at(-1);
  return (
    <div className="p-6 text-center">
      <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-amber-50 text-amber-700"><Clock className="size-7" aria-hidden="true" /></span>
      <h2 className="mt-4 text-xl font-semibold tracking-tight">Relive is checking {self ? "your" : "the"} details</h2>
      <p className={`mx-auto mt-2 max-w-xs text-sm ${ui.muted}`}>
        {self ? <>We&apos;ll write to <strong className="break-words text-[#0c1a13]">{view.details.email}</strong> when you&apos;re approved, or if something needs to be fixed.</> : `${view.details.name} gets an email when it's approved, or if something needs to be fixed.`}{" "}
        {refersCustomers(view.kind) ? "The QR code starts working after that." : "Adding partners starts after that."}
      </p>
      {self && (
        <>
          <p className={`mx-auto mt-3 max-w-xs text-sm ${ui.muted}`}>{view.details.placement === "WRONG" ? "You wrote that your level, or who you work under, is wrong. Relive corrects that first." : `You will be ${aLevel(view.kind)}${upline ? ` under ${whoIs(upline)}` : ""}.`}</p>
          <button type="button" disabled={asking} onClick={() => { setAsking(true); void again().finally(() => setAsking(false)); }} className={`${ui.secondary} mt-5`}><RotateCw className={`size-4 ${asking ? "animate-spin" : ""}`} aria-hidden="true" /> Check again</button>
        </>
      )}
      {onDone && <button type="button" onClick={onDone} className={`${ui.primary} mt-5`}>Back to the list</button>}
    </div>
  );
}
