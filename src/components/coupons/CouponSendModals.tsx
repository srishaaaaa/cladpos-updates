import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Image as ImageIcon, MessageCircle, Tag, X } from 'lucide-react'
import { couponShareService } from '../../services/couponShareService'
import { buildCouponMessage, canShareCouponImage, type CouponForMessage } from '../../lib/couponMessage'
import { normalizePhone, toWhatsAppUrl } from '../../lib/phone'
import { lockScroll, unlockScroll } from '../../lib/scrollLock'

export interface ShareableCoupon extends CouponForMessage {
  id: number
}

const inputCls =
  'w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/15 placeholder:font-medium placeholder:text-gray-400'
const labelCls = 'block text-[9px] font-black uppercase tracking-wider text-black mb-1.5'

/** Share the coupon picture itself (not just a link) through the device share sheet, with the message as caption. */
const shareCouponImage = async (imageUrl: string, message: string): Promise<'shared' | 'unsupported' | 'cancelled'> => {
  const response = await fetch(imageUrl)
  const blob = await response.blob()
  const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')
  const file = new File([blob], `coupon.${ext}`, { type: blob.type || 'image/jpeg' })
  if (!navigator.canShare({ files: [file] })) return 'unsupported'
  try {
    await navigator.share({ files: [file], text: message })
    return 'shared'
  } catch (err) {
    return err instanceof DOMException && err.name === 'AbortError' ? 'cancelled' : 'unsupported'
  }
}

export const SendCouponModal: React.FC<{
  coupon: ShareableCoupon
  onClose: () => void
  onSent: (couponId: number) => void
}> = ({ coupon, onClose, onSent }) => {
  const [phone, setPhone] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    lockScroll()
    return () => unlockScroll()
  }, [])

  const prepare = (): string | null => {
    const normalized = normalizePhone(phone)
    if (!normalized) {
      setError('Enter a valid 10-digit mobile number')
      return null
    }
    setError('')
    return normalized
  }

  const send = () => {
    const normalized = prepare()
    if (!normalized) return
    window.open(toWhatsAppUrl(normalized, buildCouponMessage(coupon, name)), '_blank', 'noopener')
    void couponShareService.recordSend(coupon.id, normalized, name).then(() => onSent(coupon.id))
    onClose()
  }

  const sendImage = async () => {
    const normalized = prepare()
    if (!normalized || !coupon.image_url) return
    setBusy(true)
    try {
      const result = await shareCouponImage(coupon.image_url, buildCouponMessage(coupon, name))
      if (result === 'unsupported') {
        setError("This browser can't attach the image. Use \"Send on WhatsApp\": the picture shows in the chat.")
      } else if (result === 'shared') {
        await couponShareService.recordSend(coupon.id, normalized, name)
        onSent(coupon.id)
        onClose()
      }
    } catch {
      setError('Could not load the coupon image. Use "Send on WhatsApp" instead.')
    } finally {
      setBusy(false)
    }
  }

  const expiry = coupon.expiry_date
    ? new Date(coupon.expiry_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : ''

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-2xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="relative overflow-hidden bg-gradient-to-br from-accent/20 via-white to-accent/30 px-5 py-4">
          <div className="pointer-events-none absolute -right-10 -top-12 h-36 w-36 rounded-full bg-accent/15 blur-3xl" />
          <div className="relative flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-accent-light via-accent to-accent-dark text-black shadow-lg shadow-accent/20"><Tag size={18} /></span>
              <div>
                <p className="text-[9px] font-black uppercase tracking-[0.3em] text-accent">Send Privilege</p>
                <h3 className="font-mono text-lg font-black tracking-[0.12em] text-black">{coupon.code}</h3>
              </div>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-accent-dark hover:border-accent-dark hover:text-white transition-colors cursor-pointer"><X size={16} /></button>
          </div>
          <div className="relative mt-3 flex flex-wrap items-center gap-2 text-[10px] font-black uppercase tracking-wider">
            <span className="rounded-lg bg-accent px-2 py-1 text-black">{coupon.percentage}% OFF</span>
            {coupon.min_order_value ? <span className="rounded-lg border border-accent/40 px-2 py-1 text-black/60">Min ₹{Number(coupon.min_order_value).toLocaleString('en-IN')}</span> : null}
            <span className="rounded-lg border border-accent/40 px-2 py-1 text-black/60">{expiry ? `Till ${expiry}` : 'No expiry'}</span>
          </div>
        </div>

        <div className="space-y-4 p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls}>Customer name (optional)</label>
              <input className={inputCls} placeholder="e.g. Arjun" value={name} onChange={e => setName(e.target.value)} />
            </div>
            <div>
              <label className={labelCls}>Mobile number *</label>
              <input
                autoFocus
                type="tel"
                inputMode="numeric"
                className={inputCls}
                placeholder="10-digit number"
                value={phone}
                onChange={e => { setPhone(e.target.value.replace(/[^\d+\s-]/g, '')); setError('') }}
                onKeyDown={e => { if (e.key === 'Enter') send() }}
              />
            </div>
          </div>
          {error && <p className="-mt-2 text-xs font-bold text-red-600">{error}</p>}
          <div className="rounded-xl bg-[#ECE5DD] p-3">
            <p className="mb-2 text-[9px] font-black uppercase tracking-wider text-black/60">WhatsApp Preview</p>
            <div className="ml-auto max-h-48 max-w-[94%] overflow-y-auto rounded-xl rounded-tr-sm bg-[#DCF8C6] px-3 py-2 shadow-sm">
              <pre className="whitespace-pre-wrap break-words font-sans text-[11px] leading-relaxed text-black">{buildCouponMessage(coupon, name)}</pre>
            </div>
          </div>
          <button type="button" onClick={send} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#10B981] py-3 text-[11px] font-black uppercase tracking-wider text-white shadow-md shadow-[#10B981]/30 transition-colors hover:bg-[#059669] cursor-pointer">
            <MessageCircle size={16} /> Send on WhatsApp
          </button>
          {coupon.image_url && canShareCouponImage() && (
            <button type="button" disabled={busy} onClick={() => void sendImage()} className="flex w-full items-center justify-center gap-2 rounded-xl border border-black/10 py-2.5 text-[11px] font-black uppercase tracking-wider text-black hover:bg-gray-50 disabled:opacity-60 cursor-pointer">
              <ImageIcon size={14} /> {busy ? 'Preparing…' : 'Share the coupon image'}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
