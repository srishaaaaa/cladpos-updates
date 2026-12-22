import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { BRAND_EN } from '../lib/brand'
import { run } from '../lib/actionResult'
import { requireAdmin } from '../lib/role'
import {
  DEFAULT_SETTINGS, addMonths, daysBetween, feesDue, stateOf, todayIST,
  type Eligibility, type Member, type MemberEvent, type MemberMessage, type MemberSettings, type MessageKind, type Overview, type PayMethod, type PaymentStatus, type Plan, type Source,
} from '../lib/membershipTypes'
import { fillOffer, msgActivation, msgEligibility, msgExpiry, msgFee, msgRenewal, msgUpgrade } from '../lib/membershipMessages'

/* Membership data layer. Same behaviour as the server version in daddys-mens, but it talks to Supabase from the
   browser (the tables allow it, like the advance-orders tables). Every action returns a Result the screens unwrap. */

const NEEDS_MIGRATION = "Membership isn't fully set up yet. Run supabase/migrations/20261118_0038_membership.sql in the Supabase SQL editor."
const missing = (m: string) => /membership|relation .* does not exist|column .* does not exist|schema cache/i.test(m)
const num = (v: unknown) => Number(v ?? 0)
const str = (v: unknown) => (v == null ? '' : String(v))
const last10 = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-10)
type Row = Record<string, unknown>
const shop = () => BRAND_EN

const db = () => {
  if (!isSupabaseConfigured) throw new Error('Connect Supabase to use memberships.')
  return supabase
}

/* ---------------------------------------------------------------- row mapping */
const ELIG: Eligibility[] = ['manual', 'single_bill', 'cumulative']
const SOURCES: Source[] = ['manual', 'single_bill', 'cumulative']
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [])

const planOf = (r: Row): Plan => ({
  id: str(r.id),
  name: str(r.name),
  fee: num(r.fee),
  months: Number(r.validity_months) || 12,
  discountPct: num(r.discount_pct),
  birthdayPct: num(r.birthday_pct),
  description: str(r.description),
  active: !!r.is_active,
  eligibility: ELIG.includes(r.eligibility as Eligibility) ? (r.eligibility as Eligibility) : 'manual',
  threshold: num(r.threshold),
  minBill: num(r.min_bill),
  offerText: str(r.offer_text),
  offerValidUntil: r.offer_valid_until ? str(r.offer_valid_until) : null,
  offerPct: num(r.offer_pct),
  onlyCategories: strList(r.only_categories),
  onlyProducts: strList(r.only_products),
})

function memberOf(r: Row, plans: Map<string, Plan>): Member {
  const plan = r.plan_id ? plans.get(str(r.plan_id)) : undefined
  return {
    id: str(r.id),
    memberNo: str(r.member_no),
    name: str(r.name),
    phone: str(r.phone),
    planId: r.plan_id ? str(r.plan_id) : null,
    planName: plan?.name ?? str(r.plan_name),
    discountPct: plan?.discountPct ?? 0,
    birthdayPct: plan?.birthdayPct ?? 0,
    minBill: plan?.minBill ?? 0,
    offerText: plan?.offerText ?? '',
    offerValidUntil: plan?.offerValidUntil ?? null,
    offerPct: plan?.offerPct ?? 0,
    onlyCategories: plan?.onlyCategories ?? [],
    onlyProducts: plan?.onlyProducts ?? [],
    joinedAt: new Date(str(r.joined_at)).toISOString(),
    expiresAt: r.expires_at ? str(r.expires_at) : null,
    paymentStatus: r.payment_status === 'pending' ? 'pending' : 'paid',
    feeDueDate: r.payment_status === 'pending' && r.fee_due_date ? str(r.fee_due_date) : null,
    birthday: r.birthday ? str(r.birthday) : null,
    off: r.status === 'inactive',
    source: SOURCES.includes(r.source as Source) ? (r.source as Source) : 'manual',
  }
}

const eventOf = (r: Row): MemberEvent => ({
  id: str(r.id), memberId: str(r.member_id), kind: r.kind as MemberEvent['kind'], planName: str(r.plan_name), fromPlan: str(r.from_plan), amount: num(r.amount),
  status: r.status === 'pending' ? 'pending' : 'paid', source: SOURCES.includes(r.source as Source) ? (r.source as Source) : 'manual',
  at: new Date(str(r.created_at)).toISOString(),
  method: r.method === 'cash' || r.method === 'upi' || r.method === 'card' ? r.method : null,
})

const messageOf = (r: Row): MemberMessage => ({
  id: str(r.id), memberId: r.member_id ? str(r.member_id) : null, phone: str(r.phone), name: str(r.name), kind: r.kind as MessageKind, text: str(r.text),
  status: r.status as MemberMessage['status'], createdAt: new Date(str(r.created_at)).toISOString(), sentAt: r.sent_at ? new Date(str(r.sent_at)).toISOString() : null,
})

const settingsOf = (r: Row | null | undefined): MemberSettings =>
  r
    ? {
        basis: r.eligibility_basis === 'subtotal' ? 'subtotal' : 'net',
        msgActivation: r.msg_activation !== false, msgUpgrade: r.msg_upgrade !== false, msgRenewal: r.msg_renewal !== false,
        msgExpiry: r.msg_expiry !== false, msgEligibility: r.msg_eligibility !== false, msgOffers: r.msg_offers !== false, countCurrentBill: r.count_current_bill !== false,
        reminderDays: str(r.reminder_days ?? '7,3,0').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n >= 0 && n <= 60),
        feeAlerts: r.fee_alerts !== false,
        feeAlertSound: r.fee_alert_sound !== false,
        feeDueDays: Number.isInteger(r.fee_due_days) ? (r.fee_due_days as number) : DEFAULT_SETTINGS.feeDueDays,
        msgFee: r.msg_fee !== false,
      }
    : DEFAULT_SETTINGS

/* ---------------------------------------------------------------- settings */
async function getSettings(): Promise<MemberSettings> {
  const { data } = await db().from('membership_settings').select('*').eq('id', 'default').maybeSingle()
  return settingsOf(data as Row | null)
}

const dueDays = (n: unknown) => {
  const v = Math.round(Number(n))
  return Number.isFinite(v) && v >= 0 && v <= 365 ? v : DEFAULT_SETTINGS.feeDueDays
}

async function saveSettings(s: MemberSettings): Promise<MemberSettings> {
  const days = [...new Set((s.reminderDays ?? []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 60))].sort((a, b) => b - a)
  const { data, error } = await db()
    .from('membership_settings')
    .upsert({
      id: 'default', eligibility_basis: s.basis === 'subtotal' ? 'subtotal' : 'net',
      msg_activation: !!s.msgActivation, msg_upgrade: !!s.msgUpgrade, msg_renewal: !!s.msgRenewal, msg_expiry: !!s.msgExpiry,
      msg_eligibility: !!s.msgEligibility, msg_offers: !!s.msgOffers, count_current_bill: s.countCurrentBill !== false, reminder_days: days.join(','),
      fee_alerts: s.feeAlerts !== false, fee_alert_sound: s.feeAlertSound !== false, fee_due_days: dueDays(s.feeDueDays), msg_fee: s.msgFee !== false, updated_at: new Date().toISOString(),
    })
    .select('*')
    .single()
  if (error) throw new Error(missing(error.message) ? NEEDS_MIGRATION : error.message)
  return settingsOf(data as Row)
}

/* ---------------------------------------------------------------- messages (the shop sends them with one tap) */
async function queue(settings: MemberSettings, m: { kind: MessageKind; memberId: string | null; phone: string; name: string; text: string; key?: string }): Promise<MemberMessage | null> {
  const on = { activation: settings.msgActivation, upgrade: settings.msgUpgrade, renewal: settings.msgRenewal, expiry: settings.msgExpiry, eligibility: settings.msgEligibility, offer: settings.msgOffers, fee: settings.msgFee }[m.kind]
  if (!on) return null
  const { data, error } = await db()
    .from('membership_messages')
    .insert({ kind: m.kind, member_id: m.memberId, phone: last10(m.phone), name: m.name, text: m.text, reminder_key: m.key ?? null })
    .select('*')
    .single()
  if (error) {
    if (error.code !== '23505') console.error('Could not queue the membership message:', error.message)
    return null
  }
  return messageOf(data as Row)
}

async function markMessage(id: string, status: 'sent' | 'failed' | 'pending'): Promise<MemberMessage> {
  const { data, error } = await db().from('membership_messages').update({ status, sent_at: status === 'sent' ? new Date().toISOString() : null }).eq('id', id).select('*').single()
  if (error) throw new Error(error.message)
  return messageOf(data as Row)
}

async function markMessages(ids: string[], status: 'sent' | 'failed' | 'pending'): Promise<MemberMessage[]> {
  if (!ids.length) return []
  const { data, error } = await db().from('membership_messages').update({ status, sent_at: status === 'sent' ? new Date().toISOString() : null }).in('id', ids).select('*')
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map(messageOf)
}

async function deleteMessages(ids: string[]): Promise<string[]> {
  if (!ids.length) return []
  const { error } = await db().from('membership_messages').delete().in('id', ids)
  if (error) throw new Error(error.message)
  return ids
}

/* ---------------------------------------------------------------- overview */
/** Plans, members, fee history, settings and waiting messages in one go; also prepares any due expiry / fee reminders. */
async function overview(): Promise<Overview> {
  const c = db()
  const [pl, mb, pay, st, ms] = await Promise.all([
    c.from('membership_plans').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: true }),
    c.from('memberships').select('*').order('created_at', { ascending: false }).limit(5000),
    c.from('membership_payments').select('*').order('created_at', { ascending: false }).limit(5000),
    c.from('membership_settings').select('*').eq('id', 'default').maybeSingle(),
    c.from('membership_messages').select('*').order('created_at', { ascending: false }).limit(1000),
  ])
  for (const r of [pl, mb]) if (r.error) throw new Error(missing(r.error.message) ? NEEDS_MIGRATION : r.error.message)
  const plans = ((pl.data ?? []) as Row[]).map(planOf)
  const byId = new Map(plans.map((p) => [p.id, p]))
  const members = ((mb.data ?? []) as Row[]).map((r) => memberOf(r, byId))
  const events = ((pay.data ?? []) as Row[]).map(eventOf)
  const settings = settingsOf(st.data as Row | null)
  const messages = ((ms.data ?? []) as Row[]).map(messageOf)

  // Expiry reminders that are due now (once per membership, expiry date and reminder day).
  if (settings.msgExpiry && settings.reminderDays.length && !ms.error) {
    const today = todayIST()
    const rows: Row[] = []
    for (const m of members) {
      if (!m.expiresAt || stateOf(m, today) !== 'active') continue
      const left = daysBetween(today, m.expiresAt)
      const due = settings.reminderDays.filter((d) => left <= d && left >= 0).sort((a, b) => a - b)[0] // the closest one that has been reached
      if (due === undefined) continue
      rows.push({ kind: 'expiry', member_id: m.id, phone: m.phone, name: m.name, reminder_key: `${m.id}:${m.expiresAt}:${due}`, text: msgExpiry({ shop: shop(), name: m.name, plan: m.planName || 'Membership', expiresAt: m.expiresAt, daysLeft: left }) })
    }
    if (rows.length) {
      const { data } = await c.from('membership_messages').upsert(rows, { onConflict: 'reminder_key', ignoreDuplicates: true }).select('*')
      for (const r of (data ?? []) as Row[]) messages.unshift(messageOf(r))
    }
  }

  // Fee reminders for pending fees that have reached their due date (once per member and due date).
  const due = feesDue(members)
  if (settings.msgFee && due.length && !ms.error) {
    const owed = new Map<string, number>()
    for (const e of events) if (e.status === 'pending' && !owed.has(e.memberId)) owed.set(e.memberId, e.amount) // newest first
    const rows = due.map((m) => ({
      kind: 'fee', member_id: m.id, phone: m.phone, name: m.name, reminder_key: `fee:${m.id}:${m.feeDueDate}`,
      text: msgFee({ shop: shop(), name: m.name, plan: m.planName || 'Membership', memberNo: m.memberNo, amount: owed.get(m.id) ?? 0, dueDate: m.feeDueDate }),
    }))
    const { data } = await c.from('membership_messages').upsert(rows, { onConflict: 'reminder_key', ignoreDuplicates: true }).select('*')
    for (const r of (data ?? []) as Row[]) messages.unshift(messageOf(r))
  }

  return { plans, members, revenue: events.filter((e) => e.status === 'paid').reduce((a, e) => a + e.amount, 0), settings, events, messages }
}

async function planById(id: string): Promise<Plan> {
  const { data, error } = await db().from('membership_plans').select('*').eq('id', id).maybeSingle()
  if (error && missing(error.message)) throw new Error(NEEDS_MIGRATION)
  if (!data) throw new Error('Choose a membership plan.')
  return planOf(data as Row)
}

async function oneMember(id: string): Promise<Member> {
  const { data, error } = await db().from('memberships').select('*').eq('id', id).single()
  if (error) throw new Error(error.message)
  const plans = new Map<string, Plan>()
  const planId = (data as Row).plan_id
  if (planId) {
    const p = await planById(str(planId)).catch(() => null)
    if (p) plans.set(p.id, p)
  }
  return memberOf(data as Row, plans)
}

const cleanPayment = (p: unknown): PaymentStatus => (p === 'pending' ? 'pending' : 'paid')
const YMD = /^\d{4}-\d{2}-\d{2}$/
const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
/** The columns that record a fee's due date: only written for a pending fee. */
async function dueCols(pay: PaymentStatus, dueDate?: string | null): Promise<{ fee_due_date?: string | null }> {
  if (pay !== 'pending') return {}
  if (dueDate && YMD.test(dueDate)) return { fee_due_date: dueDate }
  const s = await getSettings()
  return { fee_due_date: addDays(todayIST(), s.feeDueDays) }
}
const cleanSource = (s: unknown): Source => (s === 'single_bill' || s === 'cumulative' ? s : 'manual')

async function logPayment(memberId: string, plan: Plan, status: PaymentStatus, kind: 'join' | 'renewal' | 'upgrade', source: Source, fromPlan = ''): Promise<MemberEvent | undefined> {
  const { data, error } = await db()
    .from('membership_payments')
    .insert({ member_id: memberId, plan_name: plan.name, from_plan: fromPlan, amount: plan.fee, status, kind, source, paid_at: status === 'paid' ? new Date().toISOString() : null })
    .select('*')
    .single()
  if (error) {
    console.error('Could not record the membership payment:', error.message)
    return undefined
  }
  return eventOf(data as Row)
}

export type RegisterInput = { name: string; phone: string; planId: string; payment: PaymentStatus; birthday?: string | null; source?: Source; dueDate?: string | null }
export type MemberResult = { member: Member; revenueDelta: number; event?: MemberEvent; message?: MemberMessage | null }

/** Registers a customer as a member: automatic Membership ID, joining date today, expiry from the plan. */
async function registerMember(i: RegisterInput): Promise<MemberResult> {
  const name = String(i.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60)
  const phone = last10(i.phone)
  if (!name) throw new Error("Enter the customer's name.")
  if (!/^[6-9]\d{9}$/.test(phone)) throw new Error('Enter a valid 10-digit mobile number.')
  const plan = await planById(i.planId)
  if (!plan.active) throw new Error('That plan is switched off. Choose another plan.')
  const birthday = i.birthday && YMD.test(i.birthday) ? i.birthday : null
  const payment = cleanPayment(i.payment)
  const source = cleanSource(i.source)

  const { data, error } = await db()
    .from('memberships')
    .insert({ name, phone, plan_id: plan.id, plan_name: plan.name, expires_at: addMonths(todayIST(), plan.months), payment_status: payment, birthday, source, ...(await dueCols(payment, i.dueDate)) })
    .select('*')
    .single()
  if (error) {
    if (error.code === '23505') {
      const { data: ex } = await db().from('memberships').select('member_no, name').eq('phone', phone).maybeSingle()
      throw new Error(ex ? `This number is already a member (${str((ex as Row).member_no)}, ${str((ex as Row).name)}).` : 'This number is already a member.')
    }
    throw new Error(missing(error.message) ? NEEDS_MIGRATION : error.message)
  }
  const member = memberOf(data as Row, new Map([[plan.id, plan]]))
  const event = await logPayment(member.id, plan, payment, 'join', source)
  const message = await queue(await getSettings(), {
    kind: 'activation', memberId: member.id, phone, name,
    text: msgActivation({ shop: shop(), name, plan: plan.name, memberNo: member.memberNo, discountPct: plan.discountPct, expiresAt: member.expiresAt, offer: plan.offerText, memberId: member.id }),
  })
  return { member, revenueDelta: payment === 'paid' ? plan.fee : 0, event, message }
}

/** Renews a membership (same plan or another). If it has not expired yet, the new period starts at its expiry. */
async function renewMember(id: string, planId: string, payment: PaymentStatus, source: Source = 'manual', dueDate?: string | null): Promise<MemberResult> {
  const plan = await planById(planId)
  if (!plan.active) throw new Error('That plan is switched off. Choose another plan.')
  const { data: cur, error: e1 } = await db().from('memberships').select('expires_at').eq('id', id).single()
  if (e1) throw new Error(e1.message)
  const today = todayIST()
  const exp = (cur as Row).expires_at ? str((cur as Row).expires_at) : ''
  const base = exp && exp > today ? exp : today
  const pay = cleanPayment(payment)
  const { data, error } = await db()
    .from('memberships')
    .update({ plan_id: plan.id, plan_name: plan.name, expires_at: addMonths(base, plan.months), payment_status: pay, status: 'active', ...(await dueCols(pay, dueDate)) })
    .eq('id', id)
    .select('*')
    .single()
  if (error) throw new Error(error.message)
  const member = memberOf(data as Row, new Map([[plan.id, plan]]))
  const event = await logPayment(id, plan, pay, 'renewal', cleanSource(source))
  const message = await queue(await getSettings(), {
    kind: 'renewal', memberId: id, phone: member.phone, name: member.name,
    text: msgRenewal({ shop: shop(), name: member.name, plan: plan.name, memberNo: member.memberNo, discountPct: plan.discountPct, expiresAt: member.expiresAt, memberId: id }),
  })
  return { member, revenueDelta: pay === 'paid' ? plan.fee : 0, event, message }
}

/** Moves an active member to a different (better) plan. The new plan starts today. */
async function upgradeMember(id: string, planId: string, payment: PaymentStatus, source: Source = 'manual', dueDate?: string | null): Promise<MemberResult> {
  const plan = await planById(planId)
  if (!plan.active) throw new Error('That plan is switched off. Choose another plan.')
  const before = await oneMember(id)
  if (before.planId === plan.id) throw new Error('They are already on this plan. Use Renew to extend it.')
  const pay = cleanPayment(payment)
  const { data, error } = await db()
    .from('memberships')
    .update({ plan_id: plan.id, plan_name: plan.name, expires_at: addMonths(todayIST(), plan.months), payment_status: pay, status: 'active', ...(await dueCols(pay, dueDate)) })
    .eq('id', id)
    .select('*')
    .single()
  if (error) throw new Error(error.message)
  const member = memberOf(data as Row, new Map([[plan.id, plan]]))
  const event = await logPayment(id, plan, pay, 'upgrade', cleanSource(source), before.planName)
  const message = await queue(await getSettings(), {
    kind: 'upgrade', memberId: id, phone: member.phone, name: member.name,
    text: msgUpgrade({ shop: shop(), name: member.name, from: before.planName, plan: plan.name, memberNo: member.memberNo, discountPct: plan.discountPct, expiresAt: member.expiresAt, offer: plan.offerText, memberId: id }),
  })
  return { member, revenueDelta: pay === 'paid' ? plan.fee : 0, event, message }
}

export type BillingEnroll = { kind: 'activate' | 'upgrade' | 'renew'; planId: string; phone: string; name: string; source: Source }
/** Called when a bill is completed with a membership activation / upgrade / renewal on it. The fee was charged on that bill. */
async function enrollFromBilling(i: BillingEnroll): Promise<MemberResult & { label: string }> {
  const phone = last10(i.phone)
  const plan = await planById(i.planId)
  const src = cleanSource(i.source)
  if (i.kind === 'activate') {
    const r = await registerMember({ name: i.name || 'Customer', phone, planId: plan.id, payment: 'paid', source: src })
    return { ...r, label: `${plan.name} activated` }
  }
  const { data } = await db().from('memberships').select('id').eq('phone', phone).maybeSingle()
  if (!data) throw new Error("That customer isn't a member yet.")
  const id = str((data as Row).id)
  if (i.kind === 'upgrade') return { ...(await upgradeMember(id, plan.id, 'paid', src)), label: `Upgraded to ${plan.name}` }
  return { ...(await renewMember(id, plan.id, 'paid', src)), label: `${plan.name} renewed` }
}

async function setMemberStatus(id: string, active: boolean): Promise<MemberResult> {
  const { error } = await db().from('memberships').update({ status: active ? 'active' : 'inactive' }).eq('id', id)
  if (error) throw new Error(missing(error.message) ? NEEDS_MIGRATION : error.message)
  return { member: await oneMember(id), revenueDelta: 0 }
}

/** A pending membership fee has been received (how it was paid is kept with the fee record). */
async function markPaid(id: string, method: PayMethod = 'cash', note = ''): Promise<MemberResult & { event?: MemberEvent }> {
  const how: PayMethod = method === 'upi' || method === 'card' ? method : 'cash'
  const c = db()
  const { data: pend } = await c.from('membership_payments').select('id, amount').eq('member_id', id).eq('status', 'pending').order('created_at', { ascending: false }).limit(1).maybeSingle()
  let delta = 0
  let event: MemberEvent | undefined
  if (pend) {
    const r = await c.from('membership_payments').update({ status: 'paid', paid_at: new Date().toISOString(), method: how, note: String(note ?? '').trim().slice(0, 120) || null }).eq('id', (pend as Row).id as string).select('*').single()
    if (r.error) throw new Error(r.error.message)
    event = eventOf(r.data as Row)
    delta = num((pend as Row).amount)
  }
  const u = await c.from('memberships').update({ payment_status: 'paid', fee_due_date: null }).eq('id', id)
  if (u.error) throw new Error(u.error.message)
  return { member: await oneMember(id), revenueDelta: delta, event }
}

/** Moves the date a pending fee should be paid by. */
async function setFeeDue(id: string, dueDate: string): Promise<MemberResult> {
  if (!YMD.test(dueDate)) throw new Error('Pick the date the fee should be paid by.')
  const { error } = await db().from('memberships').update({ fee_due_date: dueDate }).eq('id', id).eq('payment_status', 'pending')
  if (error) throw new Error(missing(error.message) ? NEEDS_MIGRATION : error.message)
  return { member: await oneMember(id), revenueDelta: 0 }
}

/* ---------------------------------------------------------------- eligibility + offer messages */
async function eligibilityMessage(phone: string, name: string, planId: string): Promise<MemberMessage | null> {
  const plan = await planById(planId)
  return queue(await getSettings(), { kind: 'eligibility', memberId: null, phone, name, text: msgEligibility({ shop: shop(), name, plan: plan.name, discountPct: plan.discountPct, offer: plan.offerText }) })
}

/** A promotion for the active members of one plan (or all plans). One message is prepared per member. */
async function queueOffer(planId: string | 'all', text: string): Promise<{ queued: number }> {
  const body = String(text ?? '').trim().slice(0, 900)
  if (!body) throw new Error('Write the offer message first.')
  const settings = await getSettings()
  if (!settings.msgOffers) throw new Error('Promotional offers are switched off in the membership settings.')
  const o = await overview()
  const today = todayIST()
  let queued = 0
  for (const m of o.members) {
    if (stateOf(m, today) !== 'active') continue
    if (planId !== 'all' && m.planId !== planId) continue
    const r = await queue(settings, { kind: 'offer', memberId: m.id, phone: m.phone, name: m.name, text: fillOffer(body, { name: m.name, plan: m.planName, shop: shop() }) })
    if (r) queued++
  }
  return { queued }
}

/* ---------------------------------------------------------------- plans */
export type PlanInput = {
  id?: string; name: string; fee: number; months: number; discountPct: number; birthdayPct: number; description: string; active: boolean;
  eligibility: Eligibility; threshold: number; minBill: number; offerText: string; offerValidUntil: string | null;
  offerPct: number; onlyCategories: string[]; onlyProducts: string[];
}

async function savePlan(i: PlanInput): Promise<Plan> {
  const name = String(i.name ?? '').trim().slice(0, 40)
  if (!name) throw new Error('Enter the plan name.')
  const fee = Number(i.fee)
  const months = Math.round(Number(i.months))
  const disc = Number(i.discountPct)
  const bday = Number(i.birthdayPct || 0)
  const threshold = Number(i.threshold || 0)
  const minBill = Number(i.minBill || 0)
  const eligibility: Eligibility = ELIG.includes(i.eligibility) ? i.eligibility : 'manual'
  if (!Number.isFinite(fee) || fee < 0) throw new Error("The membership fee can't be negative.")
  if (!Number.isFinite(months) || months < 1 || months > 120) throw new Error('Validity must be between 1 and 120 months.')
  if (!Number.isFinite(disc) || disc < 0 || disc > 100) throw new Error('The discount must be between 0 and 100%.')
  if (!Number.isFinite(bday) || bday < 0 || bday > 100) throw new Error('The birthday discount must be between 0 and 100%.')
  if (!Number.isFinite(threshold) || threshold < 0) throw new Error("The purchase threshold can't be negative.")
  if (eligibility !== 'manual' && threshold <= 0) throw new Error('Enter the purchase amount a customer needs to qualify, or choose manual enrolment.')
  if (!Number.isFinite(minBill) || minBill < 0) throw new Error("The minimum bill can't be negative.")
  const offerPct = Number(i.offerPct || 0)
  if (!Number.isFinite(offerPct) || offerPct < 0 || offerPct > 100) throw new Error('The extra offer discount must be between 0 and 100%.')
  if (disc + offerPct > 100) throw new Error("The member discount and the extra offer together can't be more than 100%.")
  const list = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map((x) => String(x).trim().slice(0, 80)).filter(Boolean))].slice(0, 100)
  const until = i.offerValidUntil && YMD.test(i.offerValidUntil) ? i.offerValidUntil : null
  const round = (n: number) => Math.round(n * 100) / 100
  const row = {
    name, fee: round(fee), validity_months: months, discount_pct: round(disc), birthday_pct: round(bday),
    description: String(i.description ?? '').trim().slice(0, 200), is_active: !!i.active,
    eligibility, threshold: eligibility === 'manual' ? 0 : round(threshold), min_bill: round(minBill),
    offer_text: String(i.offerText ?? '').trim().slice(0, 120), offer_valid_until: until,
    offer_pct: round(offerPct), only_categories: list(i.onlyCategories), only_products: list(i.onlyProducts),
  }
  const t = db().from('membership_plans')
  const q = i.id ? t.update(row).eq('id', i.id) : t.insert(row)
  const { data, error } = await q.select('*').single()
  if (error) throw new Error(missing(error.message) ? NEEDS_MIGRATION : error.message)
  return planOf(data as Row)
}

/** Remembers which membership was activated / upgraded / renewed on a bill (the ID exists only after the bill is saved). */
async function attachToOrder(orderId: string, memberNo: string): Promise<void> {
  const { error } = await db().from('orders').update({ member_event_no: memberNo }).eq('id', orderId)
  if (error) console.error('Could not attach the membership to the bill:', error.message)
}

/* ---------------------------------------------------------------- actions used by the screens */
/** Loads everything for the Membership screen (throws on failure; the screen shows a message). */
export const membershipOverviewAction = (): Promise<Overview> => overview()
export const registerMemberAction = (i: RegisterInput) => run(() => registerMember(i))
export const renewMemberAction = (id: string, planId: string, payment: PaymentStatus, dueDate?: string | null) => run(() => renewMember(id, planId, payment, 'manual', dueDate))
export const upgradeMemberAction = (id: string, planId: string, payment: PaymentStatus, source: Source = 'manual', dueDate?: string | null) => run(() => upgradeMember(id, planId, payment, source, dueDate))
export const enrollFromBillingAction = (i: BillingEnroll) => run(() => enrollFromBilling(i))
export const setMemberStatusAction = (id: string, active: boolean) => run(() => setMemberStatus(id, active))
export const markMemberPaidAction = (id: string, method: PayMethod = 'cash', note = '') => run(() => markPaid(id, method, note))
export const setFeeDueAction = (id: string, dueDate: string) => run(() => setFeeDue(id, dueDate))
export const savePlanAction = (i: PlanInput) => run(async () => { requireAdmin(); return savePlan(i) })
export const getMembershipSettingsAction = () => run(getSettings)
export const saveMembershipSettingsAction = (s: MemberSettings) => run(async () => { requireAdmin(); return saveSettings(s) })
export const markMessageAction = (id: string, status: 'sent' | 'failed' | 'pending') => run(() => markMessage(id, status))
export const markMessagesAction = (ids: string[], status: 'sent' | 'failed' | 'pending') => run(() => markMessages(ids.slice(0, 500), status))
export const deleteMessagesAction = (ids: string[]) => run(() => deleteMessages(ids.slice(0, 500)))
export const eligibilityMessageAction = (phone: string, name: string, planId: string) => run(() => eligibilityMessage(phone, name, planId))
export const queueOfferAction = (planId: string, text: string) => run(async () => { requireAdmin(); return queueOffer(planId, text) })
export const attachMemberToOrderAction = (orderId: string, memberNo: string) => attachToOrder(orderId, memberNo)

/** Phone-number suggestions while typing: customers from earlier bills (newest first). */
export async function suggestCustomersAction(q: string): Promise<{ phone: string; name: string }[]> {
  const digits = q.replace(/\D/g, '')
  if (digits.length < 2 || !isSupabaseConfigured) return []
  const { data } = await supabase.from('orders').select('phone, customer_name, created_at').ilike('phone', `%${digits}%`).order('created_at', { ascending: false }).limit(60)
  const seen = new Map<string, string>()
  for (const r of (data ?? []) as Row[]) {
    const p = last10(r.phone)
    if (p.length !== 10 || seen.has(p)) continue
    const n = str(r.customer_name)
    seen.set(p, n && n !== 'Guest' && n !== 'Customer' ? n : '')
  }
  return [...seen.entries()].slice(0, 8).map(([phone, name]) => ({ phone, name }))
}
