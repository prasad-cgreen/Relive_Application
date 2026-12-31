"use client";

// New partners on the dashboards of whoever adds them: the Super Admin, super distributors and distributors
// (partner-board.tsx). They pick instead of typing: only the level and the mobile number are entered, and who the new partner
// works under comes from the sign-in or a list. Only the Super Admin approves them (review.tsx).
import { aLevel, calledAs, LEVEL_NAME, ONBOARDING_STEPS, PARENT_KIND, type OnboardingRow, type OnboardingStatus, type PartnerKind } from "@relive/shared";
import { AlertTriangle, ChevronRight, Copy, KeyRound, Loader2, MessageCircle, Phone, Search, Smartphone, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { formatMobile, KIND_LABEL, kindNoun, LEVEL_DOES, Modal, ui, type Agent, type Fail, type Viewer } from "../agent-admin-dialogs";
import { Choice, day, initials, LEVEL_LOOK, Section } from "../dashboard-ui";
import { OnboardingForm } from "./form";
import { Chain, chainTo, last4, lookalikes, MUST, Note, placed, Problem, STATUS, StatusBadge, Upline, uplinesFor } from "./parts";

/** The new partners of whoever is signed in. on: null while it isn't known, false when onboarding is switched off on the server. */
export function useNewPartners(base: string, fail: Fail) {
  const [state, setState] = useState<{ on: boolean; rows: OnboardingRow[] } | null>(null);
  const load = useCallback(() => api.get<{ on: boolean; onboardings: OnboardingRow[] }>(`${base}/onboardings`).then(
    ({ data }) => setState({ on: data.on, rows: data.onboardings }),
    (error) => { toast.error(fail(error)); setState((now) => now ?? { on: false, rows: [] }); },
  ), [base, fail]);
  useEffect(() => { void load(); }, [load]);
  // Someone may have submitted while this page was in the background.
  useEffect(() => {
    const back = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [load]);
  return { on: state?.on ?? null, rows: state?.rows ?? [], load };
}

type Shown = OnboardingRow["status"];
const ORDER: Shown[] = ["WAITING", "OTP_PENDING", "SENT_BACK", "DRAFT"];
/** How someone is called: their firm, or their name, or their number while neither is known. */
const titleOf = (row: Pick<OnboardingRow, "firm" | "name" | "kind" | "mobileLast4">) => calledAs(row.kind, row) || `New ${LEVEL_NAME[row.kind]}, number ending ${row.mobileLast4}`;

/** `starting`: the Add partner window is open, for this level or person above. onReview: opens the Super Admin's check. */
export function NewPartners({ list, viewer, base, me, kinds, agents, rows, load, fail, starting, onStarted, onReview }: {
  list: boolean; viewer: Viewer; base: string; me: string; kinds: readonly PartnerKind[]; agents: Agent[]; rows: OnboardingRow[]; load: () => Promise<void>; fail: Fail;
  starting: Start | null; onStarted: () => void; onReview: (id: string) => void;
}) {
  const admin = viewer === "ADMIN";
  const [filling, setFilling] = useState<{ id: string; title: string; kind: PartnerKind } | null>(null);
  const [invited, setInvited] = useState<{ kind: PartnerKind; mobile: string } | null>(null);
  const [removing, setRemoving] = useState<OnboardingRow | null>(null);
  // Until one is chosen, the first list with someone in it: what is to be done comes first.
  const [chosen, setChosen] = useState<Shown | null>(null);
  const count = (status: OnboardingStatus) => rows.filter((one) => one.status === status).length;
  const show = chosen && count(chosen) ? chosen : ORDER.find(count) ?? "WAITING";
  const doneFilling = useCallback(() => { setFilling(null); setChosen(null); void load(); }, [load]);
  const filled = rows.find((row) => row.id === filling?.id); // their name or number may have changed since it was opened
  const fill = (row: OnboardingRow) => setFilling({ id: row.id, title: titleOf(row), kind: row.kind });

  const line = (row: OnboardingRow) => (
    <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
      <span className={`grid size-10 shrink-0 place-items-center rounded-xl text-sm font-semibold ${LEVEL_LOOK[row.kind].avatar}`} aria-hidden="true">{initials(row.firm || KIND_LABEL[row.kind])}</span>
      <div className="min-w-0 flex-1 basis-60">
        <p className="flex flex-wrap items-center gap-2 font-medium">{titleOf(row)} <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${LEVEL_LOOK[row.kind].badge}`}>{KIND_LABEL[row.kind]}</span></p>
        {admin ? <div className="mt-1"><Chain above={chainTo(agents, row.parentId)} last={titleOf(row)} /></div> : kinds.length > 1 && <p className="mt-1 text-[13px]">Under {row.under === me ? "you" : row.under}</p>}
        <p className={`mt-1 text-xs ${ui.muted}`}>
          {row.status === "SENT_BACK" ? <span className="text-red-800">To fix: {row.sentBack}</span>
            : row.status === "DRAFT" ? (row.started ? `Stopped at step ${row.step + 1}: ${ONBOARDING_STEPS[row.step]}` : `Hasn't started yet${row.last ? ` · added ${day(row.last.at)}` : ""}`)
              : row.status === "OTP_PENDING" ? `Everything is saved. Only the OTP is missing${row.last ? ` · ${day(row.last.at)}` : ""}`
                : row.last && `${row.last.what} · ${day(row.last.at)}`}
        </p>
        {row.mobile && row.status !== "WAITING" && <a href={`tel:+91${row.mobile}`} className="mt-1.5 inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700 hover:underline"><Phone className="size-3.5" aria-hidden="true" /> {row.name ? `Call ${row.name}, ` : "Call "}{formatMobile(row.mobile)}</a>}
      </div>
      {row.toLookAt > 0 && <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900"><AlertTriangle className="size-3.5" aria-hidden="true" /> {row.toLookAt} to look at</span>}
      {admin && (row.status === "WAITING" ? <button type="button" onClick={() => onReview(row.id)} className={ui.primary}>Check <ChevronRight className="size-4" aria-hidden="true" /></button>
        : row.started && <button type="button" onClick={() => onReview(row.id)} className={ui.secondary}>See details</button>)}
      {row.status === "OTP_PENDING" && <button type="button" onClick={() => fill(row)} className={ui.primary}><KeyRound className="size-4" aria-hidden="true" /> Enter OTP</button>}
      {row.status === "DRAFT" && <button type="button" onClick={() => fill(row)} className={ui.secondary}>Fill in for them</button>}
      {row.status === "SENT_BACK" && <button type="button" onClick={() => fill(row)} className={ui.secondary}>Fix for them</button>}
      {row.status === "WAITING" && !admin && <StatusBadge status="WAITING" />}
      {(admin || !row.started) && <button type="button" onClick={() => setRemoving(row)} aria-label={`Remove ${titleOf(row)}`} className="rounded-lg p-2 text-[#5d7367] hover:bg-[#f2f6f4] hover:text-red-700"><Trash2 className="size-4" /></button>}
    </li>
  );

  return (
    <>
      {list && rows.length > 0 && (
        <Section
          title="New partners" hint={admin ? "Look at the photos and approve, or send back what is wrong." : "How far each one is. Only Relive can approve, but you can help someone finish."}
          aside={<Choice label="Show" value={show} onChange={setChosen} options={ORDER.filter(count).map((status) => ({ value: status, label: STATUS[status].label, count: count(status) }))} />}
        >
          <ul className="mt-4 divide-y divide-[#eef3f0]">{rows.filter((row) => row.status === show).map(line)}</ul>
        </Section>
      )}
      {starting && (
        <AddPartner
          viewer={viewer} base={base} me={me} kinds={kinds} agents={agents} start={starting} fail={fail} onClose={onStarted}
          onAdded={(id, kind, mobile, together) => {
            onStarted();
            setChosen("DRAFT");
            void load();
            if (together) setFilling({ id, title: titleOf({ firm: "", name: "", kind, mobileLast4: last4(mobile) }), kind });
            else setInvited({ kind, mobile });
          }}
        />
      )}
      {invited && <Invite {...invited} onClose={() => setInvited(null)} />}
      {removing && <Remove title={titleOf(removing)} started={removing.started} path={`${base}/onboardings/${removing.id}`} fail={fail} onClose={() => setRemoving(null)} onRemoved={() => { setRemoving(null); void load(); }} />}
      {filling && (
        <Modal open onOpenChange={(open) => !open && doneFilling()} title={filled ? titleOf(filled) : filling.title} description={`${KIND_LABEL[filling.kind]}. Everything is saved while you fill it in.`}>
          <div className="-mx-5 -mb-5 border-t border-[#eef3f0]">
            <OnboardingForm base={`${base}/onboardings/${filling.id}/form`} who={admin ? "STAFF" : "HELPER"} fail={fail} onDone={doneFilling} onSaved={load} />
          </div>
        </Modal>
      )}
    </>
  );
}

// ─── Add partner ─────────────────────────────────────────────────────────────

/** kind and parentId: already known, when it starts from a distributor's page or a list of one level. */
export type Start = { kind?: PartnerKind; parentId?: string };

function AddPartner({ viewer, base, me, kinds, agents, start, fail, onClose, onAdded }: {
  viewer: Viewer; base: string; me: string; kinds: readonly PartnerKind[]; agents: Agent[]; start: Start; fail: Fail; onClose: () => void;
  onAdded: (id: string, kind: PartnerKind, mobile: string, together: boolean) => void;
}) {
  const under = agents.find((agent) => agent.id === start.parentId);
  const levels = under && start.kind ? [start.kind] : kinds;
  /** One level below whoever adds them: under them, with nothing to choose. */
  const isMine = (kind: PartnerKind) => PARENT_KIND[kind] === viewer;
  const possible = (kind: PartnerKind) => !PARENT_KIND[kind] || isMine(kind) || uplinesFor(agents, PARENT_KIND[kind]).length > 0;
  // The lowest level that can be added: a new super distributor has no distributor yet for a CSP to work under.
  const [level, setLevel] = useState<PartnerKind>(() => start.kind ?? [...levels].reverse().find((kind) => kind !== "AGENT" && possible(kind)) ?? levels[0]!);
  const [picked, setPicked] = useState<string | null>(null);
  const [mobile, setMobile] = useState("");
  const [search, setSearch] = useState("");
  const [problems, setProblems] = useState<{ upline?: string; mobile?: string }>({});
  const [busy, setBusy] = useState<"" | "THEMSELVES" | "TOGETHER">("");
  const mine = isMine(level);
  const needed = PARENT_KIND[level];
  const asks = needed !== undefined && !mine && !under;
  const uplines = asks ? uplinesFor(agents, needed) : [];
  const parent = under ?? uplines.find((one) => one.id === picked);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const listed = uplines.filter((one) => words.every((word) => `${one.name} ${one.person ?? ""} ${one.city ?? ""} ${one.mobile}`.toLowerCase().includes(word)));
  const alike = asks && parent ? lookalikes(parent, uplines) : [];

  const submit = async (how: "THEMSELVES" | "TOGETHER") => {
    const found = {
      upline: asks && !parent ? `Choose the ${LEVEL_NAME[needed]} they work under` : undefined,
      mobile: /^[6-9]\d{9}$/.test(mobile) ? undefined : "Enter their 10-digit mobile number",
    };
    setProblems(found);
    if (found.upline || found.mobile) return;
    setBusy(how);
    try {
      const { data } = await api.post<{ id: string }>(`${base}/onboardings`, { kind: level, parentId: parent?.id ?? null, mobile, together: how === "TOGETHER" });
      onAdded(data.id, level, mobile, how === "TOGETHER");
    } catch (error) {
      setProblems({ mobile: fail(error) });
      setBusy("");
    }
  };

  return (
    <Modal open onOpenChange={(open) => !open && onClose()} title={levels.length > 1 ? "Add a partner" : `Add ${aLevel(level)}`} description={`Only their ${levels.length > 1 ? "level and " : ""}mobile number. Then you fill in the rest with them, or they do it themselves.`}>
      <div className="space-y-5">
        {levels.length > 1 && (
          <div>
            <p className={`mb-1.5 text-sm font-medium ${MUST}`}>Who are you adding?</p>
            <Choice label="Level" value={level} onChange={(value) => { setLevel(value); setPicked(null); setSearch(""); setProblems({}); }} options={levels.map((value) => ({ value, label: KIND_LABEL[value] }))} />
            <p className={`mt-1.5 text-xs ${ui.muted}`}>{LEVEL_DOES[level]}.</p>
          </div>
        )}
        {mine && <Note tone="good">This {kindNoun(level)} will work under <strong>you</strong> ({me}). There is nothing to choose.</Note>}
        {asks && (
          <div>
            <p className={`text-sm font-medium ${MUST}`}>Who do they work under?</p>
            {uplines.length > 3 && (
              <div className="relative mt-1.5"><Search className="pointer-events-none absolute left-3.5 top-3.5 size-4 text-[#9aaea3]" aria-hidden="true" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, place or number" aria-label="Search" className={`${ui.input} pl-10`} /></div>
            )}
            <div role="radiogroup" aria-label="Works under" className="mt-2 max-h-56 space-y-2 overflow-y-auto">
              {listed.map((one) => (
                <button
                  key={one.id} type="button" role="radio" aria-checked={picked === one.id} onClick={() => { setPicked(one.id); setProblems((current) => ({ ...current, upline: undefined })); }}
                  className={`flex w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left text-sm transition ${picked === one.id ? "border-emerald-700 bg-emerald-50" : "border-[#d8e3dc] hover:bg-[#f4f8f6]"}`}
                >
                  <span className={`grid size-4 shrink-0 place-items-center rounded-full border ${picked === one.id ? "border-emerald-700" : "border-[#9aaea3]"}`} aria-hidden="true">{picked === one.id && <span className="size-2 rounded-full bg-emerald-700" />}</span>
                  <Upline one={one} agents={agents} />
                </button>
              ))}
              {listed.length === 0 && <p className={`py-3 text-sm ${ui.muted}`}>{uplines.length ? "Nobody matches. Search by place or the last 4 digits." : `There is no approved ${LEVEL_NAME[needed]} yet. Add one first.`}</p>}
            </div>
            <Problem>{problems.upline}</Problem>
            {alike.length > 0 && parent && <div className="mt-2"><Note tone="look">Careful: <strong>{alike.map((one) => `${placed(one)} (${last4(one.mobile)})`).join(" and ")}</strong> has almost the same name. You picked <strong>{placed(parent)} ({last4(parent.mobile)})</strong>.</Note></div>}
          </div>
        )}
        <div>
          <label htmlFor="new-mobile" className={`text-sm font-medium ${MUST}`}>Their mobile number</label>
          <input id="new-mobile" value={mobile} onChange={(event) => { setMobile(event.target.value.replace(/\D/g, "").slice(0, 10)); setProblems((current) => ({ ...current, mobile: undefined })); }} inputMode="tel" autoComplete="off" placeholder="10 digits" aria-invalid={problems.mobile ? true : undefined} className={`${ui.input} mt-1.5`} />
          {problems.mobile ? <Problem>{problems.mobile}</Problem> : <p className={`mt-1.5 text-xs ${ui.muted}`}>They sign in with it. After the form is submitted, an OTP to this phone proves it is right.</p>}
        </div>
        {viewer === "ADMIN" && (parent || !needed) && (
          <div className="rounded-xl bg-[#f3f6f4] p-3.5"><p className={`mb-1.5 text-xs ${ui.muted}`}>This is where they will be:</p><Chain above={chainTo(agents, parent?.id)} last={`New ${kindNoun(level)}${mobile.length === 10 ? `, ending ${last4(mobile)}` : ""}`} /></div>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          {([["TOGETHER", "I fill it in with them", Smartphone, ui.primary], ["THEMSELVES", "They fill it in themselves", MessageCircle, ui.secondary]] as const).map(([how, text, Icon, look]) => (
            <button key={how} type="button" disabled={busy !== ""} onClick={() => void submit(how)} className={`${look} h-auto min-h-11 py-2.5`}>{busy === how ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" /> : <Icon className="size-4 shrink-0" aria-hidden="true" />} {text}</button>
          ))}
        </div>
      </div>
    </Modal>
  );
}

/** How the new partner hears about it: a message from the person who added them, with the normal sign-in page. */
function Invite({ kind, mobile, onClose }: { kind: PartnerKind; mobile: string; onClose: () => void }) {
  const message = `You have been added to Relive as ${aLevel(kind)}. Open this page and type this mobile number to fill in your details: ${window.location.origin}/merchant/login`;
  return (
    <Modal open onOpenChange={(open) => !open && onClose()} title="Added. Now tell them" description={`Send this to the number ending ${last4(mobile)}, for example on WhatsApp.`}>
      <p className="break-words rounded-xl bg-[#f3f6f4] p-4 text-sm">{message}</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => void navigator.clipboard.writeText(message).then(() => toast.success("Message copied"), () => toast.error("Couldn't copy. Select the text above instead"))} className={`${ui.secondary} h-11`}><Copy className="size-4" aria-hidden="true" /> Copy</button>
        <button type="button" onClick={onClose} className={`${ui.primary} h-11`}>Done</button>
      </div>
      <p className={`mt-3 text-xs ${ui.muted}`}>It&apos;s the same sign-in page every partner uses. There is no special link that could be shared with the wrong person.</p>
    </Modal>
  );
}

function Remove({ title, started, path, fail, onClose, onRemoved }: { title: string; started: boolean; path: string; fail: Fail; onClose: () => void; onRemoved: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const remove = async () => {
    setBusy(true);
    try {
      await api.delete(path);
      toast.success(`${title} was removed`);
      onRemoved();
    } catch (error) {
      setProblem(fail(error));
      setBusy(false);
    }
  };
  return (
    <Modal open onOpenChange={(open) => !open && onClose()} title={`Remove ${title}?`} description={started ? "Everything they filled in and their photos are deleted for good." : "Their form no longer opens. Nothing is filled in yet, so nothing is lost."}>
      <Problem>{problem}</Problem>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" onClick={onClose} className={`${ui.secondary} h-11`}>Keep</button>
        <button type="button" disabled={busy} onClick={() => void remove()} className={`${ui.danger} h-11`}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Remove</button>
      </div>
    </Modal>
  );
}
