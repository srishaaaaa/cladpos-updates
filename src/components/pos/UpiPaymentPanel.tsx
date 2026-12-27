import { Loader2, MessageCircle, QrCode, Settings } from 'lucide-react'
import { UPI_CHANNELS, spacedPhone, type UpiConfig } from '../../lib/upiQr'
import { UpiQrCard } from '../common/UpiQrCard'

const rupee = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`

/**
 * What the counter shows for a UPI payment: how it came through (kept with the bill), the scan-to-pay QR (or a
 * note to set the UPI ID up), and the WhatsApp payment link.
 * `savedPhone` is the GPay number from Settings, shown when there is no UPI ID yet.
 */
export function UpiPaymentPanel({
  amount, cfg, savedPhone, shop, via, onVia, onOpenSettings, canSendLink, onSendLink, sending, linkSent, heading = 'Collect', wide = false,
}: {
  amount: number
  cfg: UpiConfig | null
  savedPhone: string
  shop: string
  via?: string
  onVia?: (v: string) => void
  onOpenSettings: () => void
  canSendLink: boolean
  onSendLink: () => void
  sending: boolean
  linkSent: boolean
  heading?: string
  /** two columns, for the full width of a window */
  wide?: boolean
}) {
  const viaPicker = via !== undefined && onVia ? (
    <label className="block">
      <span className="mb-1 block text-[10px] font-black uppercase tracking-wider text-[#374151]">UPI payment came through</span>
      <select value={via} onChange={(e) => onVia(e.target.value)} className="h-10 w-full cursor-pointer rounded-xl border border-black/10 bg-white px-3 text-xs font-bold text-[#0A0A0A] outline-none focus:border-accent">
        {UPI_CHANNELS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
      </select>
      <span className="mt-1.5 block text-[10px] leading-snug text-gray-500">Printed on the invoice and kept in reports, so payments from a WhatsApp link, the counter QR and a guest's phone can be told apart.</span>
    </label>
  ) : null
  const qrOrSetup = cfg ? (
    amount > 0 ? <UpiQrCard upi={cfg} amount={amount} shop={shop} label="Scan to pay" /> : null
  ) : (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] font-semibold text-amber-900">
      <p className="flex min-w-0 items-start gap-2"><QrCode size={15} className="mt-0.5 shrink-0 text-amber-700" />
        <span>Add your shop's UPI ID in Store Settings to show a scan-to-pay QR here.{savedPhone && <> Meanwhile the customer can pay to the GPay number <b>{spacedPhone(savedPhone)}</b>.</>}</span>
      </p>
      <button type="button" onClick={onOpenSettings} className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 font-black text-amber-950 hover:bg-amber-100"><Settings size={12} /> Open Store Settings</button>
    </div>
  )
  const linkBox = (
    <div className="flex h-full flex-col gap-2 rounded-xl border border-dashed border-black/15 p-3">
      <span className="block text-[10px] font-black uppercase tracking-wider text-[#374151]">Ask the customer to pay by UPI</span>
      <button type="button" onClick={onSendLink} disabled={!canSendLink || sending}
        className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-emerald-500 bg-white text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50">
        {sending ? <Loader2 size={14} className="animate-spin" /> : <MessageCircle size={14} />} Send payment link on WhatsApp
      </button>
      {linkSent ? (
        <p className="text-[11px] font-semibold text-emerald-700">Link sent. If they pay it, complete the bill.</p>
      ) : !canSendLink ? (
        <p className="text-[10px] leading-snug text-gray-500">Needs the shop's UPI ID, a bill amount and the customer's 10-digit number.</p>
      ) : null}
    </div>
  )

  // Full width of a window: amount on top, the two choices side by side, then the QR (or the setup note).
  if (wide) {
    return (
      <div className="space-y-3 rounded-xl border border-black/10 bg-white p-4">
        <div className="flex items-center justify-between gap-3 border-b border-black/5 pb-3">
          <span className="text-[11px] font-black uppercase tracking-wider text-[#374151]">UPI payment</span>
          <span className="text-xs text-gray-700">{heading} <b className="text-sm text-black">{rupee(amount)}</b> by UPI, then complete the bill.</span>
        </div>
        <div className={`grid items-stretch gap-3 ${viaPicker ? 'md:grid-cols-2' : ''}`}>
          {viaPicker && <div className="rounded-xl border border-black/10 bg-[#FCFCFC] p-3">{viaPicker}</div>}
          {linkBox}
        </div>
        {qrOrSetup}
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-black/10 bg-white p-3 space-y-3">
      <div className="min-w-0 space-y-3">
      <p className="text-xs text-gray-700">{heading} <b>{rupee(amount)}</b> by UPI, then complete the bill.</p>
      {via !== undefined && onVia && (
      <label className="block">
        <span className="mb-1 block text-[10px] font-black uppercase tracking-wider text-[#374151]">UPI payment came through</span>
        <select value={via} onChange={(e) => onVia(e.target.value)} className="h-9 w-full cursor-pointer rounded-xl border border-black/10 bg-white px-3 text-xs font-bold text-[#0A0A0A] outline-none focus:border-accent">
          {UPI_CHANNELS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <span className="mt-1 block text-[10px] text-gray-500">Printed on the invoice and kept in reports, so payments from a WhatsApp link, the counter QR and a guest's phone can be told apart.</span>
      </label>
      )}

      {cfg ? (
        amount > 0 ? <UpiQrCard upi={cfg} amount={amount} shop={shop} label="Scan to pay" /> : null
      ) : (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] font-semibold text-amber-900 space-y-1.5">
          <p className="flex items-start gap-2"><QrCode size={15} className="mt-0.5 shrink-0 text-amber-700" /> <span>Add your shop's UPI ID in Store Settings to show a scan-to-pay QR here.</span></p>
          {savedPhone && <p>Meanwhile the customer can pay to the GPay number <b>{spacedPhone(savedPhone)}</b>.</p>}
          <button type="button" onClick={onOpenSettings} className="inline-flex cursor-pointer items-center gap-1.5 font-black text-amber-950 hover:underline"><Settings size={12} /> Open Store Settings</button>
        </div>
      )}

      </div>
      <div className="space-y-2 rounded-xl border border-dashed border-black/10 p-3">
        <span className="block text-[10px] font-black uppercase tracking-wider text-[#374151]">Ask the customer to pay by UPI</span>
        <button type="button" onClick={onSendLink} disabled={!canSendLink || sending}
          className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-emerald-500 bg-white text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50">
          {sending ? <Loader2 size={14} className="animate-spin" /> : <MessageCircle size={14} />} Send payment link on WhatsApp
        </button>
        {linkSent ? (
          <p className="text-[11px] font-semibold text-emerald-700">Link sent. If they pay it, complete the bill.</p>
        ) : !canSendLink ? (
          <p className="text-[10px] text-gray-500">Needs the shop's UPI ID, a bill amount and the customer's 10-digit number.</p>
        ) : null}
      </div>
    </div>
  )
}
