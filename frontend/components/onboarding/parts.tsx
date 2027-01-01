"use client";

// Small pieces the onboarding screens share: fields, photos, and who works under whom.
import { hasFirm, metres, photoLabel, type OnboardingAbove, type OnboardingDetails, type OnboardingStatus, type PartnerKind, type PhotoKind } from "@relive/shared";
import { AlertTriangle, Camera, CheckCircle2, ChevronRight, ImageUp, Loader2, MapPin, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { api } from "../../lib/api";
import { KIND_LABEL, kindNoun, ui, type Agent } from "../agent-admin-dialogs";
import { dayTime, day } from "../dashboard-ui";
import type { Chosen, FormPhoto } from "./use-form";

export const STATUS: Record<OnboardingStatus, { label: string; badge: string }> = {
  WAITING: { label: "Waiting for approval", badge: "bg-amber-100 text-amber-900" },
  OTP_PENDING: { label: "OTP pending", badge: "bg-sky-100 text-sky-900" },
  DRAFT: { label: "Not finished", badge: "bg-[#eef3f0] text-[#3d5247]" },
  SENT_BACK: { label: "Sent back", badge: "bg-red-50 text-red-800" },
  APPROVED: { label: "Approved", badge: "bg-emerald-100 text-emerald-900" },
};
const TIP: Record<PhotoKind, string> = {
  shop: "Stand in front of the shop, with the name board in the picture.", aadhaarFront: "All four corners in the picture, and the name easy to read.",
  aadhaarBack: "The address must be easy to read.", panFront: "All four corners in the picture, and the name easy to read.", panBack: "The other side of the same card.",
  other1: "Only if Relive asked for one.", other2: "Only if Relive asked for one.", bankProof: "The account number and IFSC must be easy to read.",
};
const OPTIONAL: PhotoKind[] = ["other1", "other2"];
export const last4 = (value: string) => value.slice(-4);

export const StatusBadge = ({ status }: { status: OnboardingStatus }) => <span className={`whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ${STATUS[status].badge}`}>{STATUS[status].label}</span>;

export function Problem({ id, children }: { id?: string; children?: string }) {
  return children ? <p id={id} role="alert" className="mt-1.5 text-[13px] text-red-700">{children}</p> : null;
}

/** Good news (green) or something to look at (amber), always with an icon and words. */
export function Note({ tone, children }: { tone: "good" | "look"; children: React.ReactNode }) {
  const Icon = tone === "good" ? CheckCircle2 : AlertTriangle;
  return (
    <div role="status" className={`flex items-start gap-2 rounded-xl px-3 py-2.5 text-[13px] ${tone === "good" ? "bg-emerald-50 text-emerald-950" : "bg-amber-50 text-amber-950"}`}>
      <Icon className={`mt-0.5 size-4 shrink-0 ${tone === "good" ? "text-emerald-700" : "text-amber-700"}`} aria-hidden="true" /> <div className="min-w-0">{children}</div>
    </div>
  );
}

/** The red star of a question that has to be answered. */
export const MUST = "after:ml-0.5 after:font-semibold after:text-red-600 after:content-['*']";

/**
 * Whatever is typed counts, and is shown, in capitals. What stands in the box itself stays as it was typed: changing that under
 * someone's fingers moves the cursor, and makes some phone keyboards repeat letters.
 */
function useCapitals(value: string, onChange?: (value: string) => void) {
  const [typed, setTyped] = useState(value);
  return {
    value: typed.toUpperCase() === value ? typed : value, autoCapitalize: "characters",
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setTyped(event.target.value); onChange?.(event.target.value.toUpperCase()); },
  };
}
const CAPITALS = "uppercase placeholder:normal-case";

/** One question. `filled`: Relive looked it up, so there is nothing to type. `must`: it has to be answered. */
export function Field({ label, hint, problem, value, onChange, filled, must, ...input }: {
  label: string; hint?: string; problem?: string; value: string; onChange?: (value: string) => void; filled?: boolean; must?: boolean;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const id = useId();
  const capitals = useCapitals(value, onChange);
  return (
    <div>
      <label htmlFor={id} className={`text-sm font-medium ${must ? MUST : ""}`}>{label}</label>
      <input
        id={id} aria-required={must} {...capitals} readOnly={filled} aria-invalid={problem ? true : undefined} aria-describedby={`${id}-note`}
        {...input} className={`${ui.input} ${CAPITALS} mt-1.5 ${filled ? "!bg-[#eef3f0] text-[#3d5247]" : ""} ${input.className ?? ""}`}
      />
      <div id={`${id}-note`}>{problem ? <Problem>{problem}</Problem> : hint && <p className={`mt-1.5 text-xs ${ui.muted}`}>{hint}</p>}</div>
    </div>
  );
}

/** A list to pick from. A value that isn't in the list (from a lookup) is still shown. */
export function SelectField({ label, hint, problem, value, options, onChange, empty = "Choose", locked, disabled, must }: {
  label: string; hint?: string; problem?: string; value: string; options: string[]; onChange: (value: string) => void; empty?: string; locked?: boolean; disabled?: boolean; must?: boolean;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={`text-sm font-medium ${must ? MUST : ""}`}>{label}</label>
      <select id={id} aria-required={must} value={value} disabled={locked || disabled} onChange={(event) => onChange(event.target.value)} aria-invalid={problem ? true : undefined} aria-describedby={`${id}-note`} className={`${ui.input} mt-1.5 disabled:appearance-none disabled:!bg-[#eef3f0] disabled:text-[#3d5247] disabled:opacity-100`}>
        <option value="">{empty}</option>
        {(value && !options.includes(value) ? [value, ...options] : options).map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
      <div id={`${id}-note`}>{problem ? <Problem>{problem}</Problem> : hint && <p className={`mt-1.5 text-xs ${ui.muted}`}>{hint}</p>}</div>
    </div>
  );
}

const TYPE = "Not in the list: type it";
/** Pick from a list, or type what isn't in it. Without a list: just type. */
export function PickOrType({ options, value, onChange, ...field }: { label: string; hint?: string; problem?: string; disabled?: boolean; must?: boolean; options: string[]; value: string; onChange: (value: string) => void }) {
  const [typing, setTyping] = useState(false);
  if (!options.length) return <Field {...field} value={value} onChange={onChange} maxLength={80} />;
  return (
    <div className="space-y-2">
      <SelectField {...field} problem={typing ? undefined : field.problem} value={typing ? TYPE : value} options={[...options, TYPE]} onChange={(picked) => { setTyping(picked === TYPE); onChange(picked === TYPE ? "" : picked); }} />
      {typing && <Field label={`${field.label}, typed`} must={field.must} problem={field.problem} value={value} onChange={onChange} maxLength={80} autoFocus />}
    </div>
  );
}

export function TextField({ label, problem, value, onChange, hint, must }: { must?: boolean; label: string; problem?: string; value: string; onChange: (value: string) => void; hint?: string }) {
  const id = useId();
  const capitals = useCapitals(value, onChange);
  return (
    <div>
      <label htmlFor={id} className={`text-sm font-medium ${must ? MUST : ""}`}>{label}</label>
      <textarea id={id} aria-required={must} {...capitals} rows={2} maxLength={200} aria-invalid={problem ? true : undefined} aria-describedby={`${id}-note`} className={`${ui.input} ${CAPITALS} mt-1.5 h-auto py-2.5`} />
      <div id={`${id}-note`}>{problem ? <Problem>{problem}</Problem> : hint && <p className={`mt-1.5 text-xs ${ui.muted}`}>{hint}</p>}</div>
    </div>
  );
}

/** The coordinates in words, and a way to see them on a map. */
export const Coordinates = ({ place, short }: { place: NonNullable<OnboardingDetails["place"]>; short?: boolean }) => (
  <span>
    {short ? <>Accurate to about {metres(place.accuracy)}</> : <><span className="tabular-nums">{place.lat.toFixed(5)}, {place.lng.toFixed(5)}</span> <span className={`text-xs ${ui.muted}`}>(accurate to about {metres(place.accuracy)})</span></>}{" "}
    <a href={`https://www.google.com/maps?q=${place.lat},${place.lng}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-emerald-700 underline underline-offset-2"><MapPin className="size-3" aria-hidden="true" /> See on a map</a>
  </span>
);

export type Answers = OnboardingDetails & { kind: Agent["kind"]; mobile: string; createdAt: string; above: OnboardingAbove[] };
/** Someone above the new partner: never the name alone. */
export const whoIs = ({ name, city, person, mobileLast4 }: Omit<OnboardingAbove, "kind">) => `${[name, city].filter(Boolean).join(", ")} (${person ? `${person}, ` : ""}number ending ${mobileLast4})`;
/** Everything that was filled in, part by part: for the partner's last look, and for the Super Admin. */
export function detailsOf(form: Answers): { step: 0 | 1 | 2 | 3; rows: [string, React.ReactNode][] }[] {
  const { place } = form;
  return [
    { step: 0, rows: [
      ["Date", day(form.createdAt)], ["Onboarding type", KIND_LABEL[form.kind]],
      ...form.above.map((one): [string, React.ReactNode] => [`${KIND_LABEL[one.kind]} name`, whoIs(one)]),
      ...(form.placement === "WRONG" ? [["They say", `That's wrong: ${form.placementNote}`] as [string, string]] : []),
      [`${KIND_LABEL[form.kind]} name`, form.name], ...(hasFirm(form.kind) ? [["Firm name", form.firm] as [string, string]] : []), ["Mobile no.", form.mobile], ["WhatsApp no.", form.whatsapp], ["Email ID", form.email],
    ] },
    { step: 1, rows: [
      ["Pincode", form.pin], ["State", form.state], ["District", form.district], ["Taluka", form.taluka], ["City / village", form.city], ["Full address", form.address], [hasFirm(form.kind) ? "Shop address" : "Work address", form.shopAddress],
      ["Latitude", place?.lat.toFixed(6)], ["Longitude", place?.lng.toFixed(6)], ["GPS", place && <Coordinates key="gps" place={place} short />], ["Location saved", place && dayTime(place.at)],
    ] },
    { step: 2, rows: [["Aadhaar number", form.aadhaarLast4 && `XXXX XXXX ${form.aadhaarLast4}`], ["PAN number", form.pan], ["Other document", form.otherDoc || "None"]] },
    { step: 3, rows: [["Bank type", form.bankType], ["Bank name", form.bank], ["Bank branch state", form.bankState], ["Bank branch name", form.branch], ["IFSC code", form.ifsc], ["Account number", form.account]] },
  ];
}
export const Details = ({ rows }: { rows: [string, React.ReactNode][] }) => (
  <dl className="mt-2.5 space-y-2 text-sm">{rows.map(([label, value]) => <div key={label} className="grid grid-cols-[8rem_minmax(0,1fr)] gap-2"><dt className={ui.muted}>{label}</dt><dd className="font-medium tabular-nums [overflow-wrap:anywhere]">{value || <span className="text-red-700">Missing</span>}</dd></div>)}</dl>
);

/** Relive > super distributor > distributor > the new one, so a wrong place stands out. */
export function Chain({ above, last }: { above: { name: string; city?: string | null }[]; last: string }) {
  const arrow = <ChevronRight className="size-3.5 text-[#9aaea3]" aria-hidden="true" />;
  return (
    <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px]" aria-label="Who works under whom">
      <li className={ui.muted}>Relive</li>
      {above.map((one, index) => <li key={index} className="flex items-center gap-1.5">{arrow}<span>{one.name} {one.city && <span className={ui.muted}>({one.city})</span>}</span></li>)}
      <li className="flex items-center gap-1.5 font-semibold">{arrow}{last}</li>
    </ol>
  );
}

/** From just below Relive down to this partner themselves. */
export function chainTo(agents: Agent[], id: string | null | undefined): Agent[] {
  const one = agents.find((agent) => agent.id === id);
  return one ? [...chainTo(agents, one.parentId), one] : [];
}
/** Who a new partner of a level can work under: those who aren't deleted, by name. */
export const uplinesFor = (agents: Agent[], kind: Agent["kind"] | undefined) => agents.filter((agent) => agent.kind === kind && agent.status !== "ARCHIVED").sort((a, b) => a.name.localeCompare(b.name));
const firstWord = (name: string) => name.toLowerCase().split(/\s+/)[0] ?? "";
/** Others in the list whose name starts the same, which is how the wrong one gets picked. */
export const lookalikes = (one: Agent, list: Agent[]) => list.filter((other) => other.id !== one.id && firstWord(other.name) === firstWord(one.name));
export const placed = (agent: Agent) => [agent.name, agent.city].filter(Boolean).join(", ");

/** Someone to work under, as shown wherever one is picked: with the place, the person and the number, never the name alone. */
export const Upline = ({ one, agents }: { one: Agent; agents: Agent[] }) => {
  const over = agents.find((agent) => agent.id === one.parentId);
  return (
    <span className="min-w-0">
      <span className="block font-semibold">{placed(one)}</span>
      <span className={`block text-xs ${ui.muted}`}>{[one.person, `number ending ${last4(one.mobile)}`, over ? `under ${over.name}` : kindNoun(one.kind)].filter(Boolean).join(" · ")}</span>
    </span>
  );
};

// ─── Photos ──────────────────────────────────────────────────────────────────

const LONGEST = 1600; // pixels: a card is still easy to read
const SHORTEST = 160; // smaller than this is an icon, not a photo
const READABLE = 800; // a document smaller than this is taken, but they are asked to check that it can be read
const HEAVIEST = 900_000; // bytes: the live server's nginx refuses more than 1 MB
const size = (bytes: number) => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`);

/**
 * Makes a photo small enough to send on a weak connection. Drawing it again also leaves out what a phone hides in a photo,
 * like where it was taken.
 */
async function shrink(file: File): Promise<{ blob: Blob; longest: number } | string> {
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) return "This photo can't be opened. Take it with the camera, or choose a JPG or PNG";
  if (Math.min(picture.width, picture.height) < SHORTEST) return "This photo is too small. Take it with the camera, or choose a bigger one";
  const longest = Math.max(picture.width, picture.height);
  const scale = Math.min(1, LONGEST / longest);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  // Nearly always about 300 KB at the first go. Only a photo full of fine detail needs another.
  let small: Blob | null = null;
  for (const quality of [0.8, 0.65, 0.5, 0.35]) {
    small = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!small || small.size <= HEAVIEST) break;
  }
  return small ? { blob: small, longest } : "This photo can't be opened. Please try another one";
}

/** A photo kept at Relive, loaded with this person's own sign-in. `at`: when it was taken in, so a new one is loaded again. */
export function useStoredPhoto(base: string, kind: PhotoKind | null, at?: string) {
  const [loaded, setLoaded] = useState<{ key: string; url: string | null } | null>(null);
  const [round, setRound] = useState(0);
  const key = kind ? `${base} ${kind} ${at ?? ""} ${round}` : "";
  useEffect(() => {
    if (!key) return;
    let url: string | null = null;
    let here = true;
    api.get<Blob>(`${base}/photos/${kind}`, { responseType: "blob" }).then(({ data }) => { url = URL.createObjectURL(data); if (here) setLoaded({ key, url }); else URL.revokeObjectURL(url); }, () => here && setLoaded({ key, url: null }));
    return () => { here = false; if (url) URL.revokeObjectURL(url); };
  }, [key, base, kind]);
  const now = loaded?.key === key ? loaded : null;
  return { url: now?.url ?? null, failed: now !== null && now.url === null, again: () => setRound((value) => value + 1) };
}
export function StoredPhoto({ base, kind, label, at, className }: { base: string; kind: PhotoKind; label: string; at?: string; className: string }) {
  const { url, failed, again } = useStoredPhoto(base, kind, at);
  // eslint-disable-next-line @next/next/no-img-element -- comes with the sign-in, not from a public address
  if (url) return <img src={url} alt={label} title={label} className={className} />;
  return (
    <span className={`${className} grid place-items-center bg-[#f3f6f4] text-xs ${ui.muted}`}>
      {failed ? <span role="button" tabIndex={0} onClick={(event) => { event.preventDefault(); event.stopPropagation(); again(); }} onKeyDown={(event) => event.key === "Enter" && again()} className="inline-flex items-center gap-1 text-red-700"><RefreshCw className="size-3.5" aria-hidden="true" /> Load again</span> : <Loader2 className="size-4 animate-spin" aria-label="Loading the photo" />}
    </span>
  );
}

/** `stored`: where photos that were added earlier can be seen, or null for a manager, who can't get them back. */
export function PhotoField({ kind, level, photo, stored, problem, onChange }: {
  kind: PhotoKind; level: PartnerKind; photo: FormPhoto | undefined; stored: string | null; problem?: string; onChange: (photo: Chosen | null) => Promise<string | null>;
}) {
  const [busy, setBusy] = useState<"" | "Preparing the photo…" | "Sending the photo…" | "Removing…">("");
  const [failed, setFailed] = useState("");
  const [again, setAgain] = useState<Chosen | null>(null); // prepared, but it couldn't be sent
  const label = photoLabel(kind, level);
  const optional = OPTIONAL.includes(kind);
  const send = async (next: Chosen | null) => {
    setBusy(next ? "Sending the photo…" : "Removing…");
    setFailed("");
    const wrong = await onChange(next);
    setBusy("");
    setAgain(wrong ? next : null);
    if (wrong) setFailed(wrong);
  };
  const choose = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setBusy("Preparing the photo…");
    setFailed("");
    const small = await shrink(file);
    if (typeof small === "string") { setBusy(""); setFailed(small); return; }
    await send({ blob: small.blob, before: file.size, small: kind !== "shop" && small.longest < READABLE });
  };
  const picker = (text: string, Icon: typeof Camera, capture?: "environment" | "user") => (
    <label className={`${ui.secondary} flex-1 cursor-pointer focus-within:ring-4 focus-within:ring-emerald-600/15`}>
      <Icon className="size-4" aria-hidden="true" /> {text}
      <input type="file" accept="image/jpeg,image/png,image/webp" capture={capture} className="sr-only" aria-label={`${text}: ${label}`} onChange={(event) => void choose(event.currentTarget)} />
    </label>
  );
  const thumb = "h-20 w-28 shrink-0 rounded-lg border border-[#e1e9e4] object-cover";
  return (
    <fieldset className={`rounded-xl border p-3 ${problem || failed ? "border-red-300" : "border-[#d8e3dc]"}`}>
      <legend className={`px-1 text-sm font-medium ${optional ? "" : MUST}`}>{label}{optional && <span className={`font-normal ${ui.muted}`}> (optional)</span>}</legend>
      {busy ? <p role="status" className={`flex h-16 items-center justify-center gap-2 text-sm ${ui.muted}`}><Loader2 className="size-4 animate-spin" aria-hidden="true" /> {busy}</p> : photo ? (
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a photo from this device */}
          {photo.url ? <img src={photo.url} alt={label} className={thumb} /> : stored ? <StoredPhoto base={stored} kind={kind} label={label} className={thumb} /> : <span className={`${thumb} grid place-items-center bg-[#f3f6f4] px-2 text-center text-[11px] ${ui.muted}`}>Only Relive can open it</span>}
          <p className={`min-w-0 flex-1 text-xs ${ui.muted}`}><span className="flex items-center gap-1 font-medium text-emerald-800"><CheckCircle2 className="size-3.5" aria-hidden="true" /> Added</span>{photo.before && photo.bytes < photo.before * 0.95 ? `Made smaller: ${size(photo.before)} to ${size(photo.bytes)}` : `Size: ${size(photo.bytes)}`}</p>
          <button type="button" onClick={() => void send(null)} aria-label={`Remove: ${label}`} className="rounded-lg p-2 text-[#5d7367] hover:bg-[#f2f6f4] hover:text-red-700"><Trash2 className="size-4" /></button>
        </div>
      ) : (
        <>
          <p className={`text-xs ${ui.muted}`}>{kind === "shop" && !hasFirm(level) ? "A clear picture of your face, at the place where you work." : TIP[kind]}</p>
          <div className="mt-2.5 flex flex-wrap gap-2">{kind === "shop" ? picker("Take selfie", Camera, "user") : picker("Take photo", Camera, "environment")}{picker("Gallery", ImageUp)}</div>
        </>
      )}
      {photo?.small && !busy && <div className="mt-2.5"><Note tone="look">This is a small photo. Check that every letter and number can be read, or take it again from closer.</Note></div>}
      <Problem>{failed || problem}</Problem>
      {again && !busy && <button type="button" onClick={() => void send(again)} className="mt-1.5 text-[13px] font-medium text-emerald-700 underline underline-offset-2">Send it again</button>}
    </fieldset>
  );
}
