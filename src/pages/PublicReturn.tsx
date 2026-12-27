import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Copy, Printer } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { toReturn } from '../services/returnService'
import { ReturnInvoice } from '../components/orders/ReturnInvoice'
import type { OrderReturn } from '../lib/returns'

/** Public page of a return / exchange note (the link sent to the customer on WhatsApp). */
export default function PublicReturn() {
  const { no = '' } = useParams()
  const [ret, setRet] = useState<OrderReturn | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!isSupabaseConfigured) { setState('missing'); return }
    const code = decodeURIComponent(no).trim().replace(/^#/, '')
    void supabase.from('order_returns').select('*').eq('return_no', code).maybeSingle().then(({ data }) => {
      if (data) { setRet(toReturn(data as Record<string, unknown>)); setState('ready') } else setState('missing')
    })
  }, [no])

  if (state === 'loading') {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#f9faf6] p-4">
        <span className="mb-4 h-10 w-10 animate-spin rounded-full border-4 border-accent-light border-t-[#0A0A0A]" />
        <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Loading return invoice...</p>
      </div>
    )
  }
  if (state === 'missing' || !ret) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#f9faf6] p-6 text-center">
        <div className="w-full max-w-md rounded-2xl border border-accent-light/40 bg-white p-8 shadow-sm">
          <p className="text-lg font-black text-black">Return invoice not found</p>
          <p className="mt-2 text-sm text-gray-600">Please check the link, or contact the shop.</p>
        </div>
      </div>
    )
  }
  return (
    <div className="min-h-[100dvh] bg-white px-3 py-6 sm:px-6 print:p-0">
      <div className="mx-auto mb-5 flex max-w-4xl items-center justify-end gap-2 rounded-xl border border-black/10 bg-white p-4 print:hidden">
        <button type="button" onClick={() => { void navigator.clipboard?.writeText(window.location.href).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }) }}
          className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-black/10 bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-black/5">
          <Copy size={15} /> {copied ? 'Copied' : 'Copy Link'}
        </button>
        <button type="button" onClick={() => window.print()} className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-accent-dark px-4 py-2 text-sm font-bold text-white hover:brightness-90">
          <Printer size={15} /> Print
        </button>
      </div>
      <div className="mx-auto max-w-4xl"><ReturnInvoice ret={ret} /></div>
    </div>
  )
}
