import { mmss, spacedPhone, useUpiQr, type UpiConfig } from '../../lib/upiQr'
import { Qr } from './Qr'

const rupee = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`

/* Counter screen: a QR the customer scans with any UPI app to pay `amount`. It renews every few minutes.
   The shop's UPI account can't tell the app a payment arrived, so staff look in their UPI app before
   completing the bill. */
export function UpiQrCard({ upi, amount, shop, label, tag = 'POS' }: { upi: UpiConfig; amount: number; shop: string; label: string; tag?: string }) {
  const { link, ref, left, ready } = useUpiQr(upi, amount, shop, tag)
  return (
    <div className="mt-2 flex items-center gap-3 rounded-xl border border-accent-light bg-accent-soft p-3">
      <div className="w-[120px] shrink-0 rounded-lg border border-black/10 bg-white p-1.5 shadow-sm">
        {ready ? <Qr text={link} className="block h-auto w-full" /> : <div className="aspect-square w-full" aria-hidden="true" />}
      </div>
      <div className="min-w-0 space-y-1 text-[11px] text-gray-700">
        <p className="text-sm font-black text-[#0A0A0A]">{label} {rupee(amount)}</p>
        <p>Ask the customer to scan this with any UPI app.</p>
        <p>New QR in <b className="text-[#0A0A0A]">{ready ? mmss(left) : '…'}</b> · note <span className="font-mono">{ref || '…'}</span></p>
        <p className="break-all">Pays to <b className="text-[#0A0A0A]">{upi.id}</b></p>
        {upi.phone && <p>Or pay to the GPay number <b className="text-[#0A0A0A]">{spacedPhone(upi.phone)}</b></p>}
        <p className="text-[10px] text-gray-500">Check your UPI app for the payment, then complete the bill.</p>
      </div>
    </div>
  )
}
