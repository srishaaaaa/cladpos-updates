import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Loader2, MapPin, Phone } from 'lucide-react'
import { BRAND_ADDRESS, BRAND_EN, BRAND_PRIMARY_PHONE_DISPLAY } from '../lib/brand'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

/* The customer's membership card, opened from the link in the WhatsApp welcome message.
   The link carries the member's random id, never the CL- number, so cards can't be guessed. */

type Card = { memberNo: string; name: string; plan: string; discountPct: number; expiresAt: string | null; active: boolean }

const fmtDate = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

const PAGE_BG = 'bg-[radial-gradient(ellipse_at_top,#2A2214_0%,#0B0A08_45%,#050505_100%)]'

export default function MemberCardPage() {
  const { id = '' } = useParams()
  const shop = BRAND_EN
  const [card, setCard] = useState<Card | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading')

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      if (!isSupabaseConfigured || !id) { setState('missing'); return }
      const { data: m } = await supabase.from('memberships')
        .select('member_no, name, plan_id, plan_name, expires_at, status').eq('id', id).maybeSingle()
      if (!m) { if (!cancelled) setState('missing'); return }
      let discountPct = 0
      if (m.plan_id) {
        const { data: p } = await supabase.from('membership_plans').select('discount_pct').eq('id', m.plan_id).maybeSingle()
        discountPct = Number(p?.discount_pct) || 0
      }
      const expired = !!m.expires_at && new Date(`${String(m.expires_at).slice(0, 10)}T23:59:59`) < new Date()
      if (cancelled) return
      setCard({
        memberNo: String(m.member_no), name: String(m.name || ''), plan: String(m.plan_name || 'Member'), discountPct,
        expiresAt: m.expires_at ? String(m.expires_at) : null, active: m.status === 'active' && !expired,
      })
      setState('ready')
    }
    load().catch(() => { if (!cancelled) setState('missing') })
    return () => { cancelled = true }
  }, [id])

  return (
    <div className={`min-h-dvh ${PAGE_BG} flex flex-col items-center justify-center px-4 py-10 text-white`}>
      <p className="mb-6 text-[11px] font-black uppercase tracking-[0.35em] text-[#C9A13B]">{shop}</p>

      {state === 'loading' && <Loader2 className="h-6 w-6 animate-spin text-[#C9A13B]" />}

      {state === 'missing' && (
        <p className="max-w-xs text-center text-sm font-semibold text-white/70">This membership card could not be found. Please contact the store.</p>
      )}

      {state === 'ready' && card && (
        <>
          <div className={`relative w-full max-w-[380px] aspect-[1.6/1] overflow-hidden rounded-2xl bg-gradient-to-br from-[#F3DFA2] via-[#C9A13B] to-[#7A5A14] p-6 text-[#1C1406] shadow-[0_30px_80px_-20px_rgba(201,161,59,0.55)] ring-1 ring-[#F3DFA2]/40 ${card.active ? '' : 'grayscale-[40%] opacity-80'}`}>
            <div className="pointer-events-none absolute -right-20 -top-20 h-56 w-56 rounded-full bg-white/30 blur-2xl" />
            <div className="pointer-events-none absolute -bottom-24 -left-10 h-48 w-48 rounded-full bg-[#7A5A14]/40 blur-2xl" />
            <div className="relative flex h-full flex-col justify-between">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[12px] font-extrabold uppercase tracking-[0.22em]">{shop}</p>
                  <p className="mt-0.5 text-[9px] font-bold uppercase tracking-[0.32em] text-[#1C1406]/70">Premium membership</p>
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider ${card.active ? 'bg-[#1C1406] text-[#F3DFA2]' : 'bg-black/20'}`}>
                  {card.active ? 'Active' : 'Inactive'}
                </span>
              </div>
              <div>
                <p className="font-mono text-[24px] font-black tracking-[0.14em]">{card.memberNo}</p>
                <p className="mt-1 text-[18px] font-extrabold leading-tight">{card.name}</p>
              </div>
              <div className="flex items-end justify-between gap-3 text-[11px] text-[#1C1406]/85">
                <span className="font-black uppercase tracking-wider">{card.plan}</span>
                <span>{card.expiresAt ? `Valid until ${fmtDate(card.expiresAt)}` : 'No expiry'}</span>
              </div>
            </div>
          </div>

          {card.discountPct > 0 && (
            <div className="mt-6 rounded-xl border border-[#C9A13B]/30 bg-white/[0.04] px-5 py-3 text-center">
              <p className="text-[10px] font-black uppercase tracking-[0.25em] text-[#C9A13B]">Member discount</p>
              <p className="mt-1 text-2xl font-black text-[#F3DFA2]">{card.discountPct}% off</p>
            </div>
          )}
          <p className="mt-5 max-w-xs text-center text-xs font-medium text-white/60">Show this card at the billing counter to get your member benefits.</p>
        </>
      )}

      <div className="mt-10 space-y-1 text-center text-[11px] text-white/45">
        {BRAND_ADDRESS && <p className="flex items-center justify-center gap-1.5"><MapPin size={12} /> {BRAND_ADDRESS}</p>}
        {BRAND_PRIMARY_PHONE_DISPLAY && <p className="flex items-center justify-center gap-1.5"><Phone size={12} /> {BRAND_PRIMARY_PHONE_DISPLAY}</p>}
      </div>
    </div>
  )
}
