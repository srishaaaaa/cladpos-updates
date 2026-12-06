import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { BRAND_EN } from '../lib/brand'
import { run } from '../lib/actionResult'
import { requireAdmin } from '../lib/role'
import { DEFAULT_CONFIG, sanitizeConfig, type LoyaltyConfig, type MessageKey } from '../lib/loyalty/config'
import { earnFor, pointsValue, segmentOf, statsFrom } from '../lib/loyalty/engine'
import { fillMessage } from '../lib/loyalty/messages'
import { offerLive } from '../lib/loyalty/gifts'
import type {
  Audit, GiftOffer, LedgerEntry, LoyaltyCustomer, LoyaltyLookup, LoyaltyMessage, LoyaltyState,
  PurchaseStats, Reward, Segment, Voucher, VoucherSource,
} from '../lib/loyalty/types'

/* Loyalty data layer. Same behaviour as the server version in daddys-mens, but it talks to Supabase from the
   browser. Points only ever change through the loyalty_apply() database function. */

const NEEDS_MIGRATION = "Loyalty isn't set up yet. Run supabase/migrations/20261120_0039_loyalty.sql in the Supabase SQL editor."
const missing = (m: string) => /loyalty_|relation .* does not exist|column .* does not exist|schema cache|could not find the function/i.test(m)
const fail = (e: { message: string }): never => { throw new Error(missing(e.message) ? NEEDS_MIGRATION : e.message) }

type Row = Record<string, unknown>
const num = (v: unknown) => Number(v ?? 0) || 0
const str = (v: unknown) => (v == null ? '' : String(v))
const ms = (v: unknown) => (v ? new Date(String(v)).getTime() : 0)
const last10 = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-10)
const hex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
const codeGen = () => 'CL' + hex(4).slice(0, 5).toUpperCase()
const shop = () => BRAND_EN
const db = () => {
  if (!isSupabaseConfigured) throw new Error('Connect Supabase to use loyalty.')
  return supabase
}

/* ---------------------------------------------------------------- settings */
export async function getConfig(): Promise<LoyaltyConfig> {
  const { data } = await db().from('loyalty_settings').select('config').eq('id', 'default').maybeSingle()
  return sanitizeConfig((data as Row | null)?.config ?? DEFAULT_CONFIG)
}

async function audit(a: { actor: string; action: string; customerId?: string | null; reason?: string; before?: unknown; after?: unknown }) {
  const { error } = await db().from('loyalty_audit').insert({
    actor: a.actor, action: a.action, customer_id: a.customerId ?? null, reason: a.reason ?? '', before: a.before ?? null, after: a.after ?? null,
  })
  if (error) console.error('audit failed:', error.message)
}

async function saveConfig(raw: unknown, reason: string, actor: string): Promise<LoyaltyConfig> {
  const before = await getConfig()
  const next = sanitizeConfig(raw)
  const { error } = await db().from('loyalty_settings').upsert({ id: 'default', config: next, updated_at: new Date().toISOString() })
  if (error) fail(error)
  await audit({ actor, action: 'settings', reason, before, after: next })
  return next
}

/* ---------------------------------------------------------------- mappers */
const mapCustomer = (r: Row): LoyaltyCustomer => ({
  id: str(r.id), code: str(r.code), phone: str(r.phone), name: str(r.name), email: str(r.email),
  birthday: str(r.birthday), anniversary: str(r.anniversary), status: r.status === 'inactive' ? 'inactive' : 'active', consent: !!r.consent,
  whatsapp: str(r.whatsapp), referralCode: '', referredBy: null, walletToken: '', tier: 'member', tierSince: 0,
  available: num(r.available), lifetime: num(r.lifetime), redeemed: num(r.redeemed), expired: num(r.expired), debt: 0, stamps: 0,
  note: str(r.note), createdAt: ms(r.created_at), updatedAt: ms(r.updated_at),
})

const mapLedger = (r: Row): LedgerEntry => ({
  id: String(r.id), customerId: str(r.customer_id), type: r.type as LedgerEntry['type'], points: num(r.points),
  balanceBefore: num(r.balance_before), balanceAfter: num(r.balance_after), billId: r.order_id ? str(r.order_id) : null, invoiceNo: r.order_id ? str(r.order_id) : null,
  ref: '', key: null, description: str(r.description), expiresAt: null, actor: str(r.actor), reversalOf: null, createdAt: ms(r.created_at),
})

const mapMessage = (r: Row): LoyaltyMessage => ({
  id: str(r.id), customerId: str(r.customer_id), type: str(r.type), phone: str(r.phone), text: str(r.text), status: r.status as LoyaltyMessage['status'], error: str(r.error),
  billId: r.order_id ? str(r.order_id) : null, createdAt: ms(r.created_at), openedAt: r.opened_at ? ms(r.opened_at) : null, opens: num(r.opens),
})

const docOf = <T extends { id: string }>(r: Row): T => ({ ...(r.data as T), id: str(r.id) })
const voucherOf = (r: Row): Voucher => ({ ...(r.data as Voucher), id: str(r.id), customerId: str(r.customer_id), status: r.status as Voucher['status'] })

/* ---------------------------------------------------------------- messages */
async function prepareMessage(cfg: LoyaltyConfig, type: MessageKey, c: LoyaltyCustomer, vars: Record<string, string | number | null | undefined>, orderId?: string | null) {
  if (!cfg.enabled || !cfg.messages.enabled || !cfg.messages.events[type] || !c.consent) return
  const text = fillMessage(cfg.messages.templates[type], {
    name: c.name || 'there', shop: shop(), date: new Date().toLocaleDateString('en-IN'), balance: c.available, bill: orderId ?? '', wallet: '', ...vars,
  })
  const { error } = await db().from('loyalty_messages').insert({ customer_id: c.id, type, phone: last10(c.whatsapp || c.phone), text, order_id: orderId ?? null })
  if (error) console.error('message failed:', error.message)
}

/* ---------------------------------------------------------------- state for the admin page */
export type LoyaltyData = LoyaltyState & {
  stats: Record<string, PurchaseStats>
  segments: Record<string, Segment | null>
  purchases: Record<string, { id: string; total: number; createdAt: number }[]>
  products: ProductRef[]
  categories: string[]
  shopName: string
}

type Bill = { id: string; invoice: string; phone: string; total: number; createdAt: number; status: string }
async function allOrders(limit = 8000): Promise<Bill[]> {
  const { data } = await db().from('orders').select('id, invoice_no, phone, total, created_at, status').order('created_at', { ascending: false }).limit(limit)
  return ((data ?? []) as Row[]).map((o) => ({
    id: str(o.id), invoice: str(o.invoice_no), phone: last10(o.phone), total: num(o.total), createdAt: ms(o.created_at),
    status: ['completed', 'paid'].includes(str(o.status).toLowerCase()) ? 'completed' : 'pending',
  }))
}

/** A product, or (parentId set) one variant of a product: free gifts can be either. */
export type ProductRef = { id: string; name: string; category: string; parentId?: string }

export async function allProducts(): Promise<ProductRef[]> {
  const [p, v] = await Promise.all([
    db().from('products').select('id, name, category').order('name'),
    db().from('product_variants').select('id, product_id, variant_name, is_active').eq('is_active', true),
  ])
  const products = ((p.data ?? []) as Row[]).map((r) => ({ id: str(r.id), name: str(r.name), category: str(r.category) || 'General' }))
  const byId = new Map(products.map((x) => [x.id, x]))
  const variants = ((v.data ?? []) as Row[])
    .filter((r) => byId.has(str(r.product_id)))
    .map((r) => {
      const parent = byId.get(str(r.product_id))!
      return { id: str(r.id), name: `${parent.name} - ${str(r.variant_name)}`, category: parent.category, parentId: parent.id }
    })
  return [...products, ...variants]
}

export async function loadState(): Promise<LoyaltyData> {
  const c = db()
  const [config, cust, rew, off, vou, msg, led, aud, products, orders] = await Promise.all([
    getConfig(),
    c.from('loyalty_customers').select('*').order('created_at', { ascending: false }),
    c.from('loyalty_rewards').select('*').order('created_at', { ascending: true }),
    c.from('loyalty_offers').select('*').order('created_at', { ascending: true }),
    c.from('loyalty_vouchers').select('*').order('created_at', { ascending: false }).limit(5000),
    c.from('loyalty_messages').select('*').order('created_at', { ascending: false }).limit(300),
    c.from('loyalty_ledger').select('customer_id, type, points, created_at').order('created_at', { ascending: false }).limit(10000),
    c.from('loyalty_audit').select('*').order('created_at', { ascending: false }).limit(100),
    allProducts(),
    allOrders(8000),
  ])
  for (const r of [cust, rew, off, vou, msg, led, aud]) if (r.error) fail(r.error)

  const customers = ((cust.data ?? []) as Row[]).map(mapCustomer)
  const rewards = ((rew.data ?? []) as Row[]).map((r) => docOf<Reward>(r))
  const offers = ((off.data ?? []) as Row[]).map((r) => docOf<GiftOffer>(r))
  const vouchers = ((vou.data ?? []) as Row[]).map(voucherOf)

  // purchases, stats and segments per member (from the bills with their mobile)
  const byPhone = new Map<string, Bill[]>()
  for (const o of orders) if (o.phone) byPhone.set(o.phone, [...(byPhone.get(o.phone) ?? []), o])
  const stats: LoyaltyData['stats'] = {}
  const segments: LoyaltyData['segments'] = {}
  const purchases: LoyaltyData['purchases'] = {}
  const spend: LoyaltyState['spend'] = {}
  const now = Date.now()
  for (const cu of customers) {
    const list = byPhone.get(cu.phone) ?? []
    stats[cu.id] = statsFrom(list, config.crm.frequentDays, now)
    segments[cu.id] = segmentOf(stats[cu.id], config, cu.tier, now)
    purchases[cu.id] = list.filter((o) => o.status === 'completed').map((o) => ({ id: o.invoice || o.id, total: o.total, createdAt: o.createdAt }))
    spend[cu.id] = stats[cu.id].spent
  }

  let earned = 0
  let redeemed = 0
  const monthMap = new Map<string, { earned: number; redeemed: number }>()
  for (const l of (led.data ?? []) as Row[]) {
    const p = num(l.points)
    const m = new Date(str(l.created_at)).toISOString().slice(0, 7)
    const row = monthMap.get(m) ?? { earned: 0, redeemed: 0 }
    if (l.type === 'purchase' || l.type === 'bonus' || (l.type === 'adjustment' && p > 0)) { earned += p; row.earned += p }
    if (l.type === 'redemption' || l.type === 'reward' || (l.type === 'adjustment' && p < 0)) { redeemed += -p; row.redeemed += -p }
    monthMap.set(m, row)
  }
  const months = [...monthMap.entries()].sort().slice(-6).map(([month, v]) => ({ month, ...v }))
  const giftsGiven = vouchers.filter((v) => v.status === 'used').reduce((a, v) => a + (v.giftQty || 1), 0)
  const cats = new Set<string>()
  for (const p of products) if (p.category) cats.add(p.category)

  return {
    config, customers, rewards, offers, vouchers,
    audit: ((aud.data ?? []) as Row[]).map((a): Audit => ({ id: String(a.id), actor: str(a.actor), action: str(a.action), customerId: a.customer_id ? str(a.customer_id) : null, ref: '', before: a.before, after: a.after, reason: str(a.reason), createdAt: ms(a.created_at) })),
    messages: ((msg.data ?? []) as Row[]).map(mapMessage),
    spend, rewardSpend: {},
    totals: { earned, redeemed, outstanding: customers.reduce((a, cu) => a + cu.available, 0), giftsGiven },
    mismatched: [], months, expiring: {},
    stats, segments, purchases, products, categories: [...cats].sort(), shopName: shop(),
  }
}

export async function listLedger(from?: number, to?: number, customerId?: string, size = 5000): Promise<LedgerEntry[]> {
  let q = db().from('loyalty_ledger').select('*').order('created_at', { ascending: false }).limit(size)
  if (from) q = q.gte('created_at', new Date(from).toISOString())
  if (to) q = q.lte('created_at', new Date(to).toISOString())
  if (customerId) q = q.eq('customer_id', customerId)
  const { data, error } = await q
  if (error) fail(error)
  return ((data ?? []) as Row[]).map(mapLedger)
}

/* ---------------------------------------------------------------- customers */
export type CustomerInput = { phone: string; name?: string; email?: string; birthday?: string; anniversary?: string; consent?: boolean; whatsapp?: string; note?: string }

async function registerCustomer(input: CustomerInput, actor: string): Promise<LoyaltyCustomer> {
  const phone = last10(input.phone)
  if (!/^[6-9]\d{9}$/.test(phone)) throw new Error('Enter a valid 10-digit mobile number.')
  const cfg = await getConfig()
  const { data: ex } = await db().from('loyalty_customers').select('id').eq('phone', phone).maybeSingle()
  if (ex) throw new Error('That mobile number is already a loyalty customer.')
  const { data, error } = await db().from('loyalty_customers').insert({
    code: codeGen(), phone, name: (input.name ?? '').trim().slice(0, 60), email: (input.email ?? '').trim().slice(0, 80),
    birthday: input.birthday ?? '', anniversary: input.anniversary ?? '', consent: input.consent ?? cfg.display.defaultConsent,
    whatsapp: last10(input.whatsapp ?? ''), note: (input.note ?? '').slice(0, 300),
  }).select('*').single()
  if (error) fail(error)
  const cu = mapCustomer(data as Row)
  await audit({ actor, action: 'register', customerId: cu.id, after: cu })
  await prepareMessage(cfg, 'enrol', cu, {})
  return cu
}

async function updateCustomer(id: string, p: Partial<CustomerInput>, actor: string): Promise<LoyaltyCustomer> {
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (p.name !== undefined) patch.name = p.name.trim().slice(0, 60)
  if (p.email !== undefined) patch.email = p.email.trim().slice(0, 80)
  if (p.birthday !== undefined) patch.birthday = p.birthday
  if (p.anniversary !== undefined) patch.anniversary = p.anniversary
  if (p.consent !== undefined) patch.consent = p.consent
  if (p.whatsapp !== undefined) patch.whatsapp = last10(p.whatsapp)
  if (p.note !== undefined) patch.note = p.note.slice(0, 300)
  if (p.phone !== undefined) {
    const ph = last10(p.phone)
    if (!/^[6-9]\d{9}$/.test(ph)) throw new Error('Enter a valid 10-digit mobile number.')
    patch.phone = ph
  }
  const { data, error } = await db().from('loyalty_customers').update(patch).eq('id', id).select('*').single()
  if (error) throw new Error(error.code === '23505' ? 'That mobile number belongs to another customer.' : missing(error.message) ? NEEDS_MIGRATION : error.message)
  await audit({ actor, action: 'update', customerId: id, after: patch })
  return mapCustomer(data as Row)
}

async function setCustomerStatus(id: string, status: 'active' | 'inactive', actor: string) {
  const { error } = await db().from('loyalty_customers').update({ status, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) fail(error)
  await audit({ actor, action: status === 'active' ? 'reactivate' : 'deactivate', customerId: id })
}

async function deleteCustomer(id: string, actor: string) {
  const { error } = await db().from('loyalty_customers').delete().eq('id', id)
  if (error) fail(error)
  await audit({ actor, action: 'delete', customerId: id })
}

async function adjustPoints(id: string, points: number, reason: string, actor: string): Promise<number> {
  const p = Math.round(points)
  if (!p) throw new Error('Enter the number of points to add or remove.')
  if (!reason.trim()) throw new Error('Give a reason — it is kept in the history.')
  const { data, error } = await db().rpc('loyalty_apply', { p_customer: id, p_type: 'adjustment', p_points: p, p_order: null, p_desc: reason.trim(), p_actor: actor })
  if (error) fail(error)
  const cfg = await getConfig()
  const { data: row } = await db().from('loyalty_customers').select('*').eq('id', id).single()
  if (row) {
    const cu = mapCustomer(row as Row)
    await prepareMessage(cfg, 'adjust', cu, { points: (p > 0 ? '+' : '') + p, reason: reason.trim() })
    await refreshUnlocks(cu, cfg)
  }
  return Number(data)
}

/* ---------------------------------------------------------------- rewards, offers */
async function saveReward(r: Partial<Reward> & { name: string }): Promise<Reward> {
  const doc = {
    name: r.name.trim().slice(0, 80), description: r.description ?? '', imageUrl: '', category: '', kind: 'free_item', value: 0,
    productId: r.productId ?? null, pointsCost: Math.max(0, Math.round(r.pointsCost ?? 0)), trigger: r.trigger ?? 'points',
    milestoneAmount: Math.max(0, r.milestoneAmount ?? 0), giftQty: Math.max(1, Math.round(r.giftQty ?? 1)), tiers: [],
    startsOn: null, endsOn: null, active: r.active ?? true, maxRedemptions: null, perCustomerLimit: null, terms: '',
    redeemed: r.redeemed ?? 0, createdAt: r.createdAt ?? Date.now(), updatedAt: Date.now(),
  }
  if (!doc.name) throw new Error('Give the gift a name.')
  if (!doc.productId) throw new Error('Pick the product that is given free.')
  if (doc.trigger === 'points' && doc.pointsCost < 1) throw new Error('Points needed must be at least 1.')
  if (doc.trigger === 'milestone' && doc.milestoneAmount < 1) throw new Error('Spending amount must be at least ₹1.')
  const row: Record<string, unknown> = r.id ? { id: r.id, data: doc } : { data: doc }
  const { data, error } = await db().from('loyalty_rewards').upsert(row).select('*').single()
  if (error) fail(error)
  return docOf<Reward>(data as Row)
}
async function deleteReward(id: string) {
  const { error } = await db().from('loyalty_rewards').delete().eq('id', id)
  if (error) fail(error)
}

async function saveOffer(o: Partial<GiftOffer> & { name: string }): Promise<GiftOffer> {
  const doc = {
    name: o.name.trim().slice(0, 80), type: o.type === 'buy' ? 'buy' : 'spend', minBill: Math.max(0, o.minBill ?? 0),
    productId: o.productId ?? null, buyQty: Math.max(1, Math.round(o.buyQty ?? 1)), giftProductId: o.giftProductId ?? '',
    giftQty: Math.max(1, Math.round(o.giftQty ?? 1)), repeatable: o.repeatable ?? true, audience: o.audience === 'members' ? 'members' : 'all',
    maxTotal: o.maxTotal ?? null, startsOn: o.startsOn ?? null, endsOn: o.endsOn ?? null, active: o.active ?? true,
    given: o.given ?? 0, createdAt: o.createdAt ?? Date.now(), updatedAt: Date.now(),
  }
  if (!doc.name) throw new Error('Give the offer a name.')
  if (!doc.giftProductId) throw new Error('Pick the product that is given free.')
  if (doc.type === 'spend' && doc.minBill < 1) throw new Error('Set the bill amount that earns the gift.')
  if (doc.type === 'buy' && !doc.productId) throw new Error('Pick the product the customer has to buy.')
  const row: Record<string, unknown> = o.id ? { id: o.id, data: doc } : { data: doc }
  const { data, error } = await db().from('loyalty_offers').upsert(row).select('*').single()
  if (error) fail(error)
  return docOf<GiftOffer>(data as Row)
}
async function deleteOffer(id: string) {
  const { error } = await db().from('loyalty_offers').delete().eq('id', id)
  if (error) fail(error)
}

/* ---------------------------------------------------------------- vouchers (rewards earned) */
async function newVoucher(c: LoyaltyCustomer, r: Reward, source: VoucherSource, cfg: LoyaltyConfig, key: string) {
  const now = Date.now()
  const days = cfg.gifts.validityDays
  const doc = {
    ref: 'V' + hex(3).toUpperCase(), rewardId: r.id, name: r.name, kind: 'free_item', value: 0,
    productId: r.productId, source, pointsCost: source === 'points' ? r.pointsCost : 0, giftQty: r.giftQty, billId: null, invoiceNo: null,
    key, issuedAt: now, usedAt: null, expiresAt: source === 'milestone' && days > 0 ? now + days * 86_400_000 : null, note: '',
  }
  const { error } = await db().from('loyalty_vouchers').insert({ customer_id: c.id, reward_id: r.id, status: 'issued', data: doc })
  if (error) { console.error('voucher failed:', error.message); return false }
  return true
}

/** Unlock gifts the customer has now earned: enough points, or a new spending milestone. Safe to call any time. */
export async function refreshUnlocks(c: LoyaltyCustomer, cfg: LoyaltyConfig) {
  if (!cfg.enabled || c.status !== 'active') return
  const [{ data: rew }, { data: vou }] = await Promise.all([
    db().from('loyalty_rewards').select('*'),
    db().from('loyalty_vouchers').select('id, reward_id, status, data').eq('customer_id', c.id),
  ])
  const rewards = ((rew ?? []) as Row[]).map((r) => docOf<Reward>(r)).filter((r) => r.active)
  const own = (vou ?? []) as Row[]
  let orders: { total: number; createdAt: number }[] | null = null
  for (const r of rewards) {
    if (r.trigger === 'points' && cfg.gifts.points) {
      const open = own.some((v) => v.reward_id === r.id && v.status === 'issued')
      if (!open && r.pointsCost > 0 && c.available >= r.pointsCost) {
        if (await newVoucher(c, r, 'points', cfg, `pts:${r.id}:${Date.now()}`)) await prepareMessage(cfg, 'unlock', c, { reward: r.name })
      }
    }
    if (r.trigger === 'milestone' && cfg.gifts.milestone && r.milestoneAmount > 0) {
      if (orders === null) {
        const mine = (await allOrders(8000)).filter((o) => o.status === 'completed' && o.phone === c.phone)
        orders = mine.map((o) => ({ total: o.total, createdAt: o.createdAt }))
      }
      const counted = cfg.gifts.countOldBills ? orders : orders.filter((o) => o.createdAt >= r.createdAt)
      const total = counted.reduce((a, o) => a + o.total, 0)
      const reached = Math.floor(total / r.milestoneAmount + 1e-9)
      const have = own.filter((v) => v.reward_id === r.id && (v.data as Row | null)?.source === 'milestone').length
      for (let k = have; k < reached; k++) {
        if (await newVoucher(c, r, 'milestone', cfg, `ms:${r.id}:${k + 1}`)) await prepareMessage(cfg, 'milestone', c, { reward: r.name, amount: `₹${r.milestoneAmount * (k + 1)}` })
      }
    }
  }
}

async function cancelVoucher(id: string, actor: string) {
  const { error } = await db().from('loyalty_vouchers').update({ status: 'cancelled' }).eq('id', id).eq('status', 'issued')
  if (error) fail(error)
  await audit({ actor, action: 'voucher.cancel', reason: id })
}

/* ---------------------------------------------------------------- messages */
async function openMessage(id: string) {
  const { data } = await db().from('loyalty_messages').select('opens').eq('id', id).maybeSingle()
  const { error } = await db().from('loyalty_messages').update({ status: 'opened', opened_at: new Date().toISOString(), opens: num((data as Row | null)?.opens) + 1 }).eq('id', id)
  if (error) fail(error)
}
async function retryMessage(id: string) {
  const { error } = await db().from('loyalty_messages').update({ status: 'pending', error: '' }).eq('id', id)
  if (error) fail(error)
}

/* ---------------------------------------------------------------- billing */
export async function lookupMember(phoneRaw: string): Promise<LoyaltyLookup & { products: ProductRef[] }> {
  const config = await getConfig()
  const phone = last10(phoneRaw)
  const products = await allProducts()
  const empty = { enabled: config.enabled, config, customer: null, knownName: '', vouchers: [], rewards: [], offers: [], spendRewards: [], firstPurchase: false, products }
  if (!config.enabled || phone.length !== 10) return empty
  const { data } = await db().from('loyalty_customers').select('*').eq('phone', phone).maybeSingle()
  if (!data) return empty
  const customer = mapCustomer(data as Row)
  // Gifts the member has earned but that haven't been issued yet (e.g. the gift was created after they reached the points).
  await refreshUnlocks(customer, config).catch((e) => console.error('unlock refresh failed:', e))
  const [{ data: vou }, { data: rew }, { data: off }] = await Promise.all([
    db().from('loyalty_vouchers').select('*').eq('customer_id', customer.id).eq('status', 'issued'),
    db().from('loyalty_rewards').select('*'),
    db().from('loyalty_offers').select('*'),
  ])
  const now = Date.now()
  const vouchers = ((vou ?? []) as Row[]).map(voucherOf).filter((v) => !v.expiresAt || v.expiresAt >= now)
  const rewards = ((rew ?? []) as Row[]).map((r) => docOf<Reward>(r))
  const offers = ((off ?? []) as Row[]).map((r) => docOf<GiftOffer>(r)).filter((o) => o.active && config.gifts.offers)
  return {
    ...empty, customer: customer.status === 'active' ? customer : null, vouchers, rewards: [], offers,
    spendRewards: rewards.filter((r) => r.active && r.trigger === 'milestone').map((r) => ({ id: r.id, name: r.name, giftQty: r.giftQty, productId: r.productId, amount: r.milestoneAmount, progress: 0 })),
  }
}

export type SettleInput = {
  orderId: string
  phone: string
  /** points the cashier applied as a discount */
  pointsUsed: number
  /** vouchers handed over as free ₹0 lines on this bill */
  voucherIds: string[]
}

/** After a bill is saved: take the points used, give the points earned, mark gifts claimed, prepare messages. */
export async function settleOrder(s: SettleInput, actor: string): Promise<{ earned: number; used: number; balance: number } | null> {
  const cfg = await getConfig()
  if (!cfg.enabled) return null
  const phone = last10(s.phone)
  const { data: row } = await db().from('loyalty_customers').select('*').eq('phone', phone).maybeSingle()
  if (!row || (row as Row).status !== 'active') return null
  const c = mapCustomer(row as Row)
  const prev = c.available

  const { data: ord } = await db().from('orders').select('id, invoice_no, subtotal, discount_amount, manual_discount_amount, items').eq('id', s.orderId).maybeSingle()
  if (!ord) return null
  const o = ord as Row
  const bill = str(o.invoice_no) || s.orderId
  const prod = await allProducts()
  const rawItems = Array.isArray(o.items) ? (o.items as Row[]) : []
  const items = rawItems.map((i) => {
    const qty = num(i.quantity ?? i.qty) || 1
    const line = i.line_total !== undefined && i.line_total !== null ? num(i.line_total) : num(i.base_price ?? i.unit_price ?? i.price) * qty
    const pid = i.product_id ? str(i.product_id) : null
    return { productId: pid, name: str(i.name ?? i.product_name), price: line / qty, qty, free: !!i.free || line === 0 }
  })
  const catOf = (id: string | null) => prod.find((p) => p.id === id)?.category ?? ''
  const subtotal = num(o.subtotal)
  // every discount on the bill; the loyalty discount itself is already inside the bill's manual discount
  const discount = num(o.discount_amount) + num(o.manual_discount_amount)

  // free gifts handed over
  for (const vid of s.voucherIds ?? []) {
    const { data: v } = await db().from('loyalty_vouchers').select('*').eq('id', vid).eq('customer_id', c.id).eq('status', 'issued').maybeSingle()
    if (!v) continue
    const d = (v as Row).data as Voucher
    if (d.pointsCost > 0) {
      const { error } = await db().rpc('loyalty_apply', { p_customer: c.id, p_type: 'reward', p_points: -d.pointsCost, p_order: s.orderId, p_desc: `Free gift: ${d.name}`, p_actor: actor })
      if (error) { console.error('gift points failed:', error.message); continue }
    }
    await db().from('loyalty_vouchers').update({ status: 'used', data: { ...d, billId: s.orderId, invoiceNo: bill, usedAt: Date.now() } }).eq('id', vid)
    await prepareMessage(cfg, 'claimed', c, { reward: d.name, quantity: d.giftQty }, bill)
  }

  // points used (the discount already sits in the bill; here we just take the points)
  const { data: curRow } = await db().from('loyalty_customers').select('available').eq('id', c.id).single()
  const availableNow = num((curRow as Row | null)?.available)
  let used = 0
  if (s.pointsUsed > 0) {
    const pts = Math.min(Math.floor(s.pointsUsed), availableNow)
    if (pts > 0) {
      const { error } = await db().rpc('loyalty_apply', { p_customer: c.id, p_type: 'redemption', p_points: -pts, p_order: s.orderId, p_desc: `Used on bill ${bill}`, p_actor: actor })
      if (error) console.error('redeem failed:', error.message)
      else used = pts
    }
  }

  // points earned: on what was actually paid for eligible items, after every discount
  const e = earnFor({ cfg, items, catOf, subtotal, discount, tier: c.tier, firstPurchase: false, campaigns: [] })
  let earned = 0
  if (e.total > 0) {
    const { error } = await db().rpc('loyalty_apply', { p_customer: c.id, p_type: 'purchase', p_points: e.total, p_order: s.orderId, p_desc: e.parts[0]?.label ?? 'Purchase', p_actor: actor })
    if (error) console.error('earn failed:', error.message)
    else earned = e.total
  }

  const { data: fresh } = await db().from('loyalty_customers').select('*').eq('id', c.id).single()
  const after = mapCustomer(fresh as Row)
  const upd = await db().from('orders').update({
    loyalty_customer_id: c.id, loyalty_prev: prev, loyalty_earned: earned, loyalty_used: used, loyalty_balance: after.available,
    loyalty_discount: used > 0 ? pointsValue(used, cfg) : 0,
  }).eq('id', s.orderId)
  if (upd.error) console.warn('Could not save the loyalty summary on the bill:', upd.error.message)
  if (earned > 0) await prepareMessage(cfg, 'earned', after, { points: earned }, bill)
  if (used > 0) await prepareMessage(cfg, 'redeemed', after, { points: used, discount: pointsValue(used, cfg) }, bill)
  await refreshUnlocks(after, cfg)
  return { earned, used, balance: after.available }
}

/** Loyalty summary for a bill (printed on the invoice). */
export async function orderLoyalty(orderId: string) {
  const { data } = await db().from('orders').select('loyalty_customer_id, loyalty_prev, loyalty_earned, loyalty_used, loyalty_balance, loyalty_discount').eq('id', orderId).maybeSingle()
  const d = data as Row | null
  if (!d || !d.loyalty_customer_id) return null
  return { prev: num(d.loyalty_prev), earned: num(d.loyalty_earned), used: num(d.loyalty_used), balance: num(d.loyalty_balance), discount: num(d.loyalty_discount) }
}

/* ---------------------------------------------------------------- phone suggestions (billing) */
export type CustomerSuggestion = { phone: string; name: string; source: 'loyalty' | 'bill'; points: number | null }

/** Every active loyalty member (phone, name, points), so billing can match typed digits instantly. */
export async function listMemberPhones(): Promise<CustomerSuggestion[]> {
  const { data } = await db().from('loyalty_customers').select('phone, name, available, status').eq('status', 'active').limit(5000)
  return ((data ?? []) as Row[]).filter((m) => m.phone).map((m) => ({ phone: str(m.phone), name: str(m.name), source: 'loyalty' as const, points: num(m.available) }))
}

/* ---------------------------------------------------------------- bill offers (for any customer) */
/** The shop's live offers on the bill. Billing works out which of them a bill qualifies for. */
export async function listLiveOffers(): Promise<GiftOffer[]> {
  const cfg = await getConfig()
  if (!cfg.enabled || !cfg.gifts.offers) return []
  const { data } = await db().from('loyalty_offers').select('*')
  return ((data ?? []) as Row[]).map((r) => docOf<GiftOffer>(r)).filter((o) => offerLive(o))
}

/** Counts gifts handed over through offers, so offers with a total limit run out. */
export async function recordOffersGiven(given: { offerId: string; qty: number }[]) {
  for (const g of given) {
    const { data } = await db().from('loyalty_offers').select('data').eq('id', g.offerId).maybeSingle()
    if (!data) continue
    const doc = (data as Row).data as GiftOffer
    await db().from('loyalty_offers').update({ data: { ...doc, given: (doc.given ?? 0) + Math.max(0, Math.round(g.qty)) } }).eq('id', g.offerId)
  }
}

/* ---------------------------------------------------------------- actions used by the screens (roles are checked by the dashboard) */
const actor = (role: string | null | undefined) => role || 'staff'
export const loyaltyStateAction = (admin: boolean) => loadState().then((s) => (admin ? s : { ...s, audit: [] }))
export const loyaltyLedgerAction = (from?: number, to?: number) => listLedger(from, to)
export const loyaltyConfigAction = (raw: unknown, reason: string) => run(async () => { requireAdmin(); return saveConfig(raw, reason, actor('admin')) })
export const loyaltyRegisterAction = (input: CustomerInput, role?: string) => run(() => registerCustomer(input, actor(role)))
export const loyaltyUpdateAction = (id: string, patch: Partial<CustomerInput>, role?: string) => run(() => updateCustomer(id, patch, actor(role)))
export const loyaltyStatusAction = async (id: string, status: 'active' | 'inactive') => { requireAdmin(); return setCustomerStatus(id, status, actor('admin')) }
export const loyaltyDeleteAction = async (id: string) => { requireAdmin(); return deleteCustomer(id, actor('admin')) }
export const loyaltyAdjustAction = (id: string, points: number, reason: string) => run(async () => { requireAdmin(); return adjustPoints(id, points, reason, actor('admin')) })
export const loyaltyRewardSaveAction = (r: Partial<Reward> & { name: string }) => run(async () => { requireAdmin(); return saveReward(r) })
export const loyaltyRewardDeleteAction = async (id: string) => { requireAdmin(); return deleteReward(id) }
export const loyaltyOfferSaveAction = (o: Partial<GiftOffer> & { name: string }) => run(async () => { requireAdmin(); return saveOffer(o) })
export const loyaltyOfferDeleteAction = async (id: string) => { requireAdmin(); return deleteOffer(id) }
export const loyaltyVoucherCancelAction = async (id: string) => { requireAdmin(); return cancelVoucher(id, actor('admin')) }
export const loyaltyMsgOpenAction = (id: string) => openMessage(id)
export const loyaltyMsgRetryAction = async (id: string) => { requireAdmin(); return retryMessage(id) }
export const loyaltyLookupAction = (phone: string) => lookupMember(phone)
export const loyaltySettleAction = (input: SettleInput, role?: string) => settleOrder(input, actor(role))
export const listBillOffersAction = () => listLiveOffers()
export const recordOffersGivenAction = (given: { offerId: string; qty: number }[]) => recordOffersGiven(given)
export const memberPhonesAction = () => listMemberPhones()
