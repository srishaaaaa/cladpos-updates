import { useMemo } from "react";
import { customerStats, prospects, stateOf, todayIST, type Overview } from "../../lib/membershipTypes";
import type { BillRow } from "./MembershipPanel";
import { within, type Range } from "./loyaltyKit";

/* Membership analytics for the Analytics page. Everything is worked out from the bills and memberships already
   stored: nothing is kept twice, so it updates as soon as a bill is completed or a membership changes. */

export type SalesBill = { phone: string; total: number; discount: number; memberNo: string | null; loyaltyDiscount: number };
export type DatedSalesBill = SalesBill & { date: string };

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const pct = (n: number) => `${(Math.round(n * 10) / 10).toLocaleString("en-IN")}%`;

const Card = ({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: string; tone?: "green" | "amber" | "red" }) => (
  <div className="min-w-0 rounded-2xl border border-black/10 bg-white p-5 shadow-sm transition-shadow hover:shadow-md">
    <span className="text-[11px] font-extrabold uppercase tracking-wide text-black">{label}</span>
    <div className={`mt-4 mb-1.5 truncate text-[26px] font-black leading-none tracking-tight ${tone === "green" ? "text-emerald-600" : tone === "amber" ? "text-amber-600" : tone === "red" ? "text-accent-dark" : "text-black"}`}>{value}</div>
    {sub && <div className="truncate text-[10.5px] font-semibold text-black/70">{sub}</div>}
  </div>
);

/** Every box follows the period chosen on the Membership tab (`range` is null for All time):
    member counts are the members who joined in the period (with their status today); renewals, upgrades, fees,
    messages and sales are what happened in the period; eligibility covers the customers who bought in it. */
export default function MembershipAnalytics({ data, allBills, salesBills, range, label }: { data: Overview; allBills: BillRow[]; salesBills: SalesBill[]; range: Range; label: string }) {
  const today = todayIST();
  const { members, plans, events, settings } = data;

  const m = useMemo(() => {
    const inPeriod = (iso: string) => within(new Date(iso).getTime(), range);
    const joined = members.filter((x) => inPeriod(x.joinedAt));
    let active = 0, expired = 0, inactive = 0;
    for (const x of joined) {
      const s = stateOf(x, today);
      if (s === "active") active++;
      else if (s === "expired") expired++;
      else inactive++;
    }
    const newMemberships = events.filter((e) => e.kind === "join" && inPeriod(e.at)).length;
    const renewals = events.filter((e) => e.kind === "renewal");
    const upgrades = events.filter((e) => e.kind === "upgrade");

    // plan breakdown (members by plan)
    const byPlan = new Map<string, number>();
    for (const x of joined) byPlan.set(x.planName || "No plan", (byPlan.get(x.planName || "No plan") ?? 0) + 1);
    const breakdown = [...byPlan.entries()].sort((a, b) => b[1] - a[1]);

    // sales: members versus everyone else
    const phones = new Set(members.map((x) => x.phone));
    const memberSales = salesBills.filter((b) => phones.has(b.phone));
    const otherSales = salesBills.filter((b) => !phones.has(b.phone));
    const sum = (a: SalesBill[]) => a.reduce((t, b) => t + b.total, 0);
    const discountBills = salesBills.filter((b) => b.memberNo);
    const discountTotal = discountBills.reduce((t, b) => t + Math.max(0, b.discount - b.loyaltyDiscount), 0);

    // eligibility + conversion
    const stats = customerStats(allBills, settings.basis);
    const bought = new Set(allBills.filter((b) => inPeriod(b.date)).map((b) => b.phone));
    const pros = prospects({ plans, members, stats }).filter((p) => range === null || bought.has(p.phone));
    const eligible = pros.filter((p) => p.status === "eligible");
    const viaBilling = joined.filter((x) => x.source !== "manual").length;
    const conversion = viaBilling + eligible.length > 0 ? (viaBilling / (viaBilling + eligible.length)) * 100 : 0;

    return {
      registered: joined.length, active, expired, inactive, newMemberships,
      renewals: renewals.filter((e) => inPeriod(e.at)).length, upgrades: upgrades.filter((e) => inPeriod(e.at)).length,
      renewalsAll: renewals.length, upgradesAll: upgrades.length,
      breakdown, memberSales: sum(memberSales), memberAvg: memberSales.length ? sum(memberSales) / memberSales.length : 0,
      otherAvg: otherSales.length ? sum(otherSales) / otherSales.length : 0, memberBillCount: memberSales.length, otherBillCount: otherSales.length,
      discountBills: discountBills.length, discountTotal, pros, eligible: eligible.length, viaBilling, conversion,
      fees: events.filter((e) => e.status === "paid" && inPeriod(e.at)).reduce((t, e) => t + e.amount, 0),
      pendingFees: joined.filter((x) => x.paymentStatus === "pending").length,
      msgs: (() => {
        const list = data.messages.filter((x) => inPeriod(x.createdAt));
        return { total: list.length, sent: list.filter((x) => x.status === "sent").length, waiting: list.filter((x) => x.status === "pending").length, failed: list.filter((x) => x.status === "failed").length };
      })(),
    };
  }, [members, plans, events, allBills, salesBills, settings, today, range, data.messages]);
  const when = label.toLowerCase();
  const per = when;
  const total = m.registered;
  const lift = m.otherAvg > 0 && m.memberAvg > 0 ? ((m.memberAvg - m.otherAvg) / m.otherAvg) * 100 : null;

  return (
    <section className="mb-8">

      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card label="Registered members" value={total.toLocaleString("en-IN")} sub={`joined · ${when}`} />
        <Card label="Active members" value={m.active.toLocaleString("en-IN")} tone="green" sub={`of those who joined · ${when}`} />
        <Card label="Expired members" value={m.expired.toLocaleString("en-IN")} tone="amber" sub={`of those who joined · ${when}`} />
        <Card label="Inactive members" value={m.inactive.toLocaleString("en-IN")} sub={`of those who joined · ${when}`} />
        <Card label="New memberships" value={m.newMemberships.toLocaleString("en-IN")} sub={when} />
        <Card label="Renewals" value={m.renewals.toLocaleString("en-IN")} sub={range === null ? when : `${when} · ${m.renewalsAll} all time`} />
        <Card label="Upgrades" value={m.upgrades.toLocaleString("en-IN")} sub={range === null ? when : `${when} · ${m.upgradesAll} all time`} />
        <Card label="Membership revenue" value={inr(m.fees)} tone="red" sub={`paid fees · ${when}`} />
      </div>

      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm lg:col-span-1">
          <p className="mb-3 text-[11px] font-extrabold uppercase tracking-wide text-black">Members by plan</p>
          {m.breakdown.length === 0 ? (
            <p className="text-[12px] text-slate-500">No members joined in this period.</p>
          ) : (
            <ul className="space-y-2.5">
              {m.breakdown.map(([name, n]) => (
                <li key={name}>
                  <div className="flex justify-between text-[12px] font-semibold text-black"><span>{name}</span><span>{n} · {pct((n / total) * 100)}</span></div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-accent-soft"><div className="h-full rounded-full bg-[#0A0A0A]" style={{ width: `${(n / total) * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="grid grid-cols-2 gap-4 lg:col-span-2">
          <Card label="Member discounts given" value={inr(m.discountTotal)} tone="green" sub={`${m.discountBills} bill${m.discountBills === 1 ? "" : "s"} · ${per}`} />
          <Card label="Sales from members" value={inr(m.memberSales)} sub={`${m.memberBillCount} bill${m.memberBillCount === 1 ? "" : "s"} · ${per}`} />
          <Card label="Avg bill · members" value={inr(m.memberAvg)} tone="green" sub={lift === null ? per : `${lift >= 0 ? "+" : ""}${pct(lift)} vs non-members`} />
          <Card label="Avg bill · non-members" value={inr(m.otherAvg)} sub={`${m.otherBillCount} bill${m.otherBillCount === 1 ? "" : "s"} · ${per}`} />
        </div>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card label="Eligible customers" value={m.eligible.toLocaleString("en-IN")} tone="green" sub={`not enrolled yet · ${when}`} />
        <Card label="Enrolled through billing" value={m.viaBilling.toLocaleString("en-IN")} sub={`single bill or total · ${when}`} />
        <Card label="Upgraded" value={m.upgrades.toLocaleString("en-IN")} sub={`moved to a better plan · ${when}`} />
        <Card label="Conversion" value={pct(m.conversion)} tone="red" sub={`eligible who enrolled · ${when}`} />
      </div>

        <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card label="WhatsApp messages" value={m.msgs.total.toLocaleString("en-IN")} sub={`prepared · ${when}`} />
          <Card label="Messages sent" value={m.msgs.sent.toLocaleString("en-IN")} tone="green" sub={m.msgs.total ? `${pct((m.msgs.sent / m.msgs.total) * 100)} of prepared` : when} />
          <Card label="Messages waiting" value={m.msgs.waiting.toLocaleString("en-IN")} tone="amber" sub={m.msgs.failed ? `${m.msgs.failed} failed` : "ready to send"} />
          <Card label="Fees pending" value={m.pendingFees.toLocaleString("en-IN")} tone="red" sub={`joined ${when} · fee unpaid`} />
        </div>

      <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
        <p className="mb-3 text-[11px] font-extrabold uppercase tracking-wide text-black">Customers near or at a membership threshold</p>
        {m.pros.length === 0 ? (
          <p className="text-[12px] text-slate-500">No customers are close to a plan threshold right now. Plans that qualify by purchases (single bill or total) are set under Membership → Plans.</p>
        ) : (
          <ul className="divide-y divide-black/5">
            {m.pros.slice(0, 10).map((p) => (
              <li key={p.phone} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[12.5px]">
                <span className="font-bold text-black">{p.name || "Customer"} <span className="font-mono text-[11px] font-medium text-slate-500">{p.phone}</span></span>
                <span className={p.status === "eligible" ? "font-bold text-emerald-700" : "text-slate-600"}>
                  {p.status === "eligible" ? `Eligible for ${p.plan.name}` : `${inr(p.remaining)} away from ${p.plan.name}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
