import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { BRAND_EN } from '../lib/brand'
import { readPayToken } from '../lib/payLink'
import { UPI_ID_FORMAT, mmss, spacedPhone, useUpiQr } from '../lib/upiQr'
import { useUpiStore } from '../store/upiSettings'
import { Qr } from '../components/common/Qr'

const rupee = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`

function Message({ text }: { text: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-accent-soft p-6 text-center">
      <h1 className="mb-1 text-base font-black text-[#0A0A0A]">{BRAND_EN}</h1>
      <p className="max-w-sm text-sm text-gray-600">{text}</p>
    </div>
  )
}

/* The page behind the WhatsApp payment link: the amount, the shop's UPI ID, app buttons and a QR. */
export default function PayPage() {
  const { token = '' } = useParams()
  const upi = useUpiStore((s) => s.upi)
  const loaded = useUpiStore((s) => s.loaded)
  const [copied, setCopied] = useState('')
  const r = readPayToken(token)
  const valid = UPI_ID_FORMAT.test(upi.id)
  const { link, apps, ref, left, ready } = useUpiQr({ id: upi.id, name: upi.name || BRAND_EN, minutes: upi.minutes }, r.ok ? r.link.a : 0, BRAND_EN, 'W')

  useEffect(() => { void useUpiStore.getState().load() }, [])

  if (!r.ok) return <Message text={r.expired ? 'This payment link has expired. Please ask the counter for a new one.' : "This payment link isn't valid. Please ask the counter for a new one."} />
  if (!loaded && !valid) return <Message text="Loading…" />
  if (!valid) return <Message text="Online payment isn't switched on for this shop right now. Please pay at the counter." />

  const copy = async (what: string, v: string) => {
    try { await navigator.clipboard.writeText(v); setCopied(what); setTimeout(() => setCopied(''), 2000) } catch { /* the browser blocked it */ }
  }
  const { a: amount, n: name } = r.link
  const appBtn = 'inline-flex h-11 items-center justify-center rounded-xl px-1 text-sm font-bold text-white aria-disabled:opacity-50'

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-accent-soft px-4 py-10 text-gray-900">
      <div className="w-full max-w-sm overflow-hidden rounded-3xl bg-white shadow-xl">
        <div className="bg-[#0A0A0A] p-6 text-center text-white">
          <p className="text-[12px] font-extrabold uppercase tracking-[0.2em] text-accent">{BRAND_EN}</p>
          <p className="mt-1 text-sm text-white/80">{name ? `Hi ${name.split(' ')[0]}, your bill` : 'Your bill'}</p>
          <p className="mt-1 text-[44px] font-black leading-none">{rupee(amount)}</p>
        </div>
        <div className="space-y-4 p-6 text-center">
          <p className="text-[13px] font-bold text-gray-700">Google Pay, PhonePe and Paytm open with the payee, amount and note filled in.</p>
          <div className="grid grid-cols-3 gap-2">
            <a href={ready ? apps.gpay : undefined} aria-disabled={!ready} className={`${appBtn} bg-[#1a73e8]`}>Google Pay</a>
            <a href={ready ? apps.phonepe : undefined} aria-disabled={!ready} className={`${appBtn} bg-[#5f259f]`}>PhonePe</a>
            <a href={ready ? apps.paytm : undefined} aria-disabled={!ready} className={`${appBtn} bg-[#00b9f1]`}>Paytm</a>
          </div>
          <div className="mx-auto w-52 rounded-2xl border border-gray-200 bg-white p-2">
            {ready ? <Qr text={link} className="block h-auto w-full" /> : <div className="aspect-square w-full" aria-hidden="true" />}
          </div>
          <p className="text-xs text-gray-500">Tap your app: it opens with the amount ready. If it can't, scan the QR or enter the UPI ID in the app. New QR in <b>{ready ? mmss(left) : '…'}</b>.</p>
          <dl className="space-y-2 rounded-2xl bg-accent-soft p-4 text-left text-[13px]">
            <div className="flex items-center justify-between gap-3"><dt className="text-gray-500">Pay to</dt><dd className="font-bold">{upi.name || BRAND_EN}</dd></div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-gray-500">UPI ID</dt>
              <dd className="flex items-center gap-2 font-bold">{upi.id}
                <button type="button" onClick={() => void copy('id', upi.id)} className="rounded-full border border-gray-300 px-2.5 py-0.5 text-[11px] font-bold text-gray-700 cursor-pointer">{copied === 'id' ? 'Copied ✓' : 'Copy'}</button></dd>
            </div>
            {upi.phone && (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-gray-500">GPay number</dt>
                <dd className="flex items-center gap-2 font-bold">{spacedPhone(upi.phone)}
                  <button type="button" onClick={() => void copy('phone', upi.phone)} className="rounded-full border border-gray-300 px-2.5 py-0.5 text-[11px] font-bold text-gray-700 cursor-pointer">{copied === 'phone' ? 'Copied ✓' : 'Copy'}</button></dd>
              </div>
            )}
            <div className="flex items-center justify-between gap-3"><dt className="text-gray-500">Amount</dt><dd className="font-bold">{rupee(amount)}</dd></div>
            <div className="flex items-center justify-between gap-3"><dt className="text-gray-500">Note</dt><dd className="font-mono text-[12px]">{ref || '…'}</dd></div>
          </dl>
          <p className="text-xs text-gray-500">After paying, show the confirmation on your phone at the counter.</p>
        </div>
      </div>
    </div>
  )
}
