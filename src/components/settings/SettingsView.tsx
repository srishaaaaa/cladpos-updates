import React, { useEffect, useState } from 'react'
import {
  AtSign, Bell, Clock, IdCard, QrCode, Hash, KeyRound, Languages, Mail, MapPin, MessageCircle, Palette, Phone, SlidersHorizontal, Store, User, Volume2,
} from 'lucide-react'
import { useShopSettingsStore, type ProfileFields } from '../../store/shopSettings'
import { useAlarmStore } from '../../store/alarmStore'
import { alarmSound } from '../../lib/alarmAudio'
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

const card = 'bg-white rounded-2xl border border-gray-200 shadow-sm p-4'
const heading = 'flex items-center gap-2 text-[11px] font-black tracking-[0.16em] text-[#0A0A0A] uppercase'
const label = 'block text-[10px] font-black tracking-[0.12em] text-gray-700 uppercase mb-1'

// ───────────────────────── Appearance ─────────────────────────
const AppearanceCard: React.FC = () => {
  const accent = useShopSettingsStore((s) => s.settings.accent_color)
  const saveAccent = useShopSettingsStore((s) => s.saveAccent)
  const [hexInput, setHexInput] = useState(accent)
  const [message, setMessage] = useState('')

  const choose = async (hex: string) => {
    const normalized = normalizeHex(hex)
    setHexInput(hex)
    if (!normalized) return setMessage('Enter a colour like #D4AF37.')
    const problem = accentProblem(normalized)
    if (problem) {
      applyAccentToDocument(accent) // keep showing the saved colour
      return setMessage(problem)
    }
    setMessage('')
    applyAccentToDocument(normalized) // preview straight away
    const err = await saveAccent(normalized)
    setMessage(err || '')
  }

  return (
    <div className={card}>
      <h3 className={heading}><Palette size={15} /> Appearance</h3>
      <p className="mt-2 text-sm text-gray-600">One accent colour drives the whole app: POS, order pages, invoices, receipts and PDFs. The colours below suit the black and gold look.</p>

      {ACCENT_PALETTE.map((group) => (
        <div key={group.title} className="mt-5">
          <p className="text-[10px] font-black tracking-[0.12em] text-gray-600 uppercase mb-1.5">{group.title}</p>
          <div className="flex flex-wrap gap-2">
            {group.colors.map((c) => {
              const selected = normalizeHex(accent) === c.hex
              return (
                <button
                  key={c.hex}
                  type="button"
                  title={`${c.name} ${c.hex}`}
                  aria-label={c.name}
                  onClick={() => void choose(c.hex)}
                  className={`w-7 h-7 rounded-lg cursor-pointer transition-transform hover:scale-105 ${selected ? 'ring-2 ring-offset-1 ring-[#0A0A0A]' : 'border border-black/10'}`}
                  style={{ backgroundColor: c.hex }}
                />
              )
            })}
          </div>
        </div>
      ))}

      <div className="mt-3 flex items-center gap-2.5">
        <label className="relative w-11 h-9 rounded-lg border border-black/10 overflow-hidden cursor-pointer shrink-0" style={{ backgroundColor: normalizeHex(hexInput) ?? accent }} title="Pick any colour">
          <input type="color" value={normalizeHex(hexInput) ?? accent} onChange={(e) => void choose(e.target.value)} className="absolute inset-0 opacity-0 cursor-pointer" />
        </label>
        <input
          value={hexInput}
          onChange={(e) => setHexInput(e.target.value)}
          onBlur={() => hexInput.toUpperCase() !== accent.toUpperCase() && void choose(hexInput)}
          onKeyDown={(e) => e.key === 'Enter' && void choose(hexInput)}
          maxLength={7}
          className="h-9 w-32 px-3 rounded-lg border border-gray-200 text-xs font-bold uppercase text-gray-900 outline-none focus:border-[#0A0A0A]"
          aria-label="Colour code"
        />
        <button type="button" onClick={() => void choose(DEFAULT_ACCENT)} className="text-[11px] font-black tracking-wider text-gray-700 underline cursor-pointer">RESET</button>
      </div>
      {message && <p className="mt-2 text-xs font-bold text-rose-700">{message}</p>}

      <div className="mt-5 rounded-2xl overflow-hidden border border-gray-200">
        <div className="bg-[#0A0A0A] px-5 py-5 text-center">
          <p className="text-sm font-black tracking-wide text-accent">CARD PREVIEW</p>
          <p className="text-xs text-white/80 mt-1">Buttons, links, totals and invoice headers use this colour.</p>
        </div>
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-white">
          <span className="rounded-lg bg-[#0A0A0A] px-3 py-1.5 text-[10px] font-black tracking-wider text-accent">BUTTON</span>
          <span className="text-sm font-black text-accent-dark">Accent link</span>
          <span className="rounded-lg bg-accent-soft border border-accent-light px-3 py-1.5 text-xs font-black text-[#0A0A0A]">Total ₹1,250</span>
        </div>
      </div>
    </div>
  )
}

// ───────────────────────── Stock alerts ─────────────────────────
const Toggle: React.FC<{ on: boolean; onChange: (on: boolean) => void; disabled?: boolean; label: string }> = ({ on, onChange, disabled, label: aria }) => (
  <button
    type="button" role="switch" aria-checked={on} aria-label={aria} disabled={disabled} onClick={() => onChange(!on)}
    className={`relative w-14 h-8 rounded-full transition-colors shrink-0 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} ${on ? 'bg-[#0A0A0A]' : 'bg-gray-300'}`}
  >
    <span className={`absolute top-1 left-1 w-6 h-6 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-6' : ''}`} />
  </button>
)

const StockAlertsCard: React.FC = () => {
  const { notifyEnabled, soundEnabled, setNotifyEnabled, setSoundEnabled } = useAlarmStore()

  const testSound = () => {
    void alarmSound.unlock()
    alarmSound.startAlert(true)
    window.setTimeout(() => alarmSound.stopAlert(), 1800)
  }

  return (
    <div className={card}>
      <h3 className={heading}><Bell size={15} /> Stock alerts</h3>
      <p className="mt-2 text-sm text-gray-600">Choose how this device warns you when products run low or go out of stock.</p>

      <div className="mt-3 rounded-xl border border-gray-200 px-3 py-2.5 flex items-center gap-3">
        <span className="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center shrink-0"><Bell size={18} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black text-[#0A0A0A]">Low-stock notification</p>
          <p className="text-xs text-gray-600">Show a popup when items reach their low-stock alert level.</p>
        </div>
        <Toggle on={notifyEnabled} onChange={setNotifyEnabled} label="Low-stock notification" />
      </div>

      <div className={`mt-2 rounded-xl border border-gray-200 px-3 py-2.5 flex items-center gap-3 ${notifyEnabled ? '' : 'opacity-60'}`}>
        <span className="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center shrink-0"><Volume2 size={18} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black text-[#0A0A0A]">Alert sound</p>
          <p className="text-xs text-gray-600">Play the alarm sound with the popup.</p>
        </div>
        <Toggle on={soundEnabled} onChange={setSoundEnabled} disabled={!notifyEnabled} label="Alert sound" />
      </div>

      <button type="button" onClick={testSound} className="mt-3 h-8 px-3 rounded-lg border border-gray-300 text-[10px] font-black tracking-wider text-[#0A0A0A] inline-flex items-center gap-2 hover:bg-gray-50 cursor-pointer">
        <Volume2 size={14} /> TEST SOUND
      </button>
      <p className="mt-1.5 text-[10px] text-gray-500">These two choices are saved on this device only.</p>
    </div>
  )
}

// ───────────────────────── Shop profile ─────────────────────────
// ───────────────────────── Membership fee alert ─────────────────────────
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

  const row = (icon: React.ReactNode, title: string, hint: string, control: React.ReactNode, dim = false) => (
    <div className={`mt-2 rounded-xl border border-gray-200 px-3 py-2.5 flex items-center gap-3 ${dim ? 'opacity-60' : ''}`}>
      <span className="w-9 h-9 rounded-lg bg-gray-100 flex items-center justify-center shrink-0">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-black text-[#0A0A0A]">{title}</p>
        <p className="text-xs text-gray-600">{hint}</p>
      </div>
      {control}
    </div>
  )

  return (
    <div className={card}>
      <h3 className={heading}><IdCard size={15} /> Membership fee alert</h3>
      <p className="mt-2 text-sm text-gray-600">For membership fees marked &ldquo;Pending&rdquo; with a pay-by date.</p>
      {!ms ? (
        <p className="mt-3 rounded-xl bg-accent-soft px-3 py-3 text-xs text-gray-600">Loading… (if this stays, run the membership SQL in Supabase first).</p>
      ) : (
        <>
          {row(<Bell size={18} />, 'Fee-due alert', 'A pop-up lists members whose fee has reached its pay-by date. It shows once a day, and again when another fee falls due.',
            <Toggle on={ms.feeAlerts} onChange={(v) => setMs({ ...ms, feeAlerts: v })} label="Fee-due alert" />)}
          {row(<Volume2 size={18} />, 'Alert sound', 'A short beep when the fee alert pops up.',
            <Toggle on={ms.feeAlerts && ms.feeAlertSound} disabled={!ms.feeAlerts} onChange={(v) => setMs({ ...ms, feeAlertSound: v })} label="Alert sound" />, !ms.feeAlerts)}
          {row(<MessageCircle size={18} />, 'WhatsApp fee reminder', 'Prepares a reminder on the due date, ready to send from Membership → WhatsApp messages.',
            <Toggle on={ms.msgFee} onChange={(v) => setMs({ ...ms, msgFee: v })} label="WhatsApp fee reminder" />)}
          <div className="mt-2">
            <label className={label}>Default time to pay (days)</label>
            <input type="number" min={0} max={365} value={ms.feeDueDays}
              onChange={(e) => setMs({ ...ms, feeDueDays: Math.max(0, Math.min(365, Math.round(Number(e.target.value) || 0))) })}
              className="h-9 w-28 px-3 rounded-lg border border-gray-200 text-xs font-bold text-[#0A0A0A] outline-none focus:border-[#0A0A0A]" />
            <p className="mt-1 text-[10px] text-gray-500">When a fee is marked Pending, the pay-by date starts this many days ahead. It can be changed on each member.</p>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <button type="button" disabled={busy || !dirty} onClick={() => void save()} className="h-9 px-5 rounded-lg bg-[#0A0A0A] text-accent text-[11px] font-black tracking-wider disabled:opacity-50 cursor-pointer">
              {busy ? 'SAVING…' : 'SAVE'}
            </button>
            {note && <span className="text-xs font-bold text-gray-600">{note}</span>}
          </div>
        </>
      )}
    </div>
  )
}

// ───────────────────────── UPI payments ─────────────────────────
const UpiCard: React.FC = () => {
  const saved = useUpiStore((st) => st.upi)
  const load = useUpiStore((st) => st.load)
  const save = useUpiStore((st) => st.save)
  const [f, setF] = useState({ id: saved.id, name: saved.name, phone: saved.phone, minutes: String(saved.minutes) })
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  useEffect(() => {
    let live = true
    void load().then(() => {
      if (!live) return
      const u = useUpiStore.getState().upi
      setF({ id: u.id, name: u.name, phone: u.phone, minutes: String(u.minutes) })
    })
    return () => { live = false }
  }, [load])

  const dirty = f.id !== saved.id || f.name !== saved.name || f.phone !== saved.phone || Number(f.minutes) !== saved.minutes
  const ready = UPI_ID_FORMAT.test(f.id.trim())
  const submit = async () => {
    setBusy(true)
    setNote('')
    const err = await save({ id: f.id, name: f.name, phone: f.phone, minutes: Number(f.minutes) || 5 })
    setNote(err ?? 'Saved. The QR now shows on the billing screen for GPay payments.')
    setBusy(false)
  }
  const input = 'h-9 w-full px-3 rounded-lg border border-gray-200 text-xs font-bold text-[#0A0A0A] outline-none focus:border-[#0A0A0A]'

  return (
    <div className={card}>
      <h3 className={heading}><QrCode size={15} /> UPI payments</h3>
      <p className="mt-2 text-sm text-gray-600">Shows a QR the customer scans with any UPI app, on the billing screen and when collecting a membership fee.</p>
      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-2.5">
        <div className="sm:col-span-2">
          <label className={label}>UPI ID</label>
          <input className={input} value={f.id} placeholder="e.g. 9876543210@okaxis" autoComplete="off" onChange={(e) => setF({ ...f, id: e.target.value })} />
          <p className="mt-1 text-[10px] text-gray-500">Where customers' payments arrive. Leave empty to switch the UPI QR off.</p>
        </div>
        <div>
          <label className={label}>Payee name</label>
          <input className={input} value={f.name} maxLength={40} placeholder={`Shown to the customer, e.g. ${BRAND_EN}`} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </div>
        <div>
          <label className={label}>GPay number (optional)</label>
          <input className={input} inputMode="numeric" value={f.phone} maxLength={10} placeholder="10-digit mobile" onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} />
        </div>
        <div>
          <label className={label}>QR renews every (minutes)</label>
          <input className={input} type="number" min={1} max={60} value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} />
        </div>
      </div>
      {ready ? (
        <UpiQrCard upi={{ id: f.id.trim(), name: f.name.trim() || BRAND_EN, minutes: Number(f.minutes) || 5, phone: f.phone }} amount={100} shop={BRAND_EN} label="Preview ·" tag="TEST" />
      ) : (
        <p className="mt-3 rounded-xl bg-accent-soft px-3 py-4 text-center text-xs text-gray-500">Enter a valid UPI ID to see the QR.</p>
      )}
      <div className="mt-3 flex items-center gap-3">
        <button type="button" disabled={busy || !dirty} onClick={() => void submit()} className="h-9 px-5 rounded-lg bg-[#0A0A0A] text-accent text-[11px] font-black tracking-wider disabled:opacity-50 cursor-pointer">
          {busy ? 'SAVING…' : 'SAVE UPI DETAILS'}
        </button>
        {note && <span className="text-xs font-bold text-gray-600">{note}</span>}
      </div>
    </div>
  )
}

const Field: React.FC<{
  title: string
  icon: React.ReactNode
  value: string
  onChange: (v: string) => void
  placeholder?: string
  inputMode?: 'text' | 'tel' | 'email'
  className?: string
}> = ({ title, icon, value, onChange, placeholder, inputMode, className = '' }) => (
  <div className={className}>
    <label className={label}>{title}</label>
    <div className="relative">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">{icon}</span>
      <input
        value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} inputMode={inputMode}
        className="w-full h-9 pl-9 pr-3 rounded-lg border border-gray-200 text-xs font-bold text-[#0A0A0A] placeholder:font-semibold placeholder:text-gray-400 outline-none focus:border-[#0A0A0A]"
      />
    </div>
  </div>
)

const GSTIN_FORMAT = /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/

const ShopProfileCard: React.FC = () => {
  const settings = useShopSettingsStore((s) => s.settings)
  const saveProfile = useShopSettingsStore((s) => s.saveProfile)
  const [form, setForm] = useState<ProfileFields>({
    name: settings.name, name_ta: settings.name_ta, owner_name: settings.owner_name, phone: settings.phone, whatsapp: settings.whatsapp,
    owner_phone: settings.owner_phone, email: settings.email, address: settings.address, city: settings.city,
    business_hours: settings.business_hours, instagram: settings.instagram, gstin: settings.gstin,
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  const set = (key: keyof ProfileFields) => (value: string) => {
    setForm((f) => ({ ...f, [key]: value }))
    setSaved(false)
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaved(false)
    if (!form.name.trim()) return setError('Enter the shop name.')
    if (!form.phone.trim() || !normalizePhone(form.phone)) return setError('Enter a valid 10-digit contact number.')
    if (form.whatsapp.trim() && !normalizePhone(form.whatsapp)) return setError('The WhatsApp number is not a valid 10-digit number.')
    if (form.owner_phone.trim() && !normalizePhone(form.owner_phone)) return setError('The owner phone number is not a valid 10-digit number.')
    if (form.email.trim() && !/^\S+@\S+\.\S+$/.test(form.email.trim())) return setError('Enter a valid email address.')
    if (form.gstin.trim() && !GSTIN_FORMAT.test(form.gstin.trim().toUpperCase())) return setError('The GSTIN should be 15 characters, like 33ABCDE1234F1Z5.')

    setSaving(true)
    setError('')
    const err = await saveProfile(form)
    setSaving(false)
    if (err) return setError(err)
    setSaved(true)
  }

  return (
    <form onSubmit={submit} className={card}>
      <h3 className={heading}><Store size={15} /> Shop profile</h3>
      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-2.5">
        <Field title="Shop owner name" icon={<User size={16} />} value={form.owner_name} onChange={set('owner_name')} />
        <Field title="Shop name" icon={<Store size={16} />} value={form.name} onChange={set('name')} />
        <Field title="Contact number" icon={<Phone size={16} />} value={form.phone} onChange={set('phone')} inputMode="tel" placeholder="98765 43210" />
        <Field title="Email ID" icon={<Mail size={16} />} value={form.email} onChange={set('email')} inputMode="email" placeholder="shop@example.com" />
        <Field title="Owner phone number" icon={<Phone size={16} />} value={form.owner_phone} onChange={set('owner_phone')} inputMode="tel" placeholder="98765 43210" />
        <Field title="WhatsApp number" icon={<MessageCircle size={16} />} value={form.whatsapp} onChange={set('whatsapp')} inputMode="tel" placeholder="Same as contact number" />
        <div className="sm:col-span-2">
          <label className={label}>Shop address</label>
          <div className="relative">
            <MapPin size={14} className="absolute left-3 top-2.5 text-gray-400" />
            <textarea
              value={form.address} onChange={(e) => set('address')(e.target.value)} rows={2}
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-gray-200 text-xs font-bold text-[#0A0A0A] outline-none focus:border-[#0A0A0A] resize-y"
            />
          </div>
        </div>
        <Field title="City / location" icon={<MapPin size={16} />} value={form.city} onChange={set('city')} placeholder="e.g. Manapparai, Tamil Nadu" />
        <Field title="Business hours" icon={<Clock size={16} />} value={form.business_hours} onChange={set('business_hours')} placeholder="e.g. Open Daily, 10 AM – 9 PM" />
        <Field title="Shop name (Tamil)" icon={<Languages size={16} />} value={form.name_ta} onChange={set('name_ta')} />
        <Field title="Instagram ID" icon={<AtSign size={16} />} value={form.instagram} onChange={set('instagram')} placeholder="shop.official" />
        <Field title="GSTIN (on GST invoices)" icon={<Hash size={16} />} value={form.gstin} onChange={set('gstin')} placeholder="Optional" />
      </div>

      {error && <p className="mt-3 text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{error}</p>}
      {saved && <p className="mt-3 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">Saved. The new details are now used on bills, return invoices, receipts, PDFs, WhatsApp messages and labels.</p>}

      <div className="mt-3 flex justify-end">
        <button type="submit" disabled={saving} className="h-9 px-5 rounded-lg bg-[#0A0A0A] text-accent text-[11px] font-black tracking-wider disabled:opacity-60 cursor-pointer">
          {saving ? 'SAVING…' : 'SAVE SHOP PROFILE'}
        </button>
      </div>
    </form>
  )
}

// ───────────────────────── Change password ─────────────────────────
const ChangePasswordCard: React.FC = () => {
  const [role, setRole] = useState<PortalRole>('admin')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  const switchRole = (r: PortalRole) => {
    setRole(r)
    setError('')
    setDone('')
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setDone('')
    if (next !== confirm) return setError('The new password and its confirmation are different.')
    setBusy(true)
    const err = await changePortalPassword({ targetRole: role, currentAdminPassword: current, newPassword: next })
    setBusy(false)
    if (err) return setError(err)
    setDone(role === 'admin' ? 'Admin password changed. Use the new password the next time you log in.' : 'Staff password reset. Staff use the new password the next time they log in.')
    setCurrent('')
    setNext('')
    setConfirm('')
  }

  const input = 'w-full h-9 px-3 rounded-lg border border-gray-200 text-xs font-bold text-[#0A0A0A] outline-none focus:border-[#0A0A0A]'

  return (
    <form onSubmit={submit} className={`${card} mt-6`}>
      <div className="flex items-center gap-3">
        <span className="w-9 h-9 rounded-lg bg-[#0A0A0A] text-white flex items-center justify-center"><KeyRound size={16} /></span>
        <div>
          <h3 className="text-sm font-black tracking-wide text-[#0A0A0A] uppercase">Change password</h3>
          <p className="text-xs text-gray-600">Change the admin password, or reset the staff password.</p>
        </div>
      </div>

      <div className="mt-3 inline-flex rounded-xl border border-gray-200 p-1 gap-1">
        {(['admin', 'staff'] as const).map((r) => (
          <button key={r} type="button" onClick={() => switchRole(r)}
            className={`h-8 px-4 rounded-lg text-[10px] font-black tracking-wider uppercase cursor-pointer ${role === r ? 'bg-[#0A0A0A] text-white' : 'text-gray-700 hover:bg-gray-50'}`}>
            {r} password
          </button>
        ))}
      </div>

      <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className={label}>Your current admin password</label>
          <input type="password" className={input} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
        </div>
        <div>
          <label className={label}>New {role} password</label>
          <input type="password" className={input} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
        </div>
        <div>
          <label className={label}>Confirm new password</label>
          <input type="password" className={input} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
        </div>
      </div>

      {error && <p className="mt-4 text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">{error}</p>}
      {done && <p className="mt-4 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">{done}</p>}

      <button type="submit" disabled={busy || !current || !next || !confirm}
        className="mt-3 h-9 px-5 rounded-lg bg-[#0A0A0A] text-white text-[11px] font-black tracking-wider inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer">
        <KeyRound size={14} /> {busy ? 'CHANGING…' : 'CHANGE PASSWORD'}
      </button>
    </form>
  )
}

// ───────────────────────── Page ─────────────────────────
export const SettingsView: React.FC = () => {
  // A new key re-fills the profile form when the settings are reloaded from the database
  const version = useShopSettingsStore((s) => s.version)

  return (
    <div className="space-y-4">
      <div className={`${card} flex items-center gap-3`}>
        <span className="w-10 h-10 rounded-xl bg-[#0A0A0A] text-white flex items-center justify-center shrink-0"><SlidersHorizontal size={18} /></span>
        <div>
          <h2 className="text-base font-black tracking-wide text-[#0A0A0A] uppercase">Shop settings</h2>
          <p className="text-xs text-gray-600">Update the shop profile, colours and stock alerts used across the POS and invoices.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
        <div className="space-y-4">
          <AppearanceCard />
          <StockAlertsCard />
          <MembershipFeeAlertCard />
        </div>
        <div className="space-y-4">
          <ShopProfileCard key={version} />
          <UpiCard />
          <ChangePasswordCard />
        </div>
      </div>
    </div>
  )
}
