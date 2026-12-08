import React from 'react'
import { createPortal } from 'react-dom'
import { Plus, Search, Trash2, X } from 'lucide-react'
import { formatCurrency } from '../../lib/retail'
import { DraftNumber } from '../common/DraftNumber'
import { PAYMENT_MODES, SPLIT_PARTS } from '../../lib/paymentModes'

/* One look for the Return / Refund, Exchange and Edit bill windows: the same frame, section cards, field height
   (36px), label style and column widths, so everything lines up across all three. */

export const fieldCls =
  'w-full min-w-0 h-8 px-2.5 rounded-lg border border-gray-300 bg-white text-xs font-semibold text-gray-900 outline-none focus:border-[#0A0A0A] disabled:bg-gray-50 disabled:text-gray-500 placeholder:font-normal placeholder:text-gray-400'
export const labelCls = 'block text-[10px] font-black tracking-wider text-[#0A0A0A] uppercase mb-1'

/** The window: header with icon and title, a scrolling body, and a footer for the buttons. */
export const ModalFrame: React.FC<{
  icon: React.ReactNode
  title: string
  onClose: () => void
  children: React.ReactNode
  footer: React.ReactNode
}> = ({ icon, title, onClose, children, footer }) =>
  createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-xs p-2 sm:p-4">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="relative z-10 w-full max-w-5xl max-h-[94dvh] bg-white rounded-2xl overflow-hidden shadow-2xl flex flex-col border border-black/10">
        <div className="shrink-0 h-14 px-4 border-b border-black/10 bg-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0 text-accent">
            {icon}
            <h3 className="text-base font-black tracking-tight text-black truncate">{title}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 shrink-0 rounded-xl border border-black/10 bg-white hover:bg-accent-dark hover:border-accent-dark hover:text-white flex items-center justify-center cursor-pointer text-black transition-colors">
            <X size={15} />
          </button>
        </div>
        <div className="overflow-y-auto min-h-0 flex-1 p-3 space-y-2.5">{children}</div>
        <div className="shrink-0 px-4 py-2.5 border-t border-gray-100 bg-white flex items-center justify-end gap-2">{footer}</div>
      </div>
    </div>,
    document.body,
  )

export const CancelButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button type="button" onClick={onClick} className="h-8 px-4 rounded-lg border border-gray-300 text-xs font-bold text-gray-800 hover:bg-gray-50 cursor-pointer">Cancel</button>
)
export const PrimaryButton: React.FC<{ onClick: () => void; disabled?: boolean; children: React.ReactNode }> = ({ onClick, disabled, children }) => (
  <button type="button" disabled={disabled} onClick={onClick} className="h-8 px-5 rounded-lg bg-[#0A0A0A] text-accent text-xs font-black tracking-wide disabled:opacity-50 cursor-pointer">{children}</button>
)

export const ErrorBanner: React.FC<{ text: string }> = ({ text }) => (
  <div className="flex items-start gap-2 text-xs font-bold text-rose-800 bg-rose-50 border border-rose-200 px-3 py-2 rounded-lg">{text}</div>
)

/** A titled card; every block in the windows is one of these. */
export const Section: React.FC<{ title: React.ReactNode; right?: React.ReactNode; tone?: 'plain' | 'accent' | 'soft'; className?: string; children: React.ReactNode }> = ({ title, right, tone = 'plain', className = '', children }) => (
  <section className={`min-w-0 rounded-xl border p-2.5 ${tone === 'accent' ? 'border-accent-light bg-accent-soft' : tone === 'soft' ? 'border-gray-200 bg-[#FAFAF8]' : 'border-gray-200 bg-white'} ${className}`}>
    <div className="mb-1.5 flex items-center justify-between gap-2 min-h-[16px]">
      <h4 className="flex items-center gap-1.5 text-[10px] font-black tracking-wider text-[#0A0A0A] uppercase">{title}</h4>
      {right}
    </div>
    {children}
  </section>
)

/** The window's body: items on the left, options and totals on the right (one column on a phone). */
export const Columns: React.FC<{ left: React.ReactNode; right: React.ReactNode }> = ({ left, right }) => (
  <div className="grid gap-2.5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] items-stretch">
    <div className="modal-col min-w-0 flex flex-col gap-2.5">{left}</div>
    <div className="modal-col min-w-0 flex flex-col gap-2.5">{right}</div>
  </div>
)

/** A full-width block under the columns (the UPI panel); it scrolls into view when it appears. */
export const BelowColumns: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div ref={(el) => { if (el && !el.dataset.shown) { el.dataset.shown = '1'; window.setTimeout(() => el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 50) } }}>{children}</div>
)

export const SumRow: React.FC<{ label: React.ReactNode; value: React.ReactNode; tone?: 'plain' | 'good'; strong?: boolean }> = ({ label, value, tone = 'plain', strong = false }) => (
  <div className={`flex items-center justify-between gap-3 text-xs ${strong ? 'font-black text-[#0A0A0A] text-[13px] pt-1.5 mt-1 border-t border-gray-200' : 'font-bold'} ${tone === 'good' ? 'text-green-700' : strong ? '' : 'text-gray-700'}`}>
    <span className="min-w-0">{label}</span>
    <span className="shrink-0 tabular-nums">{value}</span>
  </div>
)

/* ----------------------------------------------------------------- add an item (search + manual) */
export type SearchResult = { id: string; label: string; price: number; stock: number; add: () => void }

export const AddItemCard: React.FC<{
  title?: string
  search: string
  onSearch: (v: string) => void
  results: SearchResult[]
  manual: { name: string; qty: string; price: string }
  onManual: (next: { name: string; qty: string; price: string }) => void
  onAddManual: () => void
}> = ({ title = 'Add product', search, onSearch, results, manual, onManual, onAddManual }) => (
  <Section title={<><Plus size={12} /> {title}</>} tone="accent">
    <div className="space-y-2">
      <div>
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input className={`${fieldCls} pl-9`} value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search name or barcode" />
        </div>
        {results.length > 0 && (
          <div className="mt-1 rounded-lg border border-gray-200 bg-white max-h-52 overflow-y-auto">
            {results.map((res) => (
              <button key={res.id} type="button" onClick={res.add} className="w-full text-left px-3 py-2 border-t border-gray-100 first:border-t-0 hover:bg-accent-soft flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-xs font-bold text-[#0A0A0A] truncate">{res.label}</span>
                <span className="text-[11px] font-semibold text-gray-500 shrink-0">{formatCurrency(res.price)} · stock {res.stock}</span>
              </button>
            ))}
          </div>
        )}
        {search.trim().length >= 1 && results.length === 0 && (
          <p className="mt-1 rounded-lg border border-dashed border-gray-300 bg-white px-3 py-2 text-[11px] font-semibold text-gray-500">No product matches “{search.trim()}”. You can add it as a manual item below.</p>
        )}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_56px_84px_auto] gap-1.5">
        <input className={fieldCls} value={manual.name} onChange={(e) => onManual({ ...manual, name: e.target.value })} placeholder="Manual item name" />
        <input type="number" min="1" className={`${fieldCls} text-center`} value={manual.qty} onChange={(e) => onManual({ ...manual, qty: e.target.value })} placeholder="Qty" />
        <input type="number" min="0" className={`${fieldCls} text-right`} value={manual.price} onChange={(e) => onManual({ ...manual, price: e.target.value })} placeholder="Price" />
        <button type="button" onClick={onAddManual} className="h-8 px-3 rounded-lg bg-[#0A0A0A] text-accent text-xs font-black inline-flex items-center gap-1 cursor-pointer"><Plus size={13} /> Add</button>
      </div>
    </div>
  </Section>
)

/* ----------------------------------------------------------------- the items on a bill */
export type ItemRow = { key: string; name: string; is_manual?: boolean; quantity: number; base_price: number; line_total: number }

const ITEM_COLS = 'sm:grid-cols-[minmax(0,1fr)_60px_84px_80px_32px]'

export const ItemRows: React.FC<{
  rows: ItemRow[]
  locked?: boolean
  emptyText?: string
  onName: (key: string, name: string) => void
  onQty: (key: string, qty: number) => void
  onPrice: (key: string, price: number) => void
  onRemove: (key: string) => void
}> = ({ rows, locked = false, emptyText = 'No items yet.', onName, onQty, onPrice, onRemove }) => (
  <div className="rounded-lg border border-gray-200 overflow-hidden">
    <div className={`hidden sm:grid ${ITEM_COLS} gap-2 px-2.5 h-7 items-center bg-gray-50 text-[10px] font-black uppercase tracking-wider text-gray-600`}>
      <span>Item</span><span className="text-center">Qty</span><span className="text-right">Price (₹)</span><span className="text-right">Total</span><span />
    </div>
    {rows.map((r) => (
      <div key={r.key} className={`grid grid-cols-2 ${ITEM_COLS} gap-2 items-center px-2.5 py-1.5 border-t border-gray-100 first:border-t-0 sm:first:border-t`}>
        <div className="col-span-2 sm:col-span-1 min-w-0">
          {r.is_manual ? (
            <input className={fieldCls} disabled={locked} value={r.name} onChange={(e) => onName(r.key, e.target.value)} />
          ) : (
            <p className="text-xs font-bold text-[#0A0A0A] truncate" title={r.name}>{r.name}</p>
          )}
          {r.is_manual && <span className="text-[10px] font-bold text-gray-500">Manual item (no stock)</span>}
        </div>
        <DraftNumber min="1" step="1" disabled={locked} className={`${fieldCls} text-center`} value={r.quantity} onValue={(n) => onQty(r.key, n)} />
        <DraftNumber min="0" step="0.01" disabled={locked} className={`${fieldCls} text-right`} value={r.base_price} onValue={(n) => onPrice(r.key, n)} />
        <span className="text-xs font-black text-right text-[#0A0A0A] tabular-nums">{formatCurrency(r.line_total)}</span>
        <button type="button" disabled={locked} onClick={() => onRemove(r.key)} aria-label="Remove item" className="w-8 h-8 rounded-lg border border-rose-100 text-rose-500 hover:bg-rose-50 flex items-center justify-center cursor-pointer justify-self-end disabled:opacity-40">
          <Trash2 size={14} />
        </button>
      </div>
    ))}
    {rows.length === 0 && <p className="px-3 py-4 text-xs font-semibold text-gray-500">{emptyText}</p>}
  </div>
)

/* ----------------------------------------------------------------- payment: modes + split amounts */
export const PaymentPicker: React.FC<{
  value: string
  onChange: (id: 'cash' | 'card' | 'qr' | 'split') => void
  split: { cash: string; card: string; qr: string }
  onSplit: (next: { cash: string; card: string; qr: string }) => void
  splitDiff: number
  matchText: string
  shortText: (n: number) => string
  overText: (n: number) => string
}> = ({ value, onChange, split, onSplit, splitDiff, matchText, shortText, overText }) => (
  <div>
    <div className="grid grid-cols-4 gap-1.5">
      {PAYMENT_MODES.map((m) => (
        <button key={m.id} type="button" onClick={() => onChange(m.id)}
          className={`h-8 rounded-lg text-[10px] font-black uppercase tracking-wide border-2 cursor-pointer transition-colors ${value === m.id ? 'bg-[#0A0A0A] text-accent border-[#0A0A0A]' : 'bg-white text-[#374151] border-gray-200 hover:border-gray-300'}`}>
          {m.label}
        </button>
      ))}
    </div>
    {value === 'split' && (
      <div className="mt-2 grid grid-cols-3 gap-2">
        {SPLIT_PARTS.map((p) => (
          <div key={p.id}>
            <span className="block text-[10px] font-black text-[#0A0A0A] mb-1">{p.label}</span>
            <input type="number" min="0" step="0.01" className={`${fieldCls} text-right`} value={split[p.id]} placeholder="0.00" onChange={(e) => onSplit({ ...split, [p.id]: e.target.value })} />
          </div>
        ))}
        <p className={`col-span-3 text-[11px] font-black ${Math.abs(splitDiff) <= 0.004 ? 'text-emerald-700' : 'text-amber-700'}`}>
          {Math.abs(splitDiff) <= 0.004 ? matchText : splitDiff > 0 ? shortText(splitDiff) : overText(-splitDiff)}
        </p>
      </div>
    )}
  </div>
)
