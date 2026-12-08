/* eslint-disable react-refresh/only-export-components */
import { Download, Search } from "lucide-react";
import { cx, rangeOf, type Period, type Range } from "./loyaltyKit";

/* The same period bar and search card that Order History uses, shared by the Membership tabs. */

export type PeriodState = { period: Period; from: string; to: string };
export const ALL_TIME: PeriodState = { period: "all", from: "", to: "" };
export const rangeFor = (p: PeriodState): Range => rangeOf(p.period, p.from, p.to);

const LABEL: Record<Exclude<Period, "custom">, string> = { all: "All Time", today: "Today", week: "This Week", month: "This Month", year: "This Year" };

/** Period buttons, From/To dates and the Export CSV button, in the Order History style. */
export function PeriodBar({ value, onChange, onExport, exportDisabled, exportLabel = 'Export CSV' }: { value: PeriodState; onChange: (v: PeriodState) => void; onExport?: () => void; exportDisabled?: boolean; exportLabel?: string }) {
  return (
    <div className="flex w-full flex-wrap items-center gap-3 lg:w-auto">
      <div className="flex max-w-full flex-wrap items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1.5">
        <span className="px-2 text-[9px] font-bold uppercase tracking-wider text-black">Period:</span>
        {(Object.keys(LABEL) as (keyof typeof LABEL)[]).map((p) => (
          <button key={p} onClick={() => onChange({ period: p, from: "", to: "" })}
            className={cx("cursor-pointer rounded-xl px-2.5 py-1.5 text-[10px] font-black uppercase tracking-wider transition-all",
              value.period === p ? "bg-accent-dark text-white shadow-sm" : "text-black hover:bg-black/5")}>
            {LABEL[p]}
          </button>
        ))}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-2xl border border-black/10 bg-white px-3 py-2 shadow-sm">
        <label className="flex items-center gap-1">
          <span className="text-[9px] font-bold uppercase tracking-wider text-black">From:</span>
          <input type="date" value={value.from} max={value.to || undefined} onChange={(e) => onChange({ ...value, period: "custom", from: e.target.value })}
            className="w-[115px] cursor-pointer border-none bg-transparent text-xs font-bold text-black outline-none focus:ring-0" />
        </label>
        <label className="flex items-center gap-1">
          <span className="text-[9px] font-bold uppercase tracking-wider text-black">To:</span>
          <input type="date" value={value.to} min={value.from || undefined} onChange={(e) => onChange({ ...value, period: "custom", to: e.target.value })}
            className="w-[115px] cursor-pointer border-none bg-transparent text-xs font-bold text-black outline-none focus:ring-0" />
        </label>
      </div>
      {onExport && (
        <button onClick={onExport} disabled={exportDisabled}
          className="flex cursor-pointer items-center gap-1.5 rounded-xl border-2 border-accent-dark bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-accent-dark shadow-sm transition-all duration-200 hover:bg-accent-dark hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-accent-dark">
          <Download className="h-3.5 w-3.5" /> {exportLabel}
        </button>
      )}
    </div>
  );
}

/** The white search card holding the filter fields. */
export function FilterCard({ children, cols = 4, footer }: { children: React.ReactNode; cols?: 3 | 4 | 5; footer?: React.ReactNode }) {
  const grid = { 3: "md:grid-cols-3", 4: "md:grid-cols-4", 5: "md:grid-cols-3 xl:grid-cols-5" }[cols];
  return (
    <div className="mb-5 rounded-xl border-2 border-black/10 bg-white p-4 shadow-sm">
      <div className={cx("grid w-full grid-cols-1 gap-3 sm:grid-cols-2", grid)}>{children}</div>
      {footer && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-black/5 pt-3">{footer}</div>}
    </div>
  );
}

const fieldCls = "w-full rounded-lg border border-black/10 bg-white py-1.5 text-xs font-semibold text-black focus:border-accent focus:outline-none";
const Label = ({ children }: { children: React.ReactNode }) => <span className="mb-1 block text-[9px] font-bold uppercase tracking-wider text-black">{children}</span>;

export function FilterText({ label, value, onChange, placeholder, icon }: { label: string; value: string; onChange: (v: string) => void; placeholder: string; icon?: boolean }) {
  return (
    <label className="block">
      <Label>{label}</Label>
      <span className="relative block">
        {icon && <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-black" />}
        <input type="text" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={cx(fieldCls, icon ? "pl-8 pr-3" : "px-3")} />
      </span>
    </label>
  );
}

export function FilterSelect<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { v: T; t: string }[] }) {
  return (
    <label className="block">
      <Label>{label}</Label>
      <select value={value} onChange={(e) => onChange(e.target.value as T)} className={cx(fieldCls, "cursor-pointer px-2")}>
        {options.map((o) => <option key={o.v} value={o.v}>{o.t}</option>)}
      </select>
    </label>
  );
}
