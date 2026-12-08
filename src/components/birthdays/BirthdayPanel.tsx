import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Cake,
  ChevronLeft,
  ChevronRight,
  Download,
  Gift,
  MessageCircle,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react'
import {
  birthdayService,
  type BirthdayOffer,
  type OrderCustomer,
} from '../../services/birthdayService'
import {
  buildBirthdayMessage,
  dayOfYear,
  daysInMonth,
  daysUntilBirthday,
  DEFAULT_BIRTHDAY_TEMPLATE,
  exportBirthdaysToCSV,
  formatBirthday,
  isBirthdayInRange,
  MONTH_NAMES,
  MONTH_SHORT,
  monthDayOf,
  presetRange,
  type BirthdayCustomer,
  type BirthdayPreset,
  type MonthDay,
  type MonthDayRange,
} from '../../lib/birthdays'
import { formatPhone, toWhatsAppUrl } from '../../lib/phone'
import { BirthdayCustomerModal } from './BirthdayCustomerModal'

type SubTab = 'upcoming' | 'none'

interface Filter {
  preset: BirthdayPreset
  fromMonth: string
  fromDay: string
  toMonth: string
  toDay: string
}

const ALL_FILTER: Filter = { preset: 'all', fromMonth: '', fromDay: '', toMonth: '', toDay: '' }

const rangeOf = (f: Filter): MonthDayRange | null => {
  if (f.preset === 'week') {
    const start = new Date()
    const end = new Date()
    end.setDate(end.getDate() + 6)
    return { from: monthDayOf(start), to: monthDayOf(end) }
  }
  if (f.preset !== 'custom') return presetRange(f.preset)
  if (!f.fromMonth) return null
  const from = { month: Number(f.fromMonth), day: Number(f.fromDay) || 1 }
  const toMonth = Number(f.toMonth || f.fromMonth)
  const to = { month: toMonth, day: Number(f.toDay) || (f.toMonth ? daysInMonth(toMonth) : Number(f.fromDay) || daysInMonth(toMonth)) }
  return { from, to }
}

/** Customers inside the range, soonest first (all = next birthday first). */
const applyFilter = (customers: BirthdayCustomer[], range: MonthDayRange | null): BirthdayCustomer[] => {
  if (!range) {
    return [...customers].sort((a, b) => daysUntilBirthday(a) - daysUntilBirthday(b) || a.name.localeCompare(b.name))
  }
  const start = dayOfYear(range.from)
  const offset = (c: BirthdayCustomer) => (dayOfYear({ month: c.birth_month, day: c.birth_day }) - start + 366) % 366
  return customers
    .filter((c) => isBirthdayInRange(c, range))
    .sort((a, b) => offset(a) - offset(b) || a.name.localeCompare(b.name))
}

const initials = (name: string) =>
  (name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?'

const fieldCls = 'w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none focus:border-accent focus:ring-2 focus:ring-accent/15'
const boxCls = 'overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm'
const capCls = 'mb-1.5 text-[9px] font-black uppercase tracking-wider text-black'

/** Period pills plus an optional From / To (month + day). */
const RangePicker: React.FC<{ filter: Filter; active: BirthdayPreset; onChange: (f: Filter) => void }> = ({ filter, active, onChange }) => {
  const miniSel = 'rounded-lg border border-black/10 bg-white px-2 py-1.5 text-[11px] font-bold text-black outline-none focus:border-accent cursor-pointer'
  const pick = (label: string, monthKey: 'fromMonth' | 'toMonth', dayKey: 'fromDay' | 'toDay') => (
    <label className="flex items-center gap-1.5">
      <span className="text-[9px] font-black uppercase tracking-wider text-black">{label}:</span>
      <select className={miniSel} value={filter[monthKey]} onChange={(e) => onChange({ ...filter, preset: 'custom', [monthKey]: e.target.value, [dayKey]: '' })}>
        <option value="">Month</option>
        {MONTH_SHORT.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
      </select>
      <select className={miniSel} value={filter[dayKey]} onChange={(e) => onChange({ ...filter, preset: 'custom', [dayKey]: e.target.value })}>
        <option value="">Day</option>
        {Array.from({ length: filter[monthKey] ? daysInMonth(Number(filter[monthKey])) : 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
      </select>
    </label>
  )
  const presets: [Exclude<BirthdayPreset, 'custom'>, string][] = [['today', 'Today'], ['week', 'Next 7 Days'], ['month', 'This Month'], ['all', 'All']]
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <div className="flex flex-wrap items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1.5 shadow-xs">
        <span className="px-2 text-[9px] font-black uppercase tracking-wider text-black">Period:</span>
        {presets.map(([id, label]) => (
          <button key={id} type="button" onClick={() => onChange({ ...ALL_FILTER, preset: id })}
            className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${active === id ? 'bg-accent-dark text-white shadow-sm' : 'text-black hover:bg-black/5'}`}>
            {label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-black/10 bg-white px-3 py-1.5 shadow-xs">
        {pick('From', 'fromMonth', 'fromDay')}
        {pick('To', 'toMonth', 'toDay')}
      </div>
    </div>
  )
}

// ───────────────────────── Panel ─────────────────────────
export const BirthdayPanel: React.FC = () => {
  const [subTab, setSubTab] = useState<SubTab>('upcoming')
  const [customers, setCustomers] = useState<BirthdayCustomer[]>([])
  const [orderCustomers, setOrderCustomers] = useState<OrderCustomer[]>([])
  const [offers, setOffers] = useState<BirthdayOffer[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [filter, setFilter] = useState<Filter>({ ...ALL_FILTER, preset: 'today' })
  const [pickedDay, setPickedDay] = useState<MonthDay | null>(null)
  const [calMonth, setCalMonth] = useState(() => new Date().getMonth() + 1)
  const [search, setSearch] = useState('')

  const [template, setTemplate] = useState(DEFAULT_BIRTHDAY_TEMPLATE)
  const [offerId, setOfferId] = useState<string | null>(null)
  const [saved, setSaved] = useState({ template: DEFAULT_BIRTHDAY_TEMPLATE, offerId: null as string | null })
  const [savingSettings, setSavingSettings] = useState(false)
  const [offerEditor, setOfferEditor] = useState<{ mode: 'add' | 'edit'; text: string } | null>(null)

  const [modalOpen, setModalOpen] = useState(false)
  const [modalCustomer, setModalCustomer] = useState<Partial<BirthdayCustomer> | null>(null)

  const flash = useCallback((message: string) => {
    setNotice(message)
    window.setTimeout(() => setNotice(''), 2600)
  }, [])

  const load = useCallback(async () => {
    const [cust, ord, off, set] = await Promise.all([
      birthdayService.listCustomers(),
      birthdayService.listOrderCustomers(),
      birthdayService.listOffers(),
      birthdayService.getSettings(),
    ])
    setError(cust.data ? '' : cust.error)
    if (cust.data) setCustomers(cust.data)
    if (ord.data) setOrderCustomers(ord.data)
    if (off.data) setOffers(off.data)
    if (set.data) {
      setTemplate(set.data.message_template)
      setOfferId(set.data.selected_offer_id)
      setSaved({ template: set.data.message_template, offerId: set.data.selected_offer_id })
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial data load
    void load()
  }, [load])

  const selectedOffer = offers.find((o) => o.id === offerId) || null
  const dirty = template !== saved.template || offerId !== saved.offerId

  /** A day picked on the calendar wins over the period buttons. */
  const range = useMemo(() => (pickedDay ? { from: pickedDay, to: pickedDay } : rangeOf(filter)), [pickedDay, filter])
  const matches = useMemo(() => applyFilter(customers, range), [customers, range])
  const billCount = useMemo(() => new Map(orderCustomers.map((c) => [c.phone, c.orders])), [orderCustomers])
  const missing = useMemo(() => {
    const known = new Set(customers.map((c) => c.phone))
    return orderCustomers.filter((c) => !known.has(c.phone))
  }, [customers, orderCustomers])
  const missingShown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? missing.filter((c) => `${c.name} ${c.phone}`.toLowerCase().includes(q)) : missing
  }, [missing, search])

  const preview = buildBirthdayMessage(template, { name: (matches[0]?.name || 'Aarav').split(' ')[0], offer: selectedOffer?.title || '' })

  const sendOffer = (c: BirthdayCustomer) => {
    const message = buildBirthdayMessage(template, { name: c.name.split(' ')[0], offer: selectedOffer?.title || '' })
    window.open(toWhatsAppUrl(c.phone, message), '_blank', 'noopener')
  }

  const openAdd = (prefill?: Partial<BirthdayCustomer>) => {
    setModalCustomer(prefill || null)
    setModalOpen(true)
  }

  const handleSaved = (c: BirthdayCustomer) => {
    setCustomers((prev) => [...prev.filter((p) => p.id !== c.id && p.phone !== c.phone), c])
    setModalOpen(false)
    flash(`${c.name}'s birthday saved`)
  }

  const handleDelete = async (c: BirthdayCustomer) => {
    if (!window.confirm(`Remove ${c.name}'s birthday?`)) return
    const { error: err } = await birthdayService.deleteCustomer(c.id)
    if (err) return flash(err)
    setCustomers((prev) => prev.filter((p) => p.id !== c.id))
    setModalOpen(false)
  }

  const saveSettings = async () => {
    setSavingSettings(true)
    const { error: err } = await birthdayService.saveSettings({ message_template: template, selected_offer_id: offerId })
    setSavingSettings(false)
    if (err) return flash(err)
    setSaved({ template, offerId })
    flash('Offer message saved')
  }

  const submitOffer = async () => {
    if (!offerEditor) return
    const result =
      offerEditor.mode === 'add'
        ? await birthdayService.addOffer(offerEditor.text)
        : await birthdayService.updateOffer(offerId as string, offerEditor.text)
    if (result.error || !result.data) return flash(result.error || 'Could not save the offer')
    const offer = result.data
    setOffers((prev) => (offerEditor.mode === 'add' ? [...prev, offer] : prev.map((o) => (o.id === offer.id ? offer : o))))
    setOfferId(offer.id)
    setOfferEditor(null)
  }

  const deleteOffer = async () => {
    if (!selectedOffer || !window.confirm(`Delete the offer "${selectedOffer.title}"?`)) return
    const { error: err } = await birthdayService.deleteOffer(selectedOffer.id)
    if (err) return flash(err)
    setOffers((prev) => prev.filter((o) => o.id !== selectedOffer.id))
    setOfferId(null)
  }

  const today = monthDayOf(new Date())
  const year = new Date().getFullYear()
  const firstWeekday = new Date(year, calMonth - 1, 1).getDay()
  const birthdayDays = new Set(customers.filter((c) => c.birth_month === calMonth).map((c) => c.birth_day))
  const statCards = [
    { label: "Today's Birthdays", value: customers.filter((c) => daysUntilBirthday(c) === 0).length, sub: 'Celebrate them today', Icon: Cake, tile: 'bg-accent/15 text-accent-dark' },
    { label: 'Next 7 Days', value: customers.filter((c) => daysUntilBirthday(c) <= 6).length, sub: 'Coming up this week', Icon: Gift, tile: 'bg-blue-100 text-blue-600' },
    { label: `In ${MONTH_NAMES[today.month - 1]}`, value: customers.filter((c) => c.birth_month === today.month).length, sub: 'Birthdays this month', Icon: MessageCircle, tile: 'bg-green-100 text-green-600' },
    { label: 'Missing Birthday', value: missing.length, sub: 'Customers to update', Icon: UserPlus, tile: 'bg-red-100 text-red-600' },
  ]

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-5 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-[28px] font-black text-black tracking-tight leading-tight">Birthday Celebrations</h2>
          <p className="text-xs text-black/70 font-semibold mt-1">Never miss a birthday. Send a personal offer on WhatsApp in one tap.</p>
        </div>
        <button type="button" onClick={() => openAdd()} className="inline-flex items-center gap-1.5 rounded-xl border-2 border-accent-dark bg-accent-dark px-5 py-2 text-[11px] font-black uppercase tracking-wider text-white shadow-sm transition-all hover:brightness-90 active:scale-95 cursor-pointer">
          <UserPlus size={16} /> Add Customer
        </button>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {statCards.map((c) => (
          <div key={c.label} className="flex items-center justify-between gap-2 rounded-2xl border border-black/10 bg-white px-4 py-4 shadow-sm">
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-wider text-accent-dark">{c.label}</p>
              <p className="mt-1.5 text-xl font-black text-black">{c.value}</p>
              <p className="text-[10px] font-semibold text-black/50">{c.sub}</p>
            </div>
            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-black/5 ${c.tile}`}><c.Icon size={18} /></div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1.5 shadow-xs">
          <span className="px-2 text-[9px] font-black uppercase tracking-wider text-black">View:</span>
          {([['upcoming', 'Birthdays'], ['none', `No Birthday (${missing.length})`]] as [SubTab, string][]).map(([id, label]) => (
            <button key={id} type="button" onClick={() => setSubTab(id)}
              className={`whitespace-nowrap rounded-xl px-3.5 py-1.5 text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${subTab === id ? 'bg-accent-dark text-white shadow-sm' : 'text-black hover:bg-black/5'}`}>
              {label}
            </button>
          ))}
        </div>
        {subTab === 'upcoming' && (
          <RangePicker filter={filter} active={pickedDay ? 'custom' : filter.preset} onChange={(f) => { setPickedDay(null); setFilter(f) }} />
        )}
      </div>

      {error && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-800">{error}</div>}
      {notice && <div className="rounded-xl border border-accent/40 bg-accent/10 px-4 py-2.5 text-xs font-bold text-accent-dark">{notice}</div>}

      {subTab === 'upcoming' && (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[300px_minmax(0,1fr)_360px]">
          {/* Calendar */}
          <div className={boxCls}>
            <div className="flex items-center justify-between border-b border-accent/40 bg-gradient-to-r from-accent/20 via-white to-accent/20 px-4 py-3">
              <button type="button" onClick={() => setCalMonth((m) => (m === 1 ? 12 : m - 1))} aria-label="Previous month" className="flex h-8 w-8 items-center justify-center rounded-lg text-accent-dark transition-colors hover:bg-accent/20 cursor-pointer"><ChevronLeft size={16} /></button>
              <div className="text-center">
                <p className="text-sm font-black tracking-wide text-black">{MONTH_NAMES[calMonth - 1]}</p>
                <p className="text-[9px] font-black uppercase tracking-[0.25em] text-accent-dark">{birthdayDays.size} birthday day{birthdayDays.size === 1 ? '' : 's'}</p>
              </div>
              <button type="button" onClick={() => setCalMonth((m) => (m === 12 ? 1 : m + 1))} aria-label="Next month" className="flex h-8 w-8 items-center justify-center rounded-lg text-accent-dark transition-colors hover:bg-accent/20 cursor-pointer"><ChevronRight size={16} /></button>
            </div>
            <div className="p-4">
              <div className="grid grid-cols-7 gap-1 text-center">
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} className="pb-1 text-[9px] font-black uppercase text-black/40">{d}</span>)}
                {Array.from({ length: firstWeekday }, (_, i) => <span key={`b${i}`} />)}
                {Array.from({ length: daysInMonth(calMonth) }, (_, i) => {
                  const d = i + 1
                  const picked = pickedDay?.month === calMonth && pickedDay.day === d
                  const isToday = today.month === calMonth && today.day === d
                  const has = birthdayDays.has(d)
                  return (
                    <button key={d} type="button" onClick={() => setPickedDay(picked ? null : { month: calMonth, day: d })}
                      className={`relative aspect-square rounded-lg text-xs font-black transition-colors cursor-pointer ${picked || isToday ? 'bg-accent-dark text-white' : has ? 'bg-accent/15 text-accent-dark hover:bg-accent/25' : 'text-black hover:bg-black/5'}`}>
                      {d}
                      {has && <span className={`absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full ${picked || isToday ? 'bg-white' : 'bg-accent-dark'}`} />}
                    </button>
                  )
                })}
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-black/10 pt-3">
                <p className="flex items-center gap-1.5 text-[10px] font-semibold text-black/50"><span className="h-2 w-2 rounded-sm bg-accent/40" /> Has birthdays</p>
                <button type="button" onClick={() => { setCalMonth(today.month); setPickedDay(today) }} className="rounded-lg border border-black/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider hover:bg-accent-dark hover:text-white transition-colors cursor-pointer">Today</button>
              </div>
            </div>
          </div>

          {/* List */}
          <div className={`${boxCls} min-w-0`}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 px-5 py-4">
              <div>
                <h3 className="text-base font-black text-black">Birthdays <span className="ml-1 rounded-full bg-accent-dark px-2 py-0.5 text-[10px] font-black text-white">{matches.length}</span></h3>
                <p className="mt-0.5 text-[11px] font-medium text-black/60">
                  {pickedDay ? `Showing ${pickedDay.day} ${MONTH_NAMES[pickedDay.month - 1]}` : 'Pick a day on the calendar or a period above'}
                </p>
              </div>
              <button type="button" onClick={() => exportBirthdaysToCSV(matches)} disabled={matches.length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl border-2 border-accent-dark bg-white px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-accent-dark transition-colors hover:bg-accent/10 disabled:opacity-40 cursor-pointer">
                <Download size={13} /> Export CSV
              </button>
            </div>
            <div className="max-h-[34rem] divide-y divide-black/5 overflow-y-auto">
              {matches.map((c) => {
                const left = daysUntilBirthday(c)
                const isToday = left === 0
                const turning = c.birth_year ? year + (new Date(year, c.birth_month - 1, c.birth_day) < new Date(year, today.month - 1, today.day) ? 1 : 0) - c.birth_year : null
                const bills = billCount.get(c.phone) || 0
                return (
                  <div key={c.id} className={`flex flex-wrap items-center gap-3 px-5 py-3.5 ${isToday ? 'bg-gradient-to-r from-accent/10 to-transparent' : 'hover:bg-black/[0.02]'}`}>
                    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-black ${isToday ? 'bg-gradient-to-br from-accent-light via-accent to-accent-dark text-black' : 'bg-accent-dark text-white'}`}>{initials(c.name)}</span>
                    <div className="min-w-[160px] flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <p className="min-w-0 truncate text-sm font-black text-black">{c.name || 'Unnamed customer'}</p>
                        <span className={`shrink-0 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider ${isToday ? 'border-accent-dark bg-accent-dark text-white' : left <= 7 ? 'border-amber-300 bg-amber-100 text-amber-800' : 'border-black/10 bg-white text-black/60'}`}>
                          {isToday ? 'Today' : left === 1 ? 'Tomorrow' : `In ${left} days`}
                        </span>
                      </div>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold text-black/55">
                        <span className="font-mono font-bold text-black/65">{formatPhone(c.phone)}</span>
                        <span className="text-black/20">•</span>
                        <span className="whitespace-nowrap font-black text-black">🎂 {formatBirthday({ ...c, birth_year: null })}</span>
                        <span className="text-black/20">•</span>
                        <span className="whitespace-nowrap">{turning ? `Turns ${turning}` : 'Age not known'} · {bills} bill{bills === 1 ? '' : 's'}</span>
                      </p>
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-2">
                      <button type="button" onClick={() => openAdd(c)} title="Edit birthday" className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 bg-white text-black transition-colors hover:bg-accent-dark hover:text-white cursor-pointer">
                        <Pencil size={13} />
                      </button>
                      <button type="button" onClick={() => sendOffer(c)} title="Send the birthday message on WhatsApp"
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-[10px] font-black uppercase tracking-wider text-white transition-colors hover:bg-emerald-600 cursor-pointer">
                        <MessageCircle size={13} /> Wish
                      </button>
                    </div>
                  </div>
                )
              })}
              {matches.length === 0 && (
                <div className="flex flex-col items-center px-5 py-14 text-center">
                  <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent/10 text-accent-dark"><Cake size={24} /></span>
                  <p className="text-sm font-black text-black">{loading ? 'Loading…' : 'No birthdays in this period'}</p>
                  {!loading && <p className="mt-1 text-[11px] font-medium text-black/50">Try another day or period, or add a customer&apos;s birthday.</p>}
                </div>
              )}
            </div>
          </div>

          {/* Offer and message */}
          <div className="space-y-4 rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-dark text-white"><Gift size={18} /></span>
                <div>
                  <h3 className="text-base font-black text-black">Birthday Offer</h3>
                  <p className="mt-0.5 text-[11px] font-medium text-black/60">Sent when you tap &quot;Wish&quot;.</p>
                </div>
              </div>
              <button type="button" onClick={() => void saveSettings()} disabled={!dirty || savingSettings}
                className="inline-flex items-center gap-1.5 rounded-xl bg-accent-dark px-3 py-2 text-[10px] font-black uppercase tracking-wider text-white transition-colors hover:brightness-90 disabled:bg-gray-100 disabled:text-gray-400 cursor-pointer">
                <Save size={13} /> {savingSettings ? 'Saving…' : 'Save'}
              </button>
            </div>

            <div>
              <p className={capCls}>Offer</p>
              {offerEditor ? (
                <div className="flex gap-2">
                  <input autoFocus className={fieldCls} placeholder="e.g. 15% off on shirts" value={offerEditor.text}
                    onChange={(e) => setOfferEditor({ ...offerEditor, text: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter') void submitOffer() }} />
                  <button type="button" onClick={() => void submitOffer()} className="rounded-xl bg-accent-dark px-3 text-[10px] font-black uppercase tracking-wider text-white hover:brightness-90 cursor-pointer">Save</button>
                  <button type="button" onClick={() => setOfferEditor(null)} aria-label="Cancel" className="rounded-xl border border-black/10 px-2.5 text-black/60 hover:bg-black/5 cursor-pointer"><X size={15} /></button>
                </div>
              ) : (
                <>
                  <div className="flex gap-2">
                    <select className={`${fieldCls} cursor-pointer`} value={offerId || ''} onChange={(e) => setOfferId(e.target.value || null)}>
                      <option value="">{offers.length === 0 ? 'No offers yet. Add one' : 'No offer (just wish them)'}</option>
                      {offers.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
                    </select>
                    <button type="button" onClick={() => selectedOffer && setOfferEditor({ mode: 'edit', text: selectedOffer.title })} disabled={!selectedOffer} title="Edit offer"
                      className="rounded-xl border border-black/10 px-2.5 text-black hover:bg-black/5 disabled:opacity-40 cursor-pointer"><Pencil size={14} /></button>
                    <button type="button" onClick={() => void deleteOffer()} disabled={!selectedOffer} title="Delete offer"
                      className="rounded-xl border border-red-200 bg-red-50 px-2.5 text-red-600 hover:bg-red-100 disabled:opacity-40 cursor-pointer"><Trash2 size={14} /></button>
                  </div>
                  <button type="button" onClick={() => setOfferEditor({ mode: 'add', text: '' })}
                    className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-accent-dark/50 py-2 text-[10px] font-black uppercase tracking-wider text-accent-dark hover:bg-accent/5 cursor-pointer">
                    <Plus size={13} /> Add Offer
                  </button>
                </>
              )}
            </div>

            <div>
              <p className={capCls}>Message</p>
              <textarea rows={6} className={`${fieldCls} font-medium leading-relaxed`} value={template} onChange={(e) => setTemplate(e.target.value)} />
              <p className="mt-1 text-[10px] font-medium text-black/50">
                Use <b>{'{name}'}</b>, <b>{'{offer}'}</b>, <b>{'{shop}'}</b>, <b>{'{phone}'}</b>, <b>{'{instagram}'}</b>.
                {template !== DEFAULT_BIRTHDAY_TEMPLATE && (
                  <button type="button" onClick={() => setTemplate(DEFAULT_BIRTHDAY_TEMPLATE)} className="ml-2 font-bold underline cursor-pointer">Reset message</button>
                )}
              </p>
            </div>

            <div className="rounded-xl bg-[#ECE5DD] p-3">
              <p className="mb-2 text-[9px] font-black uppercase tracking-wider text-black/60">WhatsApp Preview</p>
              <div className="ml-auto max-w-[92%] rounded-xl rounded-tr-sm bg-[#DCF8C6] px-3 py-2 shadow-sm">
                <p className="whitespace-pre-wrap text-[11px] leading-relaxed text-black">{preview}</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'none' && (
        <div className={boxCls}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 px-5 py-4">
            <div>
              <h3 className="text-base font-black text-black">Customers without a birthday</h3>
              <p className="mt-0.5 text-[11px] font-medium text-black/60">Add their birthday so you can wish them with an offer.</p>
            </div>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-black/40" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or number..."
                className="w-60 rounded-xl border border-black/10 py-2 pl-8 pr-3 text-xs font-semibold outline-none focus:border-accent focus:ring-2 focus:ring-accent/15" />
            </div>
          </div>
          <div className="max-h-[36rem] divide-y divide-black/5 overflow-y-auto">
            {missingShown.slice(0, 300).map((c) => (
              <div key={c.phone} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-black/[0.02]">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/5 text-xs font-black text-black/60">{initials(c.name)}</span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black text-black">{c.name || 'Unnamed customer'}</p>
                    <p className="text-[11px] font-semibold text-black/50">
                      <span className="font-mono">{formatPhone(c.phone)}</span> · {c.orders} bill{c.orders === 1 ? '' : 's'}
                      {c.lastPurchase ? ` · last ${new Date(c.lastPurchase).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` : ''}
                    </p>
                  </div>
                </div>
                <button type="button" onClick={() => openAdd({ name: c.name, phone: c.phone })} className="inline-flex items-center gap-1.5 rounded-lg border-2 border-accent-dark px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-accent-dark hover:bg-accent/10 cursor-pointer">
                  <Cake size={13} /> Add Birthday
                </button>
              </div>
            ))}
            {missingShown.length === 0 && (
              <p className="px-5 py-12 text-center text-xs font-bold text-black/50">
                {loading ? 'Loading…' : missing.length === 0 ? 'Every customer who has bought has a birthday saved.' : 'No customers match your search.'}
              </p>
            )}
          </div>
        </div>
      )}

      {modalOpen && (
        <BirthdayCustomerModal
          onClose={() => setModalOpen(false)}
          onSaved={handleSaved}
          customer={modalCustomer}
          onDelete={modalCustomer?.id ? () => void handleDelete(modalCustomer as BirthdayCustomer) : undefined}
        />
      )}
    </div>
  )
}
