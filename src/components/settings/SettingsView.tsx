import React, { useEffect, useState } from 'react'
import {
  AtSign, Bell, Check, Eye, EyeOff, IdCard, KeyRound, Layers, Loader2, MapPin, Palette, Phone, QrCode, Receipt, RotateCcw, Save, Store, Upload, Volume2,
} from 'lucide-react'
import { useShopSettingsStore, type ProfileFields } from '../../store/shopSettings'
import { testAlarmSound, useAlarmStore } from '../../store/alarmStore'
import { ACCENT_PALETTE, DEFAULT_ACCENT, accentProblem, applyAccentToDocument, normalizeHex } from '../../lib/accent'
import { changePortalPassword, type PortalRole } from '../../lib/credentials'
import { normalizePhone } from '../../lib/phone'
import type { MemberSettings } from '../../lib/membershipTypes'
import { getMembershipSettingsAction, saveMembershipSettingsAction } from '../../services/membershipActions'
import { unwrap } from '../../lib/actionResult'
import { useUpiStore } from '../../store/upiSettings'
import { UPI_ID_FORMAT } from '../../lib/upiQr'
import { UpiQrCard } from '../common/UpiQrCard'
import { BRAND_EN } from '../../lib/brand'
import { DEFAULT_PROGRAMS, loadPrograms, savePrograms, type Programs } from '../../lib/programs'
import { DEFAULT_UPI_MESSAGE, fillUpiMessage, useShopPrefsStore } from '../../store/shopPrefs'

const card = 'rounded-2xl border border-black/10 bg-white p-5 shadow-sm'
const input = 'w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-accent focus:ring-2 focus:ring-accent/25'
const label = 'mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black'
const hint = 'mt-1.5 block text-[11px] font-medium text-gray-500'
const primaryBtn = 'inline-flex items-center gap-2 rounded-xl bg-accent-dark px-5 py-3 text-xs font-black uppercase tracking-wider text-white shadow transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:bg-gray-400 cursor-pointer'

const SectionTitle: React.FC<{ icon: React.ReactNode; title: string; note?: string }> = ({ icon, title, note }) => (
  <div className="mb-4 flex items-start gap-2.5">
    <span className="mt-0.5 text-accent-dark">{icon}</span>
    <div>
      <h3 className="text-base font-black text-black">{title}</h3>
      {note && <p className="mt-0.5 text-[11px] font-medium text-black/60">{note}</p>}
    </div>
  </div>
)

const Field: React.FC<{ title: string; className?: string; children: React.ReactNode }> = ({ title, className = '', children }) => (
  <label className={`block ${className}`}>
    <span className={label}>{title}</span>
    {children}
  </label>
)

const SwitchRow: React.FC<{ title: string; desc: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }> = ({ title, desc, on, disabled, onChange }) => (
  <div className={`flex items-center justify-between gap-4 rounded-xl border border-black/10 bg-white px-4 py-3 ${disabled ? 'opacity-60' : ''}`}>
    <div>
      <p className="text-xs font-black text-black">{title}</p>
      <p className="text-xs font-medium text-gray-500">{desc}</p>
    </div>
    <button type="button" role="switch" aria-checked={on} aria-label={title} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'} ${on ? 'bg-accent-dark' : 'bg-gray-300'}`}>
      <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-6' : 'left-1'}`} />
    </button>
  </div>
)

const PasswordInput: React.FC<{ value: string; onChange: (v: string) => void; autoComplete: string }> = ({ value, onChange, autoComplete }) => {
  const [show, setShow] = useState(false)
  return (
    <span className="relative block">
      <input type={show ? 'text' : 'password'} autoComplete={autoComplete} className={`${input} pr-10`} value={value} onChange={(e) => onChange(e.target.value)} />
      <button type="button" onClick={(e) => { e.preventDefault(); setShow((v) => !v) }} aria-label={show ? 'Hide password' : 'Show password'}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-lg text-black/50 hover:bg-black/5 hover:text-black cursor-pointer">
        {show ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </span>
  )
}

const MembershipFeeAlertCard: React.FC = () => {
  const [ms, setMs] = useState<MemberSettings | null>(null)
  const [saved, setSaved] = useState<MemberSettings | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  useEffect(() => {
    let live = true
    void unwrap(getMembershipSettingsAction())
      .then((m) => { if (live) { setMs(m); setSaved(m) } })
      .catch(() => { /* membership is not set up yet: the card says so */ })
    return () => { live = false }
  }, [])

  const dirty = !!ms && JSON.stringify(ms) !== JSON.stringify(saved)
  const save = async () => {
    if (!ms) return
    setBusy(true)
    setNote('')
    try {
      const m = await unwrap(saveMembershipSettingsAction(ms))
      setMs(m)
      setSaved(m)
      setNote('Saved.')
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={card}>
      <SectionTitle icon={<IdCard size={18} />} title="Membership Fee Alert" note="For membership fees marked “Pending” with a pay-by date." />
      {!ms ? (
        <p className="rounded-xl bg-white px-3 py-3 text-xs text-gray-600">Loading… (if this stays, run the membership SQL in Supabase first).</p>
      ) : (
        <div className="space-y-3">
          <SwitchRow title="Fee-due alert" desc="A pop-up lists members whose fee has reached its pay-by date. It shows once a day, and again when another fee falls due."
            on={ms.feeAlerts} onChange={(v) => setMs({ ...ms, feeAlerts: v })} />
          <SwitchRow title="Alert sound" desc="A short beep when the fee alert pops up."
            on={ms.feeAlerts && ms.feeAlertSound} disabled={!ms.feeAlerts} onChange={(v) => setMs({ ...ms, feeAlertSound: v })} />
          <SwitchRow title="WhatsApp fee reminder" desc="Prepares a reminder on the due date, ready to send from Membership → WhatsApp messages."
            on={ms.msgFee} onChange={(v) => setMs({ ...ms, msgFee: v })} />
          <Field title="Default time to pay (days)">
            <input type="number" min={0} max={365} value={ms.feeDueDays}
              onChange={(e) => setMs({ ...ms, feeDueDays: Math.max(0, Math.min(365, Math.round(Number(e.target.value) || 0))) })}
              className={`${input} sm:max-w-[10rem]`} />
            <span className={hint}>When a fee is marked Pending, the pay-by date starts this many days ahead. It can be changed on each member.</span>
          </Field>
          <div className="flex items-center gap-3">
            <button type="button" disabled={busy || !dirty} onClick={() => void save()} className={primaryBtn}>
              {busy ? 'Saving…' : 'Save fee alert'}
            </button>
            {note && <span className="text-xs font-bold text-gray-600">{note}</span>}
          </div>
        </div>
      )}
    </div>
  )
}

// ───────────────────────── Passwords ─────────────────────────
/** Membership & loyalty on/off (same as Daddy's Home). Saved as soon as it is tapped. */
const ProgramsCard: React.FC = () => {
  const [p, setP] = useState<Programs | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { void loadPrograms().then(setP).catch(() => setP(DEFAULT_PROGRAMS)) }, [])
  const cur = p ?? DEFAULT_PROGRAMS
  const mem = cur.mode === 'membership' || cur.mode === 'both'
  const loy = cur.mode === 'loyalty' || cur.mode === 'both'
  const apply = async (m: boolean, l: boolean, priority: Programs['priority']) => {
    const next: Programs = { mode: m && l ? 'both' : m ? 'membership' : l ? 'loyalty' : 'off', priority }
    const before = cur
    setP(next); setBusy(true); setErr('')
    try { setP(await savePrograms(next)) } catch (e) { setP(before); setErr(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
  }
  const status = cur.mode === 'off' ? 'Both are off — bills get no member discount and no loyalty points.'
    : cur.mode === 'membership' ? 'Only membership runs. Loyalty points are not earned or used.'
    : cur.mode === 'loyalty' ? 'Only loyalty runs. Member discounts are not given.'
    : `Both run, one per customer: a customer who has both gets ${cur.priority === 'membership' ? 'the member discount (no loyalty points)' : 'loyalty points (no member discount)'}.`
  return (
    <div className={card}>
      <SectionTitle icon={<Layers size={18} />} title="Membership & Loyalty" note="Switch each programme on or off. Changes save straight away and show on the billing screen." />
      <div className="space-y-3">
        <SwitchRow title="Membership" desc="Paid plans with a member discount on every bill." on={mem} disabled={busy || !p} onChange={(v) => void apply(v, loy, cur.priority)} />
        <SwitchRow title="Loyalty" desc="Customers earn points and unlock rewards." on={loy} disabled={busy || !p} onChange={(v) => void apply(mem, v, cur.priority)} />
        {cur.mode === 'both' && (
          <div>
            <span className={label}>A customer who has both gets</span>
            <div className="flex rounded-xl border border-black/10 bg-white p-1">
              {(['membership', 'loyalty'] as const).map((k) => (
                <button key={k} type="button" disabled={busy} onClick={() => void apply(true, true, k)}
                  className={`flex-1 cursor-pointer rounded-lg py-2.5 text-[11px] font-extrabold uppercase tracking-wider transition ${cur.priority === k ? 'bg-[#111] text-white shadow-sm' : 'text-black hover:bg-black/5'}`}>
                  {k === 'membership' ? 'Membership only' : 'Loyalty only'}
                </button>
              ))}
            </div>
          </div>
        )}
        <p className={`flex items-center gap-2 rounded-xl px-4 py-3 text-xs font-semibold ${cur.mode === 'off' ? 'bg-slate-100 text-slate-600' : 'bg-emerald-50 text-emerald-800'}`}>
          {busy && <Loader2 size={14} className="animate-spin" />}{status}
        </p>
        {err && <p className="rounded-xl bg-red-50 px-4 py-3 text-xs font-bold text-red-700">{err}</p>}
      </div>
    </div>
  )
}

const PasswordCard: React.FC = () => {
  const [role, setRole] = useState<PortalRole>('staff')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const ready = current.trim() !== '' && next.length >= 6 && next === again

  const change = async () => {
    if (!ready || busy) return
    setBusy(true)
    setMsg(null)
    const err = await changePortalPassword({ targetRole: role, currentAdminPassword: current, newPassword: next })
    setBusy(false)
    if (err) return setMsg({ type: 'error', text: err })
    setMsg({ type: 'success', text: `${role === 'admin' ? 'Admin' : 'Staff'} password changed. Use the new one next time you sign in.` })
    setCurrent('')
    setNext('')
    setAgain('')
  }

  return (
    <div className={card}>
      <SectionTitle icon={<KeyRound size={18} />} title="Passwords" note="Change the password that admin or staff use to sign in. You confirm with the current admin password. People already signed in stay signed in." />
      <div className="space-y-4">
        <div>
          <span className={label}>Change the password for</span>
          <div className="flex gap-2">
            {(['staff', 'admin'] as const).map((r) => (
              <button key={r} type="button" onClick={() => { setRole(r); setMsg(null) }}
                className={`flex-1 rounded-xl border px-3 py-2.5 text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer ${role === r ? 'border-accent-dark bg-accent/10 text-accent-dark' : 'border-gray-200 text-gray-800 hover:bg-gray-50'}`}>
                {r === 'staff' ? 'Staff (billing only)' : 'Admin (full access)'}
              </button>
            ))}
          </div>
        </div>
        <Field title="Current admin password *">
          <PasswordInput autoComplete="off" value={current} onChange={(v) => { setCurrent(v); setMsg(null) }} />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field title={`New ${role} password *`}>
            <PasswordInput autoComplete="new-password" value={next} onChange={(v) => { setNext(v); setMsg(null) }} />
          </Field>
          <Field title="Type it again *">
            <PasswordInput autoComplete="new-password" value={again} onChange={(v) => { setAgain(v); setMsg(null) }} />
          </Field>
        </div>
        <p className="text-[11px] font-medium text-gray-500">At least 6 characters.{again && next !== again ? ' The two entries do not match yet.' : ''}</p>
        <button type="button" onClick={() => void change()} disabled={!ready || busy} className={primaryBtn}>
          <KeyRound size={14} /> {busy ? 'Changing…' : `Change ${role} password`}
        </button>
        {msg && (
          <p className={`rounded-xl border px-3.5 py-2 text-xs font-bold ${msg.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'}`}>{msg.text}</p>
        )}
      </div>
    </div>
  )
}

/** Shrinks the picture so it can be kept with the settings. */
const fileToLogo = (file: File): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onerror = () => reject(new Error('Could not read that image'))
  reader.onload = () => {
    const img = new Image()
    img.onerror = () => reject(new Error('Could not use that image'))
    img.onload = () => {
      const ratio = Math.min(1, 256 / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.width * ratio))
      canvas.height = Math.max(1, Math.round(img.height * ratio))
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
      resolve(canvas.toDataURL('image/png'))
    }
    img.src = String(reader.result)
  }
  reader.readAsDataURL(file)
})

const segment = (on: boolean) => `flex-1 rounded-lg px-3 py-2 text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer ${on ? 'bg-accent-dark text-white shadow' : 'text-gray-800 hover:bg-gray-50'}`

// ───────────────────────── Page ─────────────────────────
type Feedback = { type: 'success' | 'error'; message: string } | null

const GSTIN_FORMAT = /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/

const SettingsForm: React.FC<{
  saving: boolean
  setSaving: (v: boolean) => void
  feedback: Feedback
  setFeedback: (f: Feedback) => void
}> = ({ saving, setSaving, feedback, setFeedback }) => {
  const settings = useShopSettingsStore((s) => s.settings)
  const saveProfile = useShopSettingsStore((s) => s.saveProfile)
  const saveAccent = useShopSettingsStore((s) => s.saveAccent)
  const savedUpi = useUpiStore((s) => s.upi)
  const loadUpi = useUpiStore((s) => s.load)
  const saveUpi = useUpiStore((s) => s.save)
  const alerts = useAlarmStore()
  const savedPrefs = useShopPrefsStore((s) => s.prefs)
  const savePrefs = useShopPrefsStore((s) => s.save)

  const profileOf = (): ProfileFields => ({
    name: settings.name, name_ta: settings.name_ta, owner_name: settings.owner_name, phone: settings.phone, whatsapp: settings.whatsapp,
    owner_phone: settings.owner_phone, email: settings.email, address: settings.address, city: settings.city,
    business_hours: settings.business_hours, instagram: settings.instagram, gstin: settings.gstin,
  })
  const upiOf = () => ({ id: savedUpi.id, name: savedUpi.name, phone: savedUpi.phone, minutes: String(savedUpi.minutes) })
  const alertsOf = () => ({ notify: alerts.notifyEnabled, sound: alerts.soundEnabled, limit: String(alerts.defaultLimit) })

  const [form, setForm] = useState<ProfileFields>(profileOf)
  const [upi, setUpi] = useState(upiOf)
  const [stock, setStock] = useState(alertsOf)
  const [accent, setAccent] = useState(settings.accent_color)
  const prefsOf = () => ({ ...savedPrefs, gstRate: String(savedPrefs.gstRate) })
  const [prefs, setPrefs] = useState(prefsOf)
  useEffect(() => { setPrefs(prefsOf()) }, [savedPrefs]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void loadUpi() }, [loadUpi])
  useEffect(() => { setUpi(upiOf()) }, [savedUpi]) // eslint-disable-line react-hooks/exhaustive-deps
  // Leaving without saving goes back to the saved colour
  useEffect(() => () => { applyAccentToDocument(useShopSettingsStore.getState().settings.accent_color) }, [])

  const set = (key: keyof ProfileFields) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setForm((f) => ({ ...f, [key]: e.target.value }))
    setFeedback(null)
  }
  const text = (key: keyof ProfileFields, title: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field title={title}>
      <input className={input} value={form[key]} onChange={set(key)} {...extra} />
    </Field>
  )

  const chooseColor = (hex: string) => {
    setAccent(hex)
    setFeedback(null)
    const normalized = normalizeHex(hex)
    if (normalized && !accentProblem(normalized)) applyAccentToDocument(normalized) // preview straight away
  }
  const accentHex = normalizeHex(accent)
  const colorError = !accentHex ? 'Enter a colour like #D4AF37.' : accentProblem(accentHex)

  const reset = () => {
    setForm(profileOf())
    setUpi(upiOf())
    setStock(alertsOf())
    setPrefs(prefsOf())
    setAccent(settings.accent_color)
    applyAccentToDocument(settings.accent_color)
    setFeedback(null)
  }

  const problem = (): string | null => {
    if (!form.name.trim()) return 'Enter the shop name.'
    if (!form.phone.trim() || !normalizePhone(form.phone)) return 'Enter a valid 10-digit contact number.'
    if (form.whatsapp.trim() && !normalizePhone(form.whatsapp)) return 'The WhatsApp number is not a valid 10-digit number.'
    if (form.owner_phone.trim() && !normalizePhone(form.owner_phone)) return 'The owner phone number is not a valid 10-digit number.'
    if (form.email.trim() && !/^\S+@\S+\.\S+$/.test(form.email.trim())) return 'Enter a valid email address.'
    if (form.gstin.trim() && !GSTIN_FORMAT.test(form.gstin.trim().toUpperCase())) return 'The GSTIN should be 15 characters, like 33ABCDE1234F1Z5.'
    const limit = Number(stock.limit)
    if (stock.limit.trim() === '' || !Number.isInteger(limit) || limit < 0) return 'Default low-stock limit: enter a whole number, 0 or more.'
    const rate = Number(prefs.gstRate)
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) return 'GST rate: enter a number from 0 to 100.'
    return colorError
  }

  const save = async () => {
    const wrong = problem()
    if (wrong) return setFeedback({ type: 'error', message: wrong })
    // decide what changed before saving: each save refreshes the stores
    const profileChanged = JSON.stringify(form) !== JSON.stringify(profileOf())
    const upiChanged = JSON.stringify(upi) !== JSON.stringify(upiOf())
    const colorChanged = !!accentHex && accentHex !== normalizeHex(settings.accent_color)

    setSaving(true)
    setFeedback(null)
    alerts.setNotifyEnabled(stock.notify)
    alerts.setSoundEnabled(stock.sound)
    alerts.setDefaultLimit(Number(stock.limit))
    let err: string | null = null
    if (upiChanged) err = await saveUpi({ id: upi.id, name: upi.name, phone: upi.phone, minutes: Number(upi.minutes) || 5 })
    if (!err && colorChanged) err = await saveAccent(accentHex)
    if (!err && profileChanged) err = await saveProfile(form)
    // billing defaults, logo, message and alert choices (kept on this device even if the database is older)
    if (!err) err = await savePrefs({ ...prefs, gstRate: Number(prefs.gstRate) })
    setSaving(false)
    setFeedback(err ? { type: 'error', message: err } : { type: 'success', message: 'Store settings saved.' })
  }

  const shade = accentHex ?? DEFAULT_ACCENT

  return (
    <div className="space-y-5 max-w-[1400px] mx-auto w-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[28px] font-black text-black tracking-tight leading-tight">Store Settings</h2>
          <p className="mt-1 text-xs font-semibold text-black/70">Shop profile used across invoices, receipts, and the app header.</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={reset} disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl border-2 border-accent-dark bg-white px-4 py-2 text-[11px] font-black uppercase tracking-wider text-accent-dark transition-colors hover:bg-accent/10 disabled:opacity-50 cursor-pointer">
            <RotateCcw size={14} /> Reset
          </button>
          <button type="button" onClick={() => void save()} disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl border-2 border-accent-dark bg-accent-dark px-5 py-2 text-[11px] font-black uppercase tracking-wider text-white shadow-sm transition-all hover:brightness-110 active:scale-95 disabled:opacity-50 cursor-pointer">
            <Save size={14} /> {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>

      {feedback && (
        <div className={`rounded-xl border px-4 py-3 text-sm font-bold flex items-center gap-2 ${feedback.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-800'}`}>
          {feedback.type === 'success' ? <Check size={18} /> : null}
          <span>{feedback.message}</span>
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
        <div className="flex flex-col gap-5">
          <div className={card}>
            <SectionTitle icon={<Store size={18} />} title="Shop Profile" note="Brand emblem, owner, and business title" />
            <div className="space-y-4">
              <div className="flex items-center gap-4 p-3.5 bg-gray-50/80 rounded-2xl border border-gray-100">
                <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-black ring-1 ring-accent/50 shadow-sm">
                  <img src={prefs.logoUrl || '/clad-logo.png'} alt="Shop logo" className="block h-full w-full object-contain" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-black text-black">Company Logo</p>
                  <p className="text-xs font-medium text-gray-500">Shown on receipts, invoices and the app. Square PNG works best.</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-accent-dark px-3.5 py-1.5 text-xs font-bold text-white hover:brightness-110">
                      <Upload size={13} /> Upload logo
                      <input type="file" accept="image/*" className="hidden" onChange={(e) => {
                        const file = e.target.files?.[0]
                        e.target.value = ''
                        if (!file) return
                        fileToLogo(file).then((logoUrl) => setPrefs((p) => ({ ...p, logoUrl })))
                          .catch((err: Error) => setFeedback({ type: 'error', message: err.message }))
                      }} />
                    </label>
                    {prefs.logoUrl && (
                      <button type="button" onClick={() => setPrefs((p) => ({ ...p, logoUrl: '' }))} className="text-xs font-bold text-gray-500 hover:underline cursor-pointer">Use default</button>
                    )}
                  </div>
                </div>
              </div>
              {text('owner_name', 'Full Name / Proprietor')}
              {text('name', 'Shop Name')}
              <Field title="Business Type / Tagline">
                <input className={input} value={prefs.businessType} maxLength={80} onChange={(e) => setPrefs({ ...prefs, businessType: e.target.value })} />
              </Field>
              {text('name_ta', 'Shop Name (Tamil)')}
              {text('business_hours', 'Business Hours', { placeholder: 'e.g. Open Daily, 10 AM – 9 PM' })}
              {text('gstin', 'GSTIN (on GST invoices)', { placeholder: 'Optional' })}
            </div>
          </div>

          <div className={card}>
            <SectionTitle icon={<Phone size={18} />} title="Contact Details" note="Phone, email and Instagram shown on bills and messages" />
            <div className="space-y-4">
              {text('phone', 'Primary Phone Number', { type: 'tel', placeholder: '98765 43210' })}
              {text('whatsapp', 'WhatsApp Number', { type: 'tel', placeholder: 'Same as contact number' })}
              {text('owner_phone', 'Owner Phone Number', { type: 'tel', placeholder: '98765 43210' })}
              {text('email', 'Email Address', { type: 'email', placeholder: 'shop@example.com' })}
              <Field title="Instagram ID">
                <span className="relative block">
                  <AtSign size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input className={`${input} pl-9`} value={form.instagram} onChange={set('instagram')} placeholder="shop.official" autoCapitalize="none" spellCheck={false} />
                </span>
              </Field>
              {form.instagram.trim() && (
                <a href={`https://instagram.com/${encodeURIComponent(form.instagram.trim().replace(/^@/, ''))}`} target="_blank" rel="noopener noreferrer" className="block truncate text-xs font-bold text-accent-dark hover:underline">
                  Visit Instagram Profile: instagram.com/{form.instagram.trim().replace(/^@/, '')}
                </a>
              )}
            </div>
          </div>

          <div className={card}>
            <SectionTitle icon={<MapPin size={18} />} title="Shop Address" note="Printed on invoices, receipts, coupons and WhatsApp messages" />
            <div className="space-y-4">
              <Field title="Shop Address">
                <textarea rows={3} className={input} value={form.address} onChange={set('address')} />
              </Field>
              {text('city', 'City / Location', { placeholder: 'e.g. Manapparai, Tamil Nadu' })}
            </div>
          </div>

          <div className={card}>
            <SectionTitle icon={<Receipt size={18} />} title="Billing Defaults" note="Every new bill starts with these. Staff can still change them on a single bill." />
            <div className="space-y-5">
              <div>
                <span className={label}>Bill Type</span>
                <div className="flex rounded-xl border border-black/10 bg-white p-1">
                  <button type="button" onClick={() => setPrefs({ ...prefs, gstDefault: false })} className={segment(!prefs.gstDefault)}>Non-GST Bill</button>
                  <button type="button" onClick={() => setPrefs({ ...prefs, gstDefault: true })} className={segment(prefs.gstDefault)}>GST Invoice</button>
                </div>
              </div>
              <div>
                <span className={label}>GST Is</span>
                <div className="flex rounded-xl border border-black/10 bg-white p-1">
                  <button type="button" onClick={() => setPrefs({ ...prefs, taxMode: 'exclusive' })} className={segment(prefs.taxMode === 'exclusive')}>Exclusive (+GST)</button>
                  <button type="button" onClick={() => setPrefs({ ...prefs, taxMode: 'inclusive' })} className={segment(prefs.taxMode === 'inclusive')}>Inclusive (Tax Incl.)</button>
                </div>
              </div>
              <Field title="GST Rate (%)">
                <input type="number" min={0} max={100} step="0.5" className={`${input} sm:max-w-[10rem]`} value={prefs.gstRate}
                  onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setPrefs({ ...prefs, gstRate: e.target.value })} />
                <span className={hint}>The rate every new GST invoice starts with.</span>
              </Field>
              {prefs.gstDefault && (
                <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800">
                  GST is applied automatically to every new bill ({prefs.taxMode === 'exclusive' ? 'added on top' : 'included in the price'} at {prefs.gstRate || 0}%).
                </p>
              )}
            </div>
          </div>

          <div className={card}>
            <SectionTitle icon={<Palette size={18} />} title="Preferred Colour Theme" note="Buttons, sidebar, headers and highlights across the app, invoices and receipts" />
            {ACCENT_PALETTE.map((group) => (
              <div key={group.title} className="mb-4">
                <p className={label}>{group.title}</p>
                <div className="flex flex-wrap gap-2.5">
                  {group.colors.map((c) => {
                    const active = accentHex === c.hex
                    return (
                      <button key={c.hex} type="button" onClick={() => chooseColor(c.hex)}
                        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${active ? 'border-accent-dark bg-accent-dark text-white' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'}`}>
                        <span className="h-5 w-5 rounded-full border border-white/40" style={{ backgroundColor: c.hex }} />
                        {c.name}
                        {active && <Check size={13} />}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <span className="text-xs font-bold uppercase tracking-wider text-gray-800">Custom colour</span>
              <input type="color" value={shade} onChange={(e) => chooseColor(e.target.value)} className="h-10 w-12 cursor-pointer rounded-lg border border-gray-200 bg-white p-1" />
              <input value={accent} onChange={(e) => chooseColor(e.target.value)} maxLength={7} aria-label="Colour code"
                className="w-32 rounded-xl border border-black/10 bg-white px-3 py-2 font-mono text-xs uppercase focus:border-accent focus:outline-none" />
              {colorError && <span className="text-xs font-bold text-red-600">{colorError}</span>}
            </div>
            <p className="mt-4 text-[11px] font-medium text-gray-500">
              The app previews the colour as you pick it. Click <b>Save Settings</b> to keep it; leaving without saving goes back to the saved colour.
            </p>
            <div className="mt-5 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
              <div className="bg-gradient-to-r from-accent to-accent-dark px-5 py-4 font-serif text-lg text-white">{form.name || BRAND_EN}</div>
              <div className="space-y-3 p-4">
                <div className="flex gap-2">
                  {['bg-accent-light', 'bg-accent', 'bg-accent-dark', 'bg-accent/20', 'bg-accent/10'].map((x) => (
                    <span key={x} className={`h-9 flex-1 rounded-lg border border-black/5 ${x}`} />
                  ))}
                </div>
                <div className="rounded-lg bg-accent-dark py-2.5 text-center text-xs font-bold text-white">Primary button</div>
                <div className="rounded-lg bg-accent/10 px-3 py-2.5 text-xs font-bold text-accent-dark">Highlight &middot; ₹2,500</div>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-5">
          <div className={card}>
            <SectionTitle icon={<Bell size={18} />} title="Inventory Stock Alert" note="Shown only on the Inventory page. A product, or each size of it, alerts when its stock reaches its own “Low Stock Alert” number. Set a default below for products without one." />
            <div className="space-y-3">
              <SwitchRow title="Low-stock alarm" desc="A pop-up on the Inventory page when a product or size is at or below its alert limit. Turn off to stop the pop-up completely."
                on={stock.notify} onChange={(v) => setStock({ ...stock, notify: v })} />
              <SwitchRow title="Alarm sound" desc="Beeps on the Inventory page until someone acknowledges the alarm. Turn off for a silent pop-up."
                on={stock.sound} onChange={(v) => setStock({ ...stock, sound: v })} />
              <Field title="Default low-stock limit (units)">
                <input type="number" min={0} step={1} className={`${input} sm:max-w-[10rem]`} value={stock.limit}
                  onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setStock({ ...stock, limit: e.target.value })} />
                <span className={hint}>
                  Used for products that have no limit of their own. {Number(stock.limit) > 0 ? `They alert at ${Number(stock.limit)} or fewer.` : '0 means they alert only when out of stock.'}
                </span>
              </Field>
              <button type="button" onClick={testAlarmSound} className="inline-flex items-center gap-2 rounded-full border border-gray-200 bg-white px-4 py-2 text-xs font-bold uppercase tracking-wider text-gray-800 hover:bg-gray-50 cursor-pointer">
                <Volume2 size={14} /> Test sound
              </button>
            </div>
          </div>

          <ProgramsCard />
          <MembershipFeeAlertCard />

          <div className={card}>
            <SectionTitle icon={<QrCode size={18} />} title="UPI Payments" note="Used for the billing QR code and when collecting a membership fee" />
            <div className="space-y-5">
              <Field title="UPI ID">
                <input className={input} value={upi.id} placeholder="e.g. 9876543210@okaxis" autoCapitalize="none" spellCheck={false} onChange={(e) => setUpi({ ...upi, id: e.target.value })} />
                <span className={hint}>Where customers&apos; payments arrive. Leave empty to switch the UPI QR off.</span>
              </Field>
              <Field title="Payee Name">
                <input className={input} value={upi.name} maxLength={40} placeholder={BRAND_EN} onChange={(e) => setUpi({ ...upi, name: e.target.value })} />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field title="GPay Number (optional)">
                  <input className={input} inputMode="numeric" maxLength={10} value={upi.phone} placeholder="10-digit mobile" onChange={(e) => setUpi({ ...upi, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} />
                </Field>
                <Field title="QR Renews Every (minutes)">
                  <input className={input} type="number" min={1} max={60} value={upi.minutes} onChange={(e) => setUpi({ ...upi, minutes: e.target.value })} />
                </Field>
              </div>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Field title="WhatsApp Payment Message">
                  <textarea rows={10} className={input} value={prefs.upiMessage} onChange={(e) => setPrefs({ ...prefs, upiMessage: e.target.value })} />
                  <span className={hint}>
                    Use <b>{'{name}'}</b>, <b>{'{amount}'}</b>, <b>{'{shop}'}</b>, <b>{'{link}'}</b>, <b>{'{upi}'}</b>, <b>{'{gpay}'}</b>.{' '}
                    <button type="button" onClick={() => setPrefs({ ...prefs, upiMessage: DEFAULT_UPI_MESSAGE })} className="font-bold text-accent-dark hover:underline cursor-pointer">Reset to default</button>
                  </span>
                </Field>
                <div>
                  <span className={label}>Message Preview</span>
                  <div className="whitespace-pre-wrap break-words rounded-xl border border-green-200 bg-green-50 p-4 text-xs text-gray-900">
                    {fillUpiMessage(prefs.upiMessage, { name: 'Priya', amount: 2500, shop: upi.name.trim() || BRAND_EN, link: `${window.location.origin}/pay/…`, upi: upi.id.trim(), gpay: upi.phone })}
                  </div>
                </div>
              </div>
              <div className="border-t border-gray-200 pt-5">
                <p className="text-xs font-black text-black">Preview</p>
                <p className="text-xs font-medium text-gray-500">How the counter QR will look at billing (a test amount of ₹100).</p>
                {UPI_ID_FORMAT.test(upi.id.trim()) ? (
                  <UpiQrCard upi={{ id: upi.id.trim(), name: upi.name.trim() || BRAND_EN, minutes: Number(upi.minutes) || 5, phone: upi.phone }} amount={100} shop={BRAND_EN} label="Preview ·" tag="TEST" />
                ) : (
                  <p className="mt-3 rounded-xl bg-white px-3 py-4 text-center text-xs text-gray-500">Enter a valid UPI ID to see the QR.</p>
                )}
              </div>
            </div>
          </div>

          <PasswordCard />
        </div>
      </div>
    </div>
  )
}

export const SettingsView: React.FC = () => {
  // A new key re-fills the form when the settings are reloaded from the database
  const version = useShopSettingsStore((s) => s.version)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<Feedback>(null)

  return <SettingsForm key={version} saving={saving} setSaving={setSaving} feedback={feedback} setFeedback={setFeedback} />
}
