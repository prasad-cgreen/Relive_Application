"use client";

// The form as it is on screen, saved to the server while it is filled in. `base` is where this form lives: the new partner's
// own, or one of those a manager helps with.
import type { Lookup, OnboardingAnswers, OnboardingDetails, OnboardingView, PhotoKind } from "@relive/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, apiErrorCode, apiMessage } from "../../lib/api";

/** before: its size before it was made smaller, and url: how it looks. Both only for a photo chosen on this device just now. */
export type FormPhoto = { bytes: number; before?: number; url?: string; small?: boolean };
/** Everything the steps show: what was filled in, what the lookups say, and who it is about. */
export type Form = Omit<OnboardingView, "details" | "photos"> & OnboardingDetails & Pick<OnboardingAnswers, "consent"> & { photos: Partial<Record<PhotoKind, FormPhoto>> };
type Local = { pinLookup: Lookup; pinSpot: [number, number] | null; ifscLookup: Lookup; consent: boolean };
export type Changes = Partial<OnboardingDetails & Local>;
export type Chosen = { blob: Blob; before: number; small: boolean };
export type Saving = "SAVED" | "SAVING" | "FAILED";

const LOCAL = new Set<string>(["pinLookup", "pinSpot", "ifscLookup", "consent"] satisfies (keyof Local)[]); // not sent: the server looks these up itself, and asks for the consent at the end
const flat = ({ details, photos, ...view }: OnboardingView): Form => ({ ...view, ...details, photos, consent: false });

/**
 * `gone`: whether an error means that this form can't be filled in any more (signed out, or already submitted), and was dealt
 * with. `onSaved`: the form was closed, and the last changes are saved. `hold`: nothing is sent before flush().
 */
export function useForm(base: string, first: OnboardingView, gone: (error: unknown) => boolean, onSaved?: () => void, hold = false) {
  const [form, setForm] = useState(() => flat(first));
  const [saving, setSaving] = useState<Saving>("SAVED");
  const [problem, setProblem] = useState(""); // why the last save failed
  const [changed, setChanged] = useState(false); // hold: there is something that isn't saved yet
  const waiting = useRef<Partial<OnboardingDetails>>({});
  const held = useRef(new Map<PhotoKind, Chosen | null>());
  const sending = useRef<Partial<OnboardingDetails>>({});
  const timer = useRef(0);
  const running = useRef<Promise<boolean> | null>(null);
  const urls = useRef<Partial<Record<PhotoKind, string>>>({});
  const isGone = useRef(gone);
  const left = useRef(onSaved);
  useEffect(() => { isGone.current = gone; left.current = onSaved; }, [gone, onSaved]);

  /** Takes over what only the server knows, and leaves what is being typed alone. */
  const known = useCallback(({ panUsed, accountUsed, version, filledBy }: OnboardingView) => setForm((now) => ({ ...now, panUsed, accountUsed, version, filledBy })), []);

  /** Saves what isn't saved yet, one request at a time. false: it couldn't be saved. */
  const flush = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timer.current);
    while (running.current) if (!(await running.current)) return false;
    const changes = waiting.current;
    if (!Object.keys(changes).length) return true;
    waiting.current = {};
    sending.current = changes;
    const save = async () => {
      try {
        const { data } = await api.put<OnboardingView>(base, changes);
        known(data);
        if (!Object.keys(waiting.current).length) setSaving("SAVED");
        setProblem("");
        return true;
      } catch (error) {
        if (isGone.current(error)) return false;
        waiting.current = { ...changes, ...waiting.current }; // sent again with the next change, or by itself
        setSaving("FAILED");
        setProblem(apiMessage(error));
        return false;
      } finally {
        running.current = null;
        sending.current = {};
      }
    };
    running.current = save();
    return running.current;
  }, [base, known]);

  const set = useCallback((changes: Changes) => {
    setForm((now) => ({ ...now, ...changes }));
    const details = Object.fromEntries(Object.entries(changes).filter(([key]) => !LOCAL.has(key)));
    if (!Object.keys(details).length) return;
    waiting.current = { ...waiting.current, ...details };
    if (hold) return setChanged(true);
    setSaving("SAVING");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 700);
  }, [flush, hold]);

  // Leaving the page or switching to another app: save at once.
  useEffect(() => {
    if (hold) return;
    const leave = () => { if (document.visibilityState === "hidden") void flush(); };
    document.addEventListener("visibilitychange", leave);
    return () => { document.removeEventListener("visibilitychange", leave); void flush().then(() => left.current?.()); };
  }, [flush, hold]);
  // Tried again by itself, and as soon as the connection is back.
  useEffect(() => {
    if (hold || saving !== "FAILED") return;
    const again = () => void flush();
    const later = window.setInterval(again, 10_000);
    window.addEventListener("online", again);
    return () => { window.clearInterval(later); window.removeEventListener("online", again); };
  }, [saving, flush, hold]);
  useEffect(() => { const made = urls.current; return () => { for (const url of Object.values(made)) URL.revokeObjectURL(url); }; }, []);

  /** Returns what went wrong, "" when that was dealt with, or null. */
  const sendPhoto = useCallback(async (kind: PhotoKind, photo: Chosen | null): Promise<string | null> => {
    try {
      const { data } = photo
        ? await api.put<OnboardingView>(`${base}/photos/${kind}`, photo.blob, { headers: { "Content-Type": "image/jpeg" }, timeout: 180_000 })
        : await api.delete<OnboardingView>(`${base}/photos/${kind}`);
      known(data);
      return null;
    } catch (error) {
      if (isGone.current(error)) return "";
      return apiErrorCode(error) ? apiMessage(error) : "The photo couldn't be sent. Check your connection and try again";
    }
  }, [base, known]);

  /** Uploads or removes a photo. Returns what went wrong, or null. */
  const setPhoto = useCallback(async (kind: PhotoKind, photo: Chosen | null): Promise<string | null> => {
    if (hold) {
      if (photo || first.photos[kind]) held.current.set(kind, photo);
      else held.current.delete(kind); // chosen a moment ago, and never sent
      setChanged(true);
    } else {
      const wrong = await sendPhoto(kind, photo);
      if (wrong !== null) return wrong || null;
    }
    if (urls.current[kind]) URL.revokeObjectURL(urls.current[kind]);
    delete urls.current[kind];
    if (photo) urls.current[kind] = URL.createObjectURL(photo.blob);
    const added: FormPhoto | undefined = photo ? { bytes: photo.blob.size, before: photo.before, url: urls.current[kind], small: photo.small } : undefined;
    setForm((now) => ({ ...now, photos: { ...now.photos, [kind]: added } }));
    return null;
  }, [hold, first, sendPhoto]);

  /** hold: sends everything now, the photos last. Returns like sendPhoto. What was saved by then isn't sent again. */
  const saveAll = useCallback(async (): Promise<string | null> => {
    if (Object.keys(waiting.current).length) {
      try { await api.put<OnboardingView>(base, waiting.current); }
      catch (error) { return isGone.current(error) ? "" : apiMessage(error); }
      waiting.current = {};
    }
    for (const [kind, photo] of [...held.current]) {
      const wrong = await sendPhoto(kind, photo);
      if (wrong !== null) return wrong;
      held.current.delete(kind);
    }
    setChanged(false);
    return null;
  }, [base, sendPhoto]);

  /** What the server has, in place of what is on screen: someone else may have filled something in as well. What was typed since then stays. */
  const replace = useCallback((view: OnboardingView) => {
    const typed = { ...sending.current, ...waiting.current };
    const next = { ...flat(view), ...typed };
    // A photo from this device is still the one that is kept when it is just as big.
    setForm((now) => ({ ...next, ...("pin" in typed && { pinLookup: now.pinLookup, pinSpot: now.pinSpot }), ...("ifsc" in typed && { ifscLookup: now.ifscLookup }), photos: Object.fromEntries(Object.entries(next.photos).map(([kind, photo]) => [kind, now.photos[kind as PhotoKind]?.bytes === photo.bytes ? now.photos[kind as PhotoKind] : photo])) }));
  }, []);
  return { form, set, setPhoto, flush, saving, problem, replace, changed, saveAll };
}
