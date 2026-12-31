"use client";

import { isManager, TICKET_MESSAGE_MAX, TICKET_TOPICS, ticketSchema, type PartnerKind, type TicketTopic } from "@relive/shared";
import { ArrowLeft, ChevronRight, CircleHelp, Loader2, Mail, MessageSquareText, Plus } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { SUPPORT_EMAIL } from "../lib/contact";
import { api } from "../lib/api";
import { formatMobile, KIND_LABEL, Modal, ui } from "./agent-admin-dialogs";
import { barButton, Choice, dayTime } from "./dashboard-ui";

// Help tickets, both sides, as a button in the page's top bar that opens a window: partners ask Relive (HelpButton), the
// Super Admin answers (TicketsButton). The server decides whose tickets anyone sees.

type Status = "OPEN" | "ANSWERED" | "CLOSED";
type Ticket = {
  id: string; number: number; topic: TicketTopic; status: Status; unread: boolean; createdAt: string; lastMessageAt: string;
  messages: { id: string; fromRelive: boolean; body: string; createdAt: string }[];
};
type AdminTicket = Ticket & { partner: { id: string; name: string; kind: PartnerKind; mobile: string; under: string | null } };
type Fail = (error: unknown) => string;

const CHIP: Record<Status, string> = { OPEN: "bg-amber-50 text-amber-800", ANSWERED: "bg-emerald-50 text-emerald-800", CLOSED: "bg-[#eef3f0] text-[#5d7367]" };
const Chip = ({ status, children }: { status: Status; children: React.ReactNode }) => (
  <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${CHIP[status]}`}>{children}</span>
);

/** The tickets at `path`, loaded with the page (for the number on the button) and again each time the window opens. */
function useTickets<T extends Ticket>(path: string, fail: Fail) {
  const [tickets, setTickets] = useState<T[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api.get<{ tickets: T[] }>(path)
    .then(({ data }) => { setTickets(data.tickets); setError(""); })
    .catch((requestError: unknown) => setError(fail(requestError))), [path, fail]);
  useEffect(() => { void load(); }, [load]);
  return { tickets, error, load };
}

/** `short`: on phones only the icon, where the bar has more buttons. */
function BarButton({ icon: Icon, label, short, count, counted, onClick }: { icon: typeof CircleHelp; label: string; short?: boolean; count: number; counted: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={barButton}>
      <Icon className="size-4" aria-hidden="true" /> <span className={short ? "max-sm:sr-only" : ""}>{label}</span>
      {count > 0 && (
        <span className="grid h-5 min-w-5 place-items-center rounded-full bg-emerald-400 px-1.5 text-xs font-semibold tabular-nums text-[#04140b]">
          {count}<span className="sr-only"> {counted}</span>
        </span>
      )}
    </button>
  );
}

function Loading({ error, retry }: { error: string; retry: () => void }) {
  if (!error) return <div className="grid h-32 place-items-center" aria-busy="true" aria-label="Loading"><Loader2 className="size-5 animate-spin text-emerald-600" /></div>;
  return (
    <div className="py-6 text-center text-sm">
      <p role="alert" className="text-red-700">{error}</p>
      <button type="button" onClick={retry} className={`${ui.secondary} mt-3`}>Try again</button>
    </div>
  );
}

function List<T extends Ticket>({ tickets, empty, title, chip, onOpen }: {
  tickets: T[]; empty: string; title: (ticket: T) => string; chip: (ticket: T) => React.ReactNode; onOpen: (ticket: T) => void;
}) {
  if (!tickets.length) return <p className={`rounded-xl bg-[#f6f9f7] px-4 py-6 text-center text-sm ${ui.muted}`}>{empty}</p>;
  return (
    <ul className="divide-y divide-[#eef3f0] overflow-hidden rounded-xl border border-[#e1e9e4]">
      {tickets.map((ticket) => (
        <li key={ticket.id}>
          <button type="button" onClick={() => onOpen(ticket)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-[#f6f9f7] focus-visible:bg-[#f6f9f7] focus-visible:outline-none">
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-semibold">{title(ticket)}</span>
                {chip(ticket)}
              </span>
              <span className={`mt-0.5 block truncate text-sm ${ui.muted}`}>{ticket.messages.at(-1)?.body}</span>
              <span className={`mt-0.5 block text-xs ${ui.muted}`}>Ticket #{ticket.number} · {dayTime(ticket.lastMessageAt)}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-[#9aaea3]" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

const messageBox = `${ui.input} h-auto min-h-24 resize-y py-2.5 leading-relaxed`;

/** One ticket: what was written, and a box to write back. `base`: where this side's replies go. */
function Conversation({ ticket, relive, base, other, fail, onSent, children }: {
  ticket: Ticket; relive: boolean; base: string; other: string; fail: Fail; onSent: () => Promise<unknown>; children?: React.ReactNode;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const send = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.post(`${base}/${ticket.id}/messages`, { message: text });
      setText("");
      await onSent();
    } catch (requestError) { setError(fail(requestError)); }
    finally { setBusy(false); }
  };

  return (
    <>
      <ol className="space-y-3">
        {ticket.messages.map((message) => {
          const mine = message.fromRelive === relive;
          return (
            <li key={message.id} className={`max-w-[88%] ${mine ? "ml-auto" : ""}`}>
              <p className={`whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${mine ? "rounded-br-md bg-emerald-50" : "rounded-bl-md bg-[#f1f5f3]"}`}>{message.body}</p>
              <p className={`mt-1 text-xs ${ui.muted} ${mine ? "text-right" : ""}`}>{mine ? "You" : other} · {dayTime(message.createdAt)}</p>
            </li>
          );
        })}
      </ol>
      <form onSubmit={(event) => void send(event)} className="mt-5 border-t border-[#eef3f0] pt-4">
        <label htmlFor="ticket-reply" className="block text-sm font-medium">{relive ? `Reply to ${other}` : "Write back"}</label>
        <textarea id="ticket-reply" value={text} onChange={(event) => setText(event.target.value)} maxLength={TICKET_MESSAGE_MAX} rows={3} className={`${messageBox} mt-1.5`} />
        {ticket.status === "CLOSED" && <p className={`mt-1.5 text-xs ${ui.muted}`}>This ticket is closed. Writing here opens it again.</p>}
        {error && <p role="alert" className="mt-1.5 text-sm text-red-700">{error}</p>}
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {children}
          <button type="submit" disabled={busy || !text.trim()} className={ui.primary}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Send</button>
        </div>
      </form>
    </>
  );
}

const Back = ({ onClick }: { onClick: () => void }) => (
  <button type="button" onClick={onClick} className="-mt-1 mb-4 inline-flex items-center gap-1.5 rounded-lg text-sm font-medium text-emerald-800 hover:underline">
    <ArrowLeft className="size-4" aria-hidden="true" /> All tickets
  </button>
);

// ─── Partners ────────────────────────────────────────────────────────────────

const PARTNER_PATH = "/merchant/tickets";
const PARTNER_STATUS: Record<Status, string> = { OPEN: "Waiting for Relive", ANSWERED: "Answered", CLOSED: "Closed" };

/** "Help" for a CSP, distributor or super distributor: raise a ticket and read the answer here, or email Relive. */
export function HelpButton({ kind, fail }: { kind: PartnerKind; fail: Fail }) {
  const { tickets, error, load } = useTickets<Ticket>(PARTNER_PATH, fail);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState("list"); // "list", "new" or a ticket's id
  const ticket = tickets?.find((one) => one.id === view);

  const show = (one: Ticket) => {
    setView(one.id);
    if (one.unread) void api.post(`${PARTNER_PATH}/${one.id}/read`).then(load).catch(() => undefined);
  };

  return (
    <>
      <BarButton icon={CircleHelp} label="Help" count={tickets?.filter((one) => one.unread).length ?? 0} counted="new answers" onClick={() => { setView("list"); setOpen(true); void load(); }} />
      <Modal
        open={open} onOpenChange={setOpen}
        title={ticket ? TICKET_TOPICS[ticket.topic] : view === "new" ? "Raise a ticket" : "Help"}
        description={ticket ? `Ticket #${ticket.number} · ${PARTNER_STATUS[ticket.status]}` : view === "new" ? "Write your question. Relive answers you here." : "Have a question or a problem? Ask Relive."}
      >
        {ticket ? (
          <>
            <Back onClick={() => setView("list")} />
            <Conversation key={ticket.id} ticket={ticket} relive={false} base={PARTNER_PATH} other="Relive" fail={fail} onSent={load} />
          </>
        ) : view === "new" ? (
          <NewTicket kind={kind} fail={fail} onCancel={() => setView("list")} onSent={async () => { await load(); setView("list"); }} />
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={() => setView("new")} className={`${ui.primary} h-11`}><Plus className="size-4" aria-hidden="true" /> Raise a ticket</button>
              <a href={`mailto:${SUPPORT_EMAIL}`} className={`${ui.secondary} h-11`}><Mail className="size-4" aria-hidden="true" /> {SUPPORT_EMAIL}</a>
            </div>
            <h3 className="mb-2 mt-6 text-sm font-semibold">Your tickets</h3>
            {tickets ? (
              <List
                tickets={tickets} empty="You haven't raised a ticket yet." title={(one) => TICKET_TOPICS[one.topic]} onOpen={show}
                chip={(one) => <Chip status={one.status}>{one.unread ? "New answer" : PARTNER_STATUS[one.status]}</Chip>}
              />
            ) : <Loading error={error} retry={() => void load()} />}
          </>
        )}
      </Modal>
    </>
  );
}

function NewTicket({ kind, fail, onCancel, onSent }: { kind: PartnerKind; fail: Fail; onCancel: () => void; onSent: () => Promise<unknown> }) {
  const [topic, setTopic] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const topics = (Object.keys(TICKET_TOPICS) as TicketTopic[]).filter((one) => one !== "PARTNERS" || isManager(kind)); // CSPs and agents have nobody under them

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const checked = ticketSchema.safeParse({ topic, message });
    if (!checked.success) return setError(checked.error.issues[0]?.message ?? "Check your message");
    setBusy(true);
    setError("");
    try {
      await api.post(PARTNER_PATH, checked.data);
      toast.success("Your ticket is with Relive. The answer will show here, under Help.");
      await onSent();
    } catch (requestError) {
      setError(fail(requestError));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)}>
      <label htmlFor="ticket-topic" className="block text-sm font-medium">What is it about?</label>
      <select id="ticket-topic" value={topic} onChange={(event) => setTopic(event.target.value)} className={`${ui.input} mt-1.5`}>
        <option value="" disabled>Choose one</option>
        {topics.map((one) => <option key={one} value={one}>{TICKET_TOPICS[one]}</option>)}
      </select>
      <label htmlFor="ticket-message" className="mt-4 block text-sm font-medium">Your question</label>
      <textarea id="ticket-message" value={message} onChange={(event) => setMessage(event.target.value)} maxLength={TICKET_MESSAGE_MAX} rows={5} className={`${messageBox} mt-1.5`} />
      <p className={`mt-1.5 text-xs ${ui.muted}`}>Never write an OTP, a password or a full card number.</p>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={ui.secondary}>Back</button>
        <button type="submit" disabled={busy} className={ui.primary}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Send to Relive</button>
      </div>
    </form>
  );
}

// ─── Super Admin ─────────────────────────────────────────────────────────────

const ADMIN_PATH = "/admin/tickets";
const ADMIN_STATUS: Record<Status, string> = { OPEN: "To answer", ANSWERED: "Answered", CLOSED: "Closed" };
const EMPTY: Record<Status, string> = { OPEN: "Nobody is waiting for an answer.", ANSWERED: "No answered tickets.", CLOSED: "No closed tickets." };

/** The ticket that the button in Relive's email points to: "#ticket=<id>" (backend/src/services/tickets.ts). */
const linkedTicket = () => (typeof window === "undefined" ? "" : /^#ticket=([\w-]+)$/.exec(window.location.hash)?.[1] ?? "");

/** "Tickets" for the Super Admin: what partners asked. The number is how many wait for an answer. */
export function TicketsButton({ fail }: { fail: Fail }) {
  const { tickets, error, load } = useTickets<AdminTicket>(ADMIN_PATH, fail);
  const [openId, setOpenId] = useState(linkedTicket);
  const [open, setOpen] = useState(Boolean(openId));
  const [status, setStatus] = useState<Status>("OPEN");
  const [closing, setClosing] = useState(false);
  const ticket = tickets?.find((one) => one.id === openId);
  const count = (one: Status) => tickets?.filter((each) => each.status === one).length ?? 0;

  const close = async (one: AdminTicket) => {
    setClosing(true);
    try {
      await api.post(`${ADMIN_PATH}/${one.id}/close`);
      await load();
      setOpenId("");
      toast.success(`Ticket #${one.number} is closed`);
    } catch (requestError) { toast.error(fail(requestError)); }
    finally { setClosing(false); }
  };

  return (
    <>
      <BarButton icon={MessageSquareText} label="Tickets" short count={count("OPEN")} counted="waiting for an answer" onClick={() => { setOpenId(""); setStatus("OPEN"); setOpen(true); void load(); }} />
      <Modal
        open={open} title={ticket ? ticket.partner.name : "Tickets"}
        onOpenChange={(next) => { setOpen(next); if (!next && linkedTicket()) window.history.replaceState(null, "", window.location.pathname + window.location.search); }}
        description={ticket ? `${TICKET_TOPICS[ticket.topic]} · Ticket #${ticket.number} · ${ADMIN_STATUS[ticket.status]}` : "Questions from your super distributors, distributors and CSPs."}
      >
        {ticket ? (
          <>
            <Back onClick={() => setOpenId("")} />
            <p className={`mb-4 rounded-xl bg-[#f6f9f7] px-3.5 py-2.5 text-sm ${ui.muted}`}>
              {KIND_LABEL[ticket.partner.kind]}{ticket.partner.under && `, works under ${ticket.partner.under}`} · <a href={`tel:+91${ticket.partner.mobile}`} className="whitespace-nowrap font-medium text-emerald-800 hover:underline">{formatMobile(ticket.partner.mobile)}</a>
            </p>
            <Conversation key={ticket.id} ticket={ticket} relive base={ADMIN_PATH} other={ticket.partner.name} fail={fail} onSent={load}>
              {ticket.status !== "CLOSED" && <button type="button" disabled={closing} onClick={() => void close(ticket)} className={ui.secondary}>Close ticket</button>}
            </Conversation>
          </>
        ) : tickets ? (
          <>
            <Choice label="Which tickets" value={status} onChange={setStatus} className="mb-4" options={(Object.keys(ADMIN_STATUS) as Status[]).map((one) => ({ value: one, label: ADMIN_STATUS[one], count: count(one) }))} />
            <List
              tickets={tickets.filter((one) => one.status === status)} empty={EMPTY[status]} title={(one) => one.partner.name} onOpen={(one) => setOpenId(one.id)}
              chip={(one) => <Chip status={one.status}>{TICKET_TOPICS[one.topic]}</Chip>}
            />
          </>
        ) : <Loading error={error} retry={() => void load()} />}
      </Modal>
    </>
  );
}
