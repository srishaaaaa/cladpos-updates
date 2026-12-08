import { useEffect, useState } from 'react'
import { BRAND_EN } from '../../lib/brand'
import { sendUpiPayLink } from '../../lib/upiShare'
import { useUpiConfig, useUpiStore } from '../../store/upiSettings'
import { UpiPaymentPanel } from '../pos/UpiPaymentPanel'

/**
 * The UPI panel for money coming IN, wherever UPI is chosen: how it came through, the scan-to-pay QR (or the
 * setup note) and the WhatsApp payment link. Pass `via`/`onVia` only where the choice is saved with a bill.
 */
export function UpiCollect({ amount, name, phone, via, onVia, heading, wide }: {
  amount: number
  name: string
  phone: string
  via?: string
  onVia?: (v: string) => void
  heading?: string
  wide?: boolean
}) {
  const cfg = useUpiConfig()
  const savedPhone = useUpiStore((s) => s.upi.phone)
  const [linkSent, setLinkSent] = useState(false)
  useEffect(() => { void useUpiStore.getState().load() }, [])
  const digits = (phone || '').replace(/\D/g, '').slice(-10)

  return (
    <UpiPaymentPanel
      amount={amount} cfg={cfg} savedPhone={savedPhone} shop={BRAND_EN} heading={heading} wide={wide}
      via={via} onVia={onVia}
      onOpenSettings={() => window.open('/dashboard?tab=settings', '_blank')}
      canSendLink={!!cfg && amount > 0 && digits.length === 10}
      onSendLink={() => {
        if (sendUpiPayLink(cfg, amount, name, digits)) {
          setLinkSent(true)
          onVia?.('whatsapp_link')
        }
      }}
      sending={false} linkSent={linkSent}
    />
  )
}
