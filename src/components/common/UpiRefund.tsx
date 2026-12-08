import { useState } from 'react'
import { BRAND_EN } from '../../lib/brand'
import { formatCurrency } from '../../lib/retail'
import { UPI_ID_FORMAT, useUpiQr } from '../../lib/upiQr'
import { Qr } from './Qr'

/**
 * The UPI panel for money going OUT (a refund, or paying back the difference of an exchange). The QR pays the
 * CUSTOMER, so it needs the customer's UPI ID; the shop's own QR is deliberately never shown here.
 */
export function UpiRefund({ amount, name, phone }: { amount: number; name: string; phone: string }) {
  const [vpa, setVpa] = useState('')
  const id = vpa.trim()
  const ready = UPI_ID_FORMAT.test(id) && amount > 0
  const qr = useUpiQr({ id, name: name || 'Customer', minutes: 5 }, amount, BRAND_EN, 'REF')
  const digits = (phone || '').replace(/\D/g, '').slice(-10)

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3 grid gap-3 lg:grid-cols-2 items-start">
      <div className="min-w-0 space-y-2.5">
      <p className="text-xs text-gray-700">Send <b>{formatCurrency(amount)}</b> to the customer by UPI, then confirm.</p>
      <label className="block">
        <span className="mb-1 block text-[10px] font-black uppercase tracking-wider text-[#374151]">Customer's UPI ID</span>
        <input value={vpa} onChange={(e) => setVpa(e.target.value)} placeholder="e.g. 9876543210@okaxis" autoComplete="off"
          className="h-8 w-full rounded-lg border border-gray-300 bg-white px-2.5 text-xs font-bold text-[#0A0A0A] outline-none focus:border-[#0A0A0A]" />
      </label>
      </div>
      {ready && qr.ready ? (
        <div className="flex items-center gap-3 rounded-xl border border-accent-light bg-accent-soft p-3">
          <div className="w-[110px] shrink-0 rounded-lg border border-black/10 bg-white p-1.5">
            <Qr text={qr.link} className="block h-auto w-full" />
          </div>
          <div className="min-w-0 space-y-1 text-[11px] text-gray-700">
            <p className="text-sm font-black text-[#0A0A0A]">Pay the customer {formatCurrency(amount)}</p>
            <p>Scan this with the <b>shop's</b> UPI app to send the money.</p>
            <p className="break-all">Pays to <b className="text-[#0A0A0A]">{id}</b></p>
          </div>
        </div>
      ) : (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
          Enter the customer's UPI ID to get a QR that pays them{digits.length === 10 ? <>, or send it to their number <b>{digits.slice(0, 5)} {digits.slice(5)}</b></> : null}.
        </p>
      )}
    </div>
  )
}
