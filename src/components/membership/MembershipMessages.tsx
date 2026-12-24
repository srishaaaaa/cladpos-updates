/* eslint-disable react-refresh/only-export-components */
import { useCallback, useMemo, useState } from "react";
import { Check, ChevronDown, Copy, MessageCircle, Plus, Trash2 } from "lucide-react";
import type { Member, MemberMessage, MessageKind, Overview } from "../../lib/membershipTypes";
import { cardSendNote, sendCardOnWhatsApp } from "../../lib/memberCardImage";
import { KIND_LABEL, waLink } from "../../lib/membershipMessages";
import { deleteMessagesAction, markMessageAction, markMessagesAction } from "../../services/membershipActions";
import { unwrap } from "../../lib/actionResult";
import { Btn, Empty, card, cx, downloadCsv, fmtDateTime, within } from "./loyaltyKit";
import { FilterCard, FilterSelect, FilterText, rangeFor, type PeriodState } from "./filterBar";

/* The Membership → WhatsApp messages tab: every prepared message (welcome, renewal, upgrade, expiry reminder,
   eligibility, offer) with filters, one-tap send, and tidy-up tools. The period comes from the panel's bar. */

type Status = "waiting" | "failed" | "sent" | "all";
const STATUS_OPTS: { v: Status; t: string }[] = [
  { v: "waiting", t: "Waiting to send" }, { v: "failed", t: "Failed" }, { v: "sent", t: "Sent" }, { v: "all", t: "All messages" },
];
const KIND_OPTS: { v: MessageKind | "all"; t: string }[] = [{ v: "all", t: "All types" }, ...(Object.keys(KIND_LABEL) as MessageKind[]).map((k) => ({ v: k, t: KIND_LABEL[k] }))];
const SORT_OPTS = [{ v: "new", t: "Newest first" }, { v: "old", t: "Oldest first" }] as const;

const STATUS_PILL: Record<MemberMessage["status"], string> = {
  pending: "bg-amber-50 text-amber-800", failed: "bg-red-50 text-red-700", sent: "bg-emerald-50 text-emerald-700",
};
const STATUS_WORD: Record<MemberMessage["status"], string> = { pending: "Waiting", failed: "Failed", sent: "Sent" };

export function exportMessages(list: MemberMessage[]) {
  downloadCsv("membership-messages", [
    ["Prepared", "Customer", "Phone", "Type", "Status", "Sent at", "Message"],
    ...list.map((m) => [fmtDateTime(new Date(m.createdAt).getTime()), m.name, m.phone, KIND_LABEL[m.kind], STATUS_WORD[m.status], m.sentAt ? fmtDateTime(new Date(m.sentAt).getTime()) : "", m.text]),
  ]);
}

export function useMessageFilters(messages: MemberMessage[], period: PeriodState) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [kind, setKind] = useState<MessageKind | "all">("all");
  const [status, setStatus] = useState<Status>("waiting");
  const [sort, setSort] = useState<"new" | "old">("new");

  const range = useMemo(() => rangeFor(period), [period]);
  /** everything that matches the filters except the status, so the status counts stay meaningful */
  const base = useMemo(() => {
    const n = name.trim().toLowerCase();
    const d = phone.replace(/\D/g, "");
    return messages.filter(
      (m) =>
        within(new Date(m.createdAt).getTime(), range) &&
        (kind === "all" || m.kind === kind) &&
        (!n || m.name.toLowerCase().includes(n) || m.text.toLowerCase().includes(n)) &&
        (!d || m.phone.includes(d)),
    );
  }, [messages, range, kind, name, phone]);
  const counts = useMemo(() => ({
    waiting: base.filter((m) => m.status === "pending").length,
    failed: base.filter((m) => m.status === "failed").length,
    sent: base.filter((m) => m.status === "sent").length,
    all: base.length,
  }), [base]);
  const shown = useMemo(() => {
    const list = base.filter((m) => status === "all" || (status === "waiting" ? m.status === "pending" : m.status === status));
    return sort === "new" ? list : [...list].reverse();
  }, [base, status, sort]);

  return { name, setName, phone, setPhone, kind, setKind, status, setStatus, sort, setSort, counts, shown };
}
export type MessageFilters = ReturnType<typeof useMessageFilters>;

export default function MembershipMessages({ f, admin, setData, onNewOffer, members = [], shop = "" }: {
  f: MessageFilters; admin: boolean; setData: React.Dispatch<React.SetStateAction<Overview>>; onNewOffer: () => void;
  /** to attach the membership card to welcome / upgrade / renewal messages */
  members?: Member[]; shop?: string;
}) {
  const [note, setNote] = useState("");
  const hideNote = useCallback(() => setNote(""), []);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { shown, counts } = f;

  const visible = shown.slice(0, 200);
  const pickedShown = visible.filter((m) => picked.has(m.id));
  const allPicked = visible.length > 0 && pickedShown.length === visible.length;

  const replace = (upd: MemberMessage[]) => {
    const byId = new Map(upd.map((u) => [u.id, u]));
    setData((d) => ({ ...d, messages: d.messages.map((x) => byId.get(x.id) ?? x) }));
  };

  /** Opens the WhatsApp chat with the message, then records it as sent (or failed if the browser blocked it). */
  const send = async (m: MemberMessage) => {
    const member = (m.kind === "activation" || m.kind === "upgrade" || m.kind === "renewal") ? members.find((x) => x.id === m.memberId) : undefined;
    let ok: boolean;
    if (member) {
      // welcome / upgrade / renewal: the card picture goes with the message
      const r = await sendCardOnWhatsApp(member, shop, m.phone, m.text).catch(() => "blocked" as const);
      setNote(cardSendNote(r));
      if (r === "cancelled") return;
      ok = r !== "blocked";
    } else {
      ok = !!window.open(waLink(m.phone, m.text), "_blank", "noopener,noreferrer");
    }
    try {
      replace([await unwrap(markMessageAction(m.id, ok ? "sent" : "failed"))]);
    } catch {
      /* the chat is open anyway; the status can be fixed on the next refresh */
    }
  };

  const bulk = async (ids: string[], what: "sent" | "pending" | "delete") => {
    if (!ids.length) return;
    if (what === "delete" && !confirm(`Delete ${ids.length} message${ids.length === 1 ? "" : "s"}? They will not be sent.`)) return;
    setBusy(true);
    try {
      if (what === "delete") {
        const gone = new Set(await unwrap(deleteMessagesAction(ids)));
        setData((d) => ({ ...d, messages: d.messages.filter((x) => !gone.has(x.id)) }));
      } else {
        replace(await unwrap(markMessagesAction(ids, what)));
      }
      setPicked(new Set());
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not update the messages.");
    } finally {
      setBusy(false);
    }
  };

  const copy = async (m: MemberMessage) => {
    try {
      await navigator.clipboard.writeText(m.text);
      setCopied(m.id);
      setTimeout(() => setCopied((c) => (c === m.id ? null : c)), 1500);
    } catch {
      alert("Could not copy. Select the text and copy it by hand.");
    }
  };

  const togglePick = (id: string) => setPicked((p) => {
    const n = new Set(p);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });

  const chip = (s: Status, label: string, n: number, tone: string) => (
    <button key={s} onClick={() => { f.setStatus(s); setPicked(new Set()); }}
      className={cx("flex cursor-pointer items-center gap-2 rounded-xl border px-3.5 py-2 text-[11px] font-extrabold uppercase tracking-wide transition",
        f.status === s ? "border-accent-dark bg-accent-dark text-white" : "border-black/10 bg-white text-slate-700 hover:bg-accent/10")}>
      {label}
      <span className={cx("rounded-full px-2 py-0.5 text-[10px] font-black", f.status === s ? "bg-white/25 text-white" : tone)}>{n}</span>
    </button>
  );

  return (
    <>
      <FilterCard cols={5}>
        <FilterText label="Customer name / text" value={f.name} onChange={f.setName} placeholder="Search name or words..." icon />
        <FilterText label="Customer phone" value={f.phone} onChange={f.setPhone} placeholder="Search phone..." />
        <FilterSelect label="Message type" value={f.kind} onChange={f.setKind} options={KIND_OPTS} />
        <FilterSelect label="Status" value={f.status} onChange={(v) => { f.setStatus(v); setPicked(new Set()); }} options={STATUS_OPTS} />
        <FilterSelect label="Sort" value={f.sort} onChange={f.setSort} options={[...SORT_OPTS]} />
      </FilterCard>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {chip("waiting", "Waiting", counts.waiting, "bg-amber-100 text-amber-800")}
        {chip("failed", "Failed", counts.failed, "bg-red-100 text-red-700")}
        {chip("sent", "Sent", counts.sent, "bg-emerald-100 text-emerald-700")}
        {chip("all", "All", counts.all, "bg-slate-100 text-slate-700")}
        {admin && <Btn onClick={onNewOffer} className="ml-auto h-10 px-4 text-[11px]"><Plus className="h-3.5 w-3.5" /> New offer</Btn>}
      </div>

      <div className={cx(card, "overflow-hidden")}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 bg-[#F6F3E9] px-5 py-3">
          <label className="flex cursor-pointer items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-700">
            <input type="checkbox" checked={allPicked} disabled={!visible.length} onChange={() => setPicked(allPicked ? new Set() : new Set(visible.map((m) => m.id)))} className="h-4 w-4 accent-[rgb(var(--accent-dark-rgb))]" />
            <MessageCircle className="h-4 w-4 text-emerald-600" />
            {pickedShown.length ? `${pickedShown.length} selected` : `${shown.length} message${shown.length === 1 ? "" : "s"}`}
          </label>
          {pickedShown.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Btn disabled={busy} onClick={() => bulk(pickedShown.map((m) => m.id), "sent")} className="h-8 px-3 text-[11px]"><Check className="h-3.5 w-3.5" /> Mark as sent</Btn>
              <Btn disabled={busy} onClick={() => bulk(pickedShown.map((m) => m.id), "pending")} className="h-8 px-3 text-[11px]">Move back to waiting</Btn>
              <Btn disabled={busy} kind="danger" onClick={() => bulk(pickedShown.map((m) => m.id), "delete")} className="h-8 px-3 text-[11px]"><Trash2 className="h-3.5 w-3.5" /> Delete</Btn>
            </div>
          )}
        </div>

        {visible.length === 0 ? (
          <Empty title={counts.all === 0 ? "No messages in this period" : "No message matches these filters"}>
            Membership messages (welcome, renewal, upgrade, expiry reminders, eligibility and offers) are prepared automatically and appear here, ready to send with one tap.
          </Empty>
        ) : (
          <ul className="divide-y divide-black/5">
            {visible.map((m) => {
              const isOpen = openId === m.id;
              return (
                <li key={m.id} className={cx("px-5 py-3", picked.has(m.id) && "bg-accent/10")}>
                  <div className="flex items-start gap-3">
                    <input type="checkbox" checked={picked.has(m.id)} onChange={() => togglePick(m.id)} className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-[rgb(var(--accent-dark-rgb))]" />
                    <button className="min-w-0 flex-1 cursor-pointer text-left" onClick={() => setOpenId(isOpen ? null : m.id)}>
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-bold text-black">
                        {m.name || "Customer"} <span className="font-mono text-[11px] font-medium text-slate-500">{m.phone}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-slate-600">{KIND_LABEL[m.kind]}</span>
                        <span className={cx("rounded px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider", STATUS_PILL[m.status])}>{STATUS_WORD[m.status]}</span>
                        <span className="text-[10.5px] font-semibold text-slate-400">
                          {fmtDateTime(new Date(m.createdAt).getTime())}{m.sentAt ? ` · sent ${fmtDateTime(new Date(m.sentAt).getTime())}` : ""}
                        </span>
                        <ChevronDown className={cx("h-3.5 w-3.5 text-slate-400 transition", isOpen && "rotate-180")} />
                      </p>
                      {isOpen ? (
                        <p className="mt-2 whitespace-pre-line rounded-xl bg-[#F6F3E9] px-4 py-3 text-[12.5px] leading-relaxed text-slate-800">{m.text}</p>
                      ) : (
                        <p className="truncate text-[11.5px] text-slate-500">{m.text.replace(/\n+/g, " ")}</p>
                      )}
                    </button>
                    <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                      <Btn title="Copy the message" onClick={() => copy(m)} className="h-8 w-8 !px-0">{copied === m.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}</Btn>
                      {m.status !== "sent" && <Btn title="Already sent from the phone? Mark it sent without opening WhatsApp" disabled={busy} onClick={() => bulk([m.id], "sent")} className="h-8 w-8 !px-0"><Check className="h-3.5 w-3.5" /></Btn>}
                      <Btn title="Delete" disabled={busy} onClick={() => bulk([m.id], "delete")} className="h-8 w-8 !px-0"><Trash2 className="h-3.5 w-3.5" /></Btn>
                      <Btn kind={m.status === "sent" ? "light" : "green"} onClick={() => send(m)} className="h-8 px-3 text-[11px]">{m.status === "failed" ? "Retry" : m.status === "sent" ? "Send again" : "Send"}</Btn>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {shown.length > visible.length && <p className="border-t border-black/5 px-5 py-2.5 text-[11.5px] text-slate-500">Showing the first {visible.length} of {shown.length}. Narrow the filters or the period to see the rest.</p>}
      </div>
    </>
  );
}
