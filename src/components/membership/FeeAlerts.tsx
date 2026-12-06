/* eslint-disable react-refresh/only-export-components, react-hooks/set-state-in-effect */
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, BellOff, CalendarClock, ChevronRight, IndianRupee, MessageCircle, X } from "lucide-react";
import { PAY_METHOD_LABEL, daysBetween, feesDue, fmtYmd, todayIST, type Member, type MemberEvent, type Overview, type PayMethod } from "../../lib/membershipTypes";
import { msgFee, waLink } from "../../lib/membershipMessages";
import { markMemberPaidAction, setFeeDueAction } from "../../services/membershipActions";
import { unwrap } from "../../lib/actionResult";
import { Btn, Modal, cx, field, labelCls, rupee } from "./loyaltyKit";
import { UpiQrCard } from "../common/UpiQrCard";
import { applyResult } from "./MembershipPanel";

/** A short double beep for the fee alert (plain Web Audio, no files needed). */
function playAlarm() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 0.28].forEach((at) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.22);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + at);
      o.stop(ctx.currentTime + at + 0.25);
    });
    setTimeout(() => void ctx.close(), 900);
  } catch {
    /* the browser blocked sound until the user interacts with the page */
  }
}

/* Pending membership fees: collecting one (cash, UPI with a QR, or card), moving its due date, and the pop-up
   that appears when fees reach their due date (switched on or off in Membership → Settings). */

export type UpiInfo = { id: string; name: string; phone: string; minutes: number } | null;

/** What the member still owes: the newest pending fee record (0 if none was recorded). */
export const owedFor = (events: MemberEvent[], memberId: string) => events.find((e) => e.memberId === memberId && e.status === "pending")?.amount ?? 0;

/** "Due today", "3 days overdue", "due in 4 days". */
export function dueLabel(due: string, today = todayIST()) {
  const d = daysBetween(today, due);
  if (d === 0) return "due today";
  if (d < 0) return `${-d} day${d === -1 ? "" : "s"} overdue`;
  return `due in ${d} day${d === 1 ? "" : "s"}`;
}

export function CollectFeeModal({ m, amount, upi, shop, onClose, onDone }: {
  m: Member; amount: number; upi: UpiInfo; shop: string; onClose: () => void; onDone: (r: Parameters<typeof applyResult>[1]) => void;
}) {
  const [method, setMethod] = useState<PayMethod>("cash");
  const [note, setNote] = useState("");
  const [due, setDue] = useState(m.feeDueDate ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const collect = async () => {
    setBusy(true);
    setErr(null);
    try {
      onDone(await unwrap(markMemberPaidAction(m.id, method, note)));
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Could not record the payment.");
      setBusy(false);
    }
  };
  const moveDue = async () => {
    if (!due || due === m.feeDueDate) return;
    setBusy(true);
    setErr(null);
    try {
      onDone(await unwrap(setFeeDueAction(m.id, due)));
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Could not change the date.");
      setBusy(false);
    }
  };

  return (
    <Modal title={`Collect fee · ${m.name}`} onClose={onClose}
      footer={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="red" disabled={busy} onClick={collect}><IndianRupee className="h-4 w-4" /> {busy ? "Saving…" : `Mark ${amount ? rupee(amount) : "fee"} as paid`}</Btn></>}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-accent-soft px-4 py-3">
          <div>
            <p className="text-[12px] text-slate-600">{m.memberNo} · {m.planName || "Membership"} · +91 {m.phone}</p>
            <p className="mt-0.5 text-[22px] font-black text-black">{amount ? rupee(amount) : "Fee"}</p>
          </div>
          {m.feeDueDate && (
            <span className={cx("rounded-full px-3 py-1 text-[10px] font-black uppercase tracking-wider", m.feeDueDate <= todayIST() ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800")}>
              {fmtYmd(m.feeDueDate)} · {dueLabel(m.feeDueDate)}
            </span>
          )}
        </div>

        <div>
          <p className={labelCls}>Paid by</p>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(PAY_METHOD_LABEL) as PayMethod[]).map((k) => (
              <button key={k} type="button" onClick={() => setMethod(k)}
                className={cx("cursor-pointer rounded-xl border px-3 py-2.5 text-[12px] font-extrabold uppercase tracking-wide transition",
                  method === k ? "border-accent bg-[#0A0A0A] text-white" : "border-black/10 bg-white text-slate-700 hover:bg-accent-soft")}>
                {PAY_METHOD_LABEL[k]}
              </button>
            ))}
          </div>
        </div>

        {method === "upi" && (upi?.id && amount > 0
          ? <UpiQrCard upi={upi} amount={amount} shop={shop} label="Membership fee" tag="MBR" />
          : <p className="rounded-xl bg-amber-50 px-4 py-3 text-[12px] font-semibold text-amber-900">{upi?.id ? "There is no amount to show a QR for." : "Add the shop's UPI ID in Settings to show a payment QR here."} Check the UPI app for the payment, then mark it paid.</p>)}

        <div>
          <label className={labelCls}>Note (optional)</label>
          <input className={field} maxLength={120} placeholder="e.g. UPI ref no. or who collected it" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>

        <div className="rounded-xl border border-dashed border-black/15 px-4 py-3">
          <p className={labelCls}>Not paying today? Move the due date</p>
          <div className="flex gap-2">
            <input type="date" className={field} value={due} min={todayIST()} onChange={(e) => setDue(e.target.value)} />
            <Btn disabled={busy || !due || due === m.feeDueDate} onClick={moveDue} className="shrink-0"><CalendarClock className="h-4 w-4" /> Save date</Btn>
          </div>
        </div>
        {err && <p className="rounded-xl bg-red-50 px-4 py-3 text-[12.5px] font-bold text-red-700">{err}</p>}
      </div>
    </Modal>
  );
}

/** The WhatsApp chat with a fee reminder, ready to send. */
export function feeReminder(m: Member & { feeDueDate: string }, amount: number, shop: string) {
  window.open(waLink(m.phone, msgFee({ shop, name: m.name, plan: m.planName || "Membership", memberNo: m.memberNo, amount, dueDate: m.feeDueDate })), "_blank", "noopener,noreferrer");
}

const ACK_KEY = "pos_fee_alert_ack";
/** Fired by Settings after the membership fee alert settings are saved (detail: the new MemberSettings). */
export const MEMBER_SETTINGS_EVENT = "pos:member-settings";

/** Pops up once a day (and again whenever another fee becomes due) while any pending fee has reached its due date. */
export function FeeDuePopup({ data, setData, upi, shop, onOpenMembership }: {
  data: Overview; setData: React.Dispatch<React.SetStateAction<Overview>>; upi: UpiInfo; shop: string; onOpenMembership: () => void;
}) {
  const today = todayIST();
  const due = useMemo(() => (data.settings.feeAlerts ? feesDue(data.members, today) : []), [data.members, data.settings.feeAlerts, today]);
  const sig = `${today}|${due.map((m) => `${m.id}:${m.feeDueDate}`).join(",")}`;
  const [ack, setAck] = useState<string | null>(null);
  const [collecting, setCollecting] = useState<Member | null>(null);

  useEffect(() => {
    try {
      setAck(localStorage.getItem(ACK_KEY) ?? "");
    } catch {
      setAck("");
    }
  }, []);

  // Acknowledged today with the same people due → stay quiet. A new name (or a new day) shows it again.
  const seen = ack === null || (ack.startsWith(`${today}|`) && due.every((m) => ack.includes(`${m.id}:${m.feeDueDate}`)));
  const showing = due.length > 0 && !seen;
  const sound = data.settings.feeAlertSound;
  useEffect(() => {
    if (showing && sound) playAlarm();
  }, [showing, sound]);
  const dismiss = () => {
    try {
      localStorage.setItem(ACK_KEY, sig);
    } catch {
      /* private mode: it just shows again next time */
    }
    setAck(sig);
  };

  if (!due.length || (seen && !collecting)) return null;
  const total = due.reduce((t, m) => t + owedFor(data.events, m.id), 0);

  return (
    <>
      {!seen && (
        <div className="fixed inset-0 z-[105] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px] animate-in fade-in duration-200">
          <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-amber-300 bg-white shadow-2xl">
            <div className="flex items-center gap-3 bg-gradient-to-r from-[#0A0A0A] to-amber-600 px-5 py-4 text-white">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/20"><AlertTriangle className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1">
                <p className="text-[16px] font-black">Membership fees due</p>
                <p className="text-[12px] font-semibold text-white/85">{due.length} member{due.length === 1 ? "" : "s"} · {rupee(total)} to collect</p>
              </div>
              <button onClick={dismiss} aria-label="Close" className="cursor-pointer rounded-full p-1.5 hover:bg-white/15"><X className="h-4 w-4" /></button>
            </div>
            <ul className="flex-1 space-y-2.5 overflow-y-auto bg-white px-4 py-4">
              {due.map((m) => {
                const amt = owedFor(data.events, m.id);
                return (
                  <li key={m.id} className="rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-black uppercase text-black">{m.name}</p>
                        <p className="text-[11.5px] text-slate-600">{m.memberNo} · {m.planName || "Membership"} · +91 {m.phone}</p>
                      </div>
                      <div className="text-right">
                        <span className="rounded-full bg-[#0A0A0A] px-2.5 py-0.5 text-[11px] font-black text-white">{amt ? rupee(amt) : "Fee"}</span>
                        <p className="mt-1 text-[10.5px] font-bold text-red-700">{fmtYmd(m.feeDueDate)} · {dueLabel(m.feeDueDate, today)}</p>
                      </div>
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <Btn kind="red" onClick={() => setCollecting(m)} className="h-8 px-3 text-[11px]"><IndianRupee className="h-3.5 w-3.5" /> Collect</Btn>
                      <Btn kind="green" onClick={() => feeReminder(m, amt, shop)} className="h-8 px-3 text-[11px]"><MessageCircle className="h-3.5 w-3.5" /> WhatsApp reminder</Btn>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/10 px-5 py-3.5">
              <button onClick={() => { dismiss(); onOpenMembership(); }} className="cursor-pointer text-[11px] font-extrabold uppercase tracking-wide text-accent-dark hover:underline">Open Membership</button>
              <Btn kind="red" onClick={dismiss} className="h-10 px-4"><BellOff className="h-4 w-4" /> Remind me tomorrow <ChevronRight className="h-4 w-4" /></Btn>
            </div>
          </div>
        </div>
      )}
      {collecting && (
        <CollectFeeModal m={collecting} amount={owedFor(data.events, collecting.id)} upi={upi} shop={shop} onClose={() => setCollecting(null)}
          onDone={(r) => { setData((d) => applyResult(d, r)); setCollecting(null); }} />
      )}
    </>
  );
}
