import type { MemberReceipt } from '../lib/memberReceipt'
import { useEffect, useMemo, useRef, useState, useCallback, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
import { Link, useNavigate } from 'react-router-dom'
import { Search, Trash2, Plus, Receipt, Printer, RefreshCw, ShoppingBag, MessageCircle, // eslint-disable-next-line @typescript-eslint/no-unused-vars
  Wifi, WifiOff, Layers, X, ChevronDown, Power, Edit2, AlertCircle, Check, Lock, Clock, List, PackagePlus } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { fillUpiMessage, includedGst, useShopPrefsStore } from '../store/shopPrefs'
import { useProductStore, useVariantStore, useAdminAuthStore, type Product } from '../store/store'
import { useNavigationStore } from '../store/navigationStore'
import { barcodeService } from '../services/barcodeService'
import { Invoice } from '../components/Invoice'
import CatalogModal from '../components/CatalogModal'
import { AddToCatalogModal } from '../components/inventory/AddToCatalogModal'
import { createOrderWithStock } from '../services/orderService'
import { createAdvanceOrder, type AdvanceOrder, type AdvancePaymentMethod } from '../services/advanceOrderService'
import { loadAdvanceInvoice } from '../lib/advanceDocs'
import { WhatsAppIcon } from '../components/common/WhatsAppIcon'
import { printInvoice } from '../lib/invoicePrint'
import {
  buildStructuredOrderItem,
  type StructuredOrderItem,
  calculateLineTotal,
  formatCurrency,
  formatQuantityDisplay,
  formatInvoiceNo,
} from '../lib/retail'
import { buildProfessionalWhatsAppMessage, buildAdvanceDepositWhatsAppMessage, publicInvoiceUrl } from '../lib/whatsappMessage'
import { normalizePhone, toWhatsAppUrl, formatPhone, getSubscriberDigits } from '../lib/phone'
import { lookupCustomerByPhone, searchCustomers, type CustomerSuggestion } from '../services/customerLookupService'
import { birthdayService } from '../services/birthdayService'
import { formatBirthday } from '../lib/birthdays'
import { useDebouncedValue } from '../lib/debounce'
import {
  ADVANCE_PAYMENT_METHODS, PAYMENT_MODES, SPLIT_PARTS, paymentDisplayLabel, paymentModeLabel, splitDifference,
  type PaymentMode, type SplitAmounts,
} from '../lib/paymentModes'
import { forceUnlockScroll } from '../lib/scrollLock'
import { useLangStore } from '../store/langStore'
import { fetchVariantsByProduct, type ProductVariant } from '../services/variantService'
import { BarcodeScannerInput, type ScannedItemPayload } from '../components/pos/BarcodeScannerInput'
import { AddUnregisteredItemModal } from '../components/pos/AddUnregisteredItemModal'
import { getOrCreateUnregisteredProduct } from '../services/productService'
import MembershipBillingBox, { type PendingEnroll } from '../components/membership/MembershipBillingBox'
import { applyResult } from '../components/membership/MembershipPanel'
import { useMembership } from '../hooks/useMembership'
import { loyaltyOn, membershipOn, usePrograms } from '../lib/programs'
import { enrollFromBillingAction, attachMemberToOrderAction, markMessageAction } from '../services/membershipActions'
import { eligibleAmount as memberEligibleAmount, liveOffer, memberDiscount, type MemberMessage } from '../lib/membershipTypes'
import { waLink } from '../lib/membershipMessages'
import { unwrap } from '../lib/actionResult'
import { BRAND_EN } from '../lib/brand'
import { couponShareService } from '../services/couponShareService'
import { UpiPaymentPanel } from '../components/pos/UpiPaymentPanel'
import { UpiCollect } from '../components/common/UpiCollect'
import { upiChannelLabel } from '../lib/upiQr'
import { makePayToken, payUrl } from '../lib/payLink'
import { useUpiConfig, useUpiStore } from '../store/upiSettings'
import { manualWithoutLoyalty, type LoyaltyReceipt } from '../lib/loyaltyReceipt'
import { redeemCap, pointsValue } from '../lib/loyalty/engine'
import { offerEntitlements } from '../lib/loyalty/gifts'
import type { GiftOffer, LoyaltyLookup } from '../lib/loyalty/types'
import { allProducts, type ProductRef, listBillOffersAction, loyaltyLookupAction, loyaltyRegisterAction, loyaltySettleAction, recordOffersGivenAction } from '../services/loyaltyActions'

// ── Types ──────────────────────────────────────────────────────────────────
type PosItem = Product & {
  qty: number
  selectedUnit: string
  basePrice: number | string
  lineTotal: number
  source?: 'catalogue' | 'manual'
  note?: string | null
  variantId?: string         // product_variants.id
  variantName?: string       // snapshot
  parentProductId?: string   // products.id (before synthetic override)
  /** a free gift line (loyalty reward or bill offer): always ₹0 */
  free?: boolean
}

type InvoiceSnap = {
  id: string
  invoiceNo: string
  orderType: 'online_request' | 'pos_sale' | 'manual_sale'
  date: string
  items: PosItem[]
  subtotal: number
  shipping: number
  couponCode?: string
  couponDiscount: number
  manualDiscountAmount: number
  manualDiscountType: 'flat' | 'percent'
  manualDiscountValue: number
  gstAmount: number
  gstInclusiveRate?: number
  membershipFee?: number
  loyalty?: LoyaltyReceipt | null
  member?: MemberReceipt | null
  total: number
  customerName: string
  phone: string
  address: string
  amountReceived: number
  balanceReturned: number
  paymentMode: string
  paymentMethod?: string
  gstOn?: boolean
  gstPercent?: number
  gstIncludedAmount?: number
  remarks?: string
}

// ── Helpers ────────────────────────────────────────────────────────────────
// Returns the product ID if it looks like a real DB identifier (UUID or numeric),
// or null for synthetic/manual IDs like "manual-<timestamp>".
const toProductId = (v: string | number): string | null => {
  const s = String(v ?? '').trim()
  if (!s) return null
  // Accept pure-numeric strings (BIGINT products.id)
  if (/^\d+$/.test(s)) return s
  // Accept UUID format (product_variants.id and UUID-keyed products)
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s)) return s
  // Anything else (e.g. "manual-1786182383886") is a client-side synthetic ID — not a real DB row
  return null
}

const makePosItem = (p: Product, qty?: number): PosItem => {
  const basePrice = p.offerPrice || p.price
  const q = Math.max(1, Math.round(qty ?? 1))
  const packLabel = p.predefinedOptions[0]?.label ?? p.unitLabel
  const isUnregistered = p.category === 'Unregistered'
  return {
    ...p,
    qty: q,
    selectedUnit: packLabel,
    basePrice,
    lineTotal: calculateLineTotal(q, p.unitType, p.baseQuantity, basePrice),
    source: isUnregistered ? 'manual' : (p.barcode ? 'catalogue' : 'catalogue'),
    stock: isUnregistered ? 999999 : p.stock,
    stockQuantity: isUnregistered ? 999999 : p.stockQuantity,
  }
}

const recalc = (item: PosItem, nextQty: number): PosItem => {
  const q = Math.max(1, Math.round(nextQty))
  return { ...item, qty: q, lineTotal: calculateLineTotal(q, item.unitType, item.baseQuantity, item.basePrice) }
}


// ── Category colours ───────────────────────────────────────────────────────
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
const CAT_COLOR: Record<string, string> = {
  'Bridal Shawl': '#7C3AED', 'Shawl': '#D97706', 'Dress': '#0D9488',
  'Saree': '#DC2626', 'Tops': '#92400E',
  'Bottoms': '#B45309', 'Accessories': '#1D4ED8',
}

// ══════════════════════════════════════════════════════════════════════════
type PosProps = {
  isEmbedded?: boolean
  externalScannedCode?: string | null
  onCodeProcessed?: () => void
}

export default function Pos(props: PosProps = {}) {
  const embeddedMode = Boolean(props.isEmbedded)
  const { products, fetchProducts } = useProductStore()
  const { getVariants, fetchVariants } = useVariantStore()
  const { lang } = useLangStore()
  const l = (en: string, ta: string) => lang === 'ta' ? ta : en
  const navigate = useNavigate()
  const { logout, role } = useAdminAuthStore()
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [billingAdjOpen, setBillingAdjOpen] = useState(false)

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [search, setSearch] = useState('')
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [activeCategory, setActiveCategory] = useState('All')
  const [items, setItems] = useState<PosItem[]>([])
  const [customer, setCustomer] = useState({ name: '', phone: '', address: '' })
  // Number whose saved details were filled in automatically (drives the "returning customer" hint)
  const [autofilledPhone, setAutofilledPhone] = useState('')
  // Optional birthday of the customer: saved with the bill so the Birthdays tab can send them an offer
  const [birthday, setBirthday] = useState('') // yyyy-mm-dd from the date picker
  const [knownBirthday, setKnownBirthday] = useState('') // birthday already saved without a year, e.g. "11 Nov"
  const [debouncedPhone] = useDebouncedValue(customer.phone, 350)
  const lastLookupRef = useRef('')
  // Suggestions while typing a name (3+ letters) or any 4+ digits of a number
  const [suggestField, setSuggestField] = useState<'name' | 'phone' | null>(null)
  const [suggestions, setSuggestions] = useState<CustomerSuggestion[]>([])
  const suggestTimer = useRef<number | null>(null)
  // remarks are typed on the bill and printed on the invoice (reference number is not asked for)
  const [remarks, setRemarks] = useState('')
  const referenceNumber = ''
  const [billingDate, setBillingDate] = useState('') // '' = use current date/time
  const [paymentType, setPaymentType] = useState<PaymentMode>('cash')
  const [splitInputs, setSplitInputs] = useState({ cash: '', card: '', qr: '' })
  const [saving, setSaving] = useState(false)
  const [shipping, setShipping] = useState<string>('0')
  const [couponInput, setCouponInput] = useState('')
  const [couponLoading, setCouponLoading] = useState(false)
  const [couponError, setCouponError] = useState('')
  const [availableCoupons, setAvailableCoupons] = useState<{code: string}[]>([])
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; percentage: number; minOrderValue: number; discount?: number } | null>(null)
  const [manualDiscountType, setManualDiscountType] = useState<'flat' | 'percent'>('flat')
  const [manualDiscountValue, setManualDiscountValue] = useState('')
  // Membership: plans and members, the member discount sitting in the manual-discount slot, and a plan chosen on this bill
  const membership = useMembership()
  const upiCfg = useUpiConfig()
  const savedUpiPhone = useUpiStore(s => s.upi.phone)
  const [upiVia, setUpiVia] = useState('')
  const [linkSent, setLinkSent] = useState(false)
  const [sendingLink, setSendingLink] = useState(false)
  useEffect(() => { void useUpiStore.getState().load() }, [])
  const [mshipApplied, setMshipApplied] = useState<{ memberNo: string; plan: string; pct: number; offerPct: number; fixed?: number; phone: string } | null>(null)
  const [mshipRemoved, setMshipRemoved] = useState<string | null>(null)
  const [pendingEnroll, setPendingEnroll] = useState<PendingEnroll | null>(null)
  const [savedMembershipMsg, setSavedMembershipMsg] = useState<MemberMessage | null>(null)
  const [savedMembershipNote, setSavedMembershipNote] = useState('')
  // Loyalty: the member for the phone typed here, points used on this bill (chosen automatically), gifts and offers added
  const programs = usePrograms()
  const [loyaltyLookup, setLoyaltyMember] = useState<(LoyaltyLookup & { products: { id: string; name: string; category: string }[] }) | null>(null)
  const [pointsToUse, setPointsToUse] = useState(0)
  const [claimedVouchers, setClaimedVouchers] = useState<string[]>([])
  const [billOffers, setBillOffers] = useState<GiftOffer[]>([])
  const [addedOffers, setAddedOffers] = useState<string[]>([])
  const [enrollingLoyalty, setEnrollingLoyalty] = useState(false)
  const [giftRefs, setGiftRefs] = useState<ProductRef[]>([])
  const [savedLoyaltyNote, setSavedLoyaltyNote] = useState('')
  const [error, setError] = useState('')
  const [invoice, setInvoice] = useState<InvoiceSnap | null>(null)
  const [cashReceived, setCashReceived] = useState<string>('')
  const [mobilePanelView, setMobilePanelView] = useState<'catalogue' | 'bill'>('catalogue')
  const [ordermode, setOrdermode] = useState<'online' | 'offline'>('offline')
  // The dashboard's top bar has a slot for the Offline / Online switch (Mr. Black layout).
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null)
  useEffect(() => { setTopbarSlot(document.getElementById('admin-topbar-slot')) }, [])
  const [variantPickerProduct, setVariantPickerProduct] = useState<Product | null>(null)
  const [availableVariants, setAvailableVariants] = useState<ProductVariant[]>([])
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant | null>(null)
  const [variantPickerQty, setVariantPickerQty] = useState(1)
  const shopPrefs = useShopPrefsStore(st => st.prefs)
  const [billGstEnabled, setBillGstEnabled] = useState(() => useShopPrefsStore.getState().prefs.gstDefault)
  const [taxMode, setTaxMode] = useState(() => useShopPrefsStore.getState().prefs.taxMode)
  const [gstInput, setGstInput] = useState(() => String(useShopPrefsStore.getState().prefs.gstRate || ''))
  const [gstType, setGstType] = useState<'percent' | 'flat'>('percent')
  // new billing defaults (from Settings or another device) apply to the bill being started
  useEffect(() => {
    setBillGstEnabled(shopPrefs.gstDefault)
    setTaxMode(shopPrefs.taxMode)
    setGstInput(String(shopPrefs.gstRate || ''))
    setGstType('percent')
  }, [shopPrefs.gstDefault, shopPrefs.taxMode, shopPrefs.gstRate])
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [addToCatalogOpen, setAddToCatalogOpen] = useState(false)
  const [addUnregisteredOpen, setAddUnregisteredOpen] = useState(false)
  const [depositOpen, setDepositOpen] = useState(false)
  const [depositCreated, setDepositCreated] = useState<AdvanceOrder | null>(null)
  const [depositForm, setDepositForm] = useState({ amount: '', expectedDeliveryDate: '', paymentMethod: 'cash' as AdvancePaymentMethod, address: '', remarks: '', referenceNumber: '' })
  const [dbCategories, setDbCategories] = useState<string[]>([])
  const [priceEditModal, setPriceEditModal] = useState<{
    isOpen: boolean
    item: PosItem | null
    newPrice: string
    isSubmitting: boolean
    error: string
  }>({
    isOpen: false,
    item: null,
    newPrice: '',
    isSubmitting: false,
    error: '',
  })
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void fetchProducts()
    void fetchVariants()
    if (!isSupabaseConfigured) return

    supabase.from('coupons').select('code').eq('is_active', true).order('created_at', { ascending: false }).limit(20)
      .then(({ data, error }) => {
        if (error) console.error('Failed to fetch coupons', error)
        else if (data) setAvailableCoupons(data)
      })

    const productChannel = supabase.channel('pos-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, () => void fetchProducts())
      .subscribe()

    // Load active categories in sort_order
    supabase.from('categories').select('name_en').eq('is_active', true).order('sort_order')
      .then(({ data }) => {
        if (data) setDbCategories(data.map(c => c.name_en as string))
      })

    return () => { void supabase.removeChannel(productChannel) }
  }, [fetchProducts, fetchVariants])

  // ── Derived data ──────────────────────────────────────────────────────
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const categories = useMemo(() => {
    // Use DB active categories in sort_order; fall back to product categories if DB returns nothing
    if (dbCategories.length > 0) return ['All', ...dbCategories]
    const cats = Array.from(new Set(products.filter(p => p.isActive).map(p => p.category))).filter(Boolean)
    return ['All', ...cats]
  }, [dbCategories, products])

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    let src = products.filter(p => p.isActive && p.showInBilling !== false)
    if (activeCategory !== 'All') src = src.filter(p => p.category === activeCategory)
    if (q) src = src.filter(p =>
      p.name.toLowerCase().includes(q) ||
      (p.nameTa || '').toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q)
    )
    return src.slice(0, 120)
  }, [products, search, activeCategory])

  const subtotal = items.reduce((s, i) => s + i.lineTotal, 0)
  const isValidCoupon = appliedCoupon && subtotal >= (appliedCoupon.minOrderValue || 0)
  const couponDiscount = isValidCoupon
    ? ((appliedCoupon.percentage || 0) > 0
        ? Math.round((subtotal * (appliedCoupon.percentage || 0) / 100) * 100) / 100
        : (appliedCoupon.discount || 0))
    : 0
  const manualDiscountNumeric = Math.max(0, Number(manualDiscountValue) || 0)
  const manualDiscountAmount = manualDiscountType === 'percent'
    ? Math.max(0, Math.round((subtotal * manualDiscountNumeric / 100) * 100) / 100)
    : manualDiscountNumeric

  // ── Membership on this bill ───────────────────────────────────────────
  // The member discount lives in the manual-discount slot, so it is never added on top of a coupon or a hand-typed
  // discount; changing either one switches it off by itself.
  const customerPhone10 = (normalizePhone(customer.phone || '') ?? '').slice(-10)
  const slotIsMine = !!mshipApplied && !appliedCoupon &&
    (mshipApplied.fixed !== undefined
      ? manualDiscountType === 'flat' && Number(manualDiscountValue) === mshipApplied.fixed
      : manualDiscountType === 'percent' && Number(manualDiscountValue) === mshipApplied.pct)
  const memberDiscountOn = slotIsMine && mshipApplied!.phone === customerPhone10
  // Membership & loyalty switches (Settings): a programme that is off is not used; when both run, a customer
  // who has both gets only the one chosen to come first.
  const rawMember = customerPhone10.length === 10 ? membership.data.members.find(x => x.phone === customerPhone10) : undefined
  const bothRun = programs.mode === 'both'
  const memberBlocked = !membershipOn(programs) || (bothRun && programs.priority === 'loyalty' && !!loyaltyLookup?.customer)
  const loyaltyBlocked = !loyaltyOn(programs) || (bothRun && programs.priority === 'membership' && !!rawMember)
  const currentMember = memberBlocked ? undefined : rawMember
  const loyaltyMember = loyaltyBlocked ? null : loyaltyLookup
  const memberEligible = currentMember
    ? memberEligibleAmount(currentMember, items.map(i => ({ name: i.name, price: i.qty > 0 ? i.lineTotal / i.qty : 0, qty: i.qty })), n => items.find(i => i.name === n)?.category ?? '')
    : { amount: subtotal, restricted: false }
  const foundDiscount = currentMember ? memberDiscount(currentMember, subtotal) : null
  const wantedDiscount = foundDiscount && !(memberEligible.restricted && memberEligible.amount <= 0) ? foundDiscount : null
  const slotFor = (d: { total: number }) =>
    memberEligible.restricted ? { type: 'flat' as const, value: Math.round(memberEligible.amount * d.total) / 100 } : { type: 'percent' as const, value: d.total }
  const want = wantedDiscount ? { ...slotFor(wantedDiscount), d: wantedDiscount } : null
  // The membership fee chosen for this bill is charged as its own line (never discounted, never taxed).
  const membershipFee = pendingEnroll && pendingEnroll.phone === customerPhone10 ? pendingEnroll.fee : 0

  /* eslint-disable react-hooks/exhaustive-deps */
  useEffect(() => {
    if (mshipApplied) {
      if (!slotIsMine) {
        // the cashier changed the discount by hand: ours is off, and stays off for this customer
        setMshipApplied(null)
        setMshipRemoved(customerPhone10)
        return
      }
      if (mshipApplied.phone !== customerPhone10 || !want) {
        // another customer, or the bill no longer qualifies: take our discount off again
        setManualDiscountValue('')
        setMshipApplied(null)
        return
      }
      if (want.value !== Number(manualDiscountValue) || want.type !== manualDiscountType) {
        // the items changed: keep the discount in step
        setManualDiscountType(want.type)
        setManualDiscountValue(String(want.value))
        setMshipApplied({ ...mshipApplied, pct: want.d.total, offerPct: want.d.offerPct, fixed: want.type === 'flat' ? want.value : undefined })
      }
      return
    }
    if (currentMember && want && subtotal > 0 && !Number(manualDiscountValue) && !appliedCoupon && mshipRemoved !== customerPhone10) {
      setManualDiscountType(want.type)
      setManualDiscountValue(String(want.value))
      setMshipApplied({ memberNo: currentMember.memberNo, plan: currentMember.planName, pct: want.d.total, offerPct: want.d.offerPct, fixed: want.type === 'flat' ? want.value : undefined, phone: currentMember.phone })
    }
  }, [customerPhone10, subtotal, items, manualDiscountValue, manualDiscountType, appliedCoupon, want?.value, want?.type, want?.d.total, currentMember?.id, mshipApplied, mshipRemoved])
  /* eslint-enable react-hooks/exhaustive-deps */

  // ── Loyalty on this bill ──────────────────────────────────────────────
  const refreshLoyalty = async (phone: string) => {
    try { setLoyaltyMember(await loyaltyLookupAction(phone)) } catch { setLoyaltyMember(null) }
  }
   
  useEffect(() => {
    setPointsToUse(0)
    setClaimedVouchers([])
    setAddedOffers([])
    setItems(prev => (prev.some(i => i.free) ? prev.filter(i => !i.free) : prev))
    if (customerPhone10.length !== 10) { setLoyaltyMember(null); return }
    let live = true
    loyaltyLookupAction(customerPhone10).then(m => { if (live) setLoyaltyMember(m) }).catch(() => { if (live) setLoyaltyMember(null) })
    return () => { live = false }
  }, [customerPhone10])
  useEffect(() => {
    let live = true
    listBillOffersAction().then(o => { if (live) setBillOffers(o) }).catch(() => {})
    allProducts().then(r => { if (live) setGiftRefs(r) }).catch(() => {})
    return () => { live = false }
  }, [])
   

  const loyaltyAvailable = loyaltyMember?.customer?.available ?? 0
  const giftPointsReserved = loyaltyMember?.customer
    ? loyaltyMember.vouchers.filter(v => claimedVouchers.includes(v.id)).reduce((a, v) => a + (v.pointsCost || 0), 0)
    : 0
  const pidOf = (i: PosItem) => (i.parentProductId ? i.parentProductId : toProductId(i.id))
  const loyaltyCap = (() => {
    if (!loyaltyMember?.customer || !loyaltyMember.enabled) return null
    const prods = loyaltyMember.products
    const lines = items.filter(i => !i.free && i.qty > 0 && i.lineTotal > 0).map(i => ({ productId: pidOf(i), name: i.name, price: i.lineTotal / i.qty, qty: i.qty }))
    return redeemCap({
      cfg: loyaltyMember.config, items: lines, catOf: id => prods.find(p => p.id === id)?.category ?? '', subtotal,
      remaining: Math.max(0, subtotal - couponDiscount - manualDiscountAmount),
      // points set aside for free gifts already added to this bill can't also pay for a discount
      available: loyaltyMember.customer.available - giftPointsReserved,
      couponApplied: !!appliedCoupon, manualApplied: manualDiscountAmount > 0, rewardApplied: claimedVouchers.length > 0,
    })
  })()
  // Points are chosen automatically: the most the shop's rules allow on this bill amount (the cashier can't change them)
  const autoPoints = loyaltyCap && loyaltyCap.maxPoints > 0 && loyaltyCap.maxPoints >= loyaltyCap.minPoints ? loyaltyCap.maxPoints : 0
   
  useEffect(() => { if (pointsToUse !== autoPoints) setPointsToUse(autoPoints) }, [autoPoints, pointsToUse])
   
  const loyaltyPoints = loyaltyCap && autoPoints > 0 ? Math.min(pointsToUse, loyaltyCap.maxPoints) : 0
  const loyaltyDiscount = loyaltyMember?.customer && loyaltyPoints > 0 ? pointsValue(loyaltyPoints, loyaltyMember.config) : 0
  // The loyalty discount is stored with the bill's manual discount so every receipt and total stays consistent
  const manualDiscountForBill = manualDiscountAmount + loyaltyDiscount

  // Bill offers (work for any customer): which ones this bill qualifies for right now
  const offerEntitled = (() => {
    if (!billOffers.length) return []
    const lines = items.filter(i => !i.free && i.qty > 0 && i.lineTotal > 0).map(i => ({ productId: pidOf(i), name: i.name, price: i.lineTotal / i.qty, qty: i.qty }))
    const paid = Math.max(0, subtotal - couponDiscount - manualDiscountForBill)
    return offerEntitlements(billOffers, lines, paid, Date.now(), !!loyaltyMember?.customer)
  })()

  // A free gift is its own ₹0 line; it can be a plain product or one variant of a product (the variant's stock is used)
  const addGiftLine = async (giftId: string | null, qty: number): Promise<boolean> => {
    const ref = giftRefs.find(r => r.id === String(giftId))
    if (ref?.parentId) {
      const parent = products.find(pr => String(pr.id) === ref.parentId)
      if (!parent) return false
      let vars = getVariants(ref.parentId)
      if (!vars || vars.length === 0) vars = await fetchVariantsByProduct(ref.parentId)
      const v = vars?.find(x => x.id === ref.id)
      if (!v) return false
      const gp: Product = {
        ...parent, id: v.id, name: `${parent.name} - ${v.variantName}`, price: v.price, offerPrice: null, stock: v.stock, stockQuantity: v.stock,
        hasVariants: false, unitType: 'unit', baseQuantity: 1, unitLabel: v.sizeLabel || v.variantName || 'piece',
      }
      setItems(prev => [...prev, { ...makePosItem(gp, qty), id: `gift-${Date.now()}-${prev.length}`, variantId: v.id, variantName: v.variantName, parentProductId: ref.parentId, basePrice: 0, lineTotal: 0, free: true, note: 'FREE GIFT' }])
      return true
    }
    const prod = products.find(pr => String(pr.id) === String(giftId))
    if (!prod) return false
    setItems(prev => [...prev, { ...makePosItem(prod, qty), id: `gift-${Date.now()}-${prev.length}`, parentProductId: String(prod.id), basePrice: 0, lineTotal: 0, free: true, note: 'FREE GIFT' }])
    return true
  }
  const enrolLoyalty = async () => {
    if (enrollingLoyalty) return
    setEnrollingLoyalty(true)
    try {
      await unwrap(loyaltyRegisterAction({ phone: customerPhone10, name: customer.name }, role ?? undefined))
      await refreshLoyalty(customerPhone10)
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Could not add the customer.')
    } finally {
      setEnrollingLoyalty(false)
    }
  }

  const discountedSubtotal = Math.max(0, subtotal - couponDiscount - manualDiscountForBill)

  // Inclusive: the GST is already inside the price, so nothing is added to the total
  const inclusiveRate = billGstEnabled && taxMode === 'inclusive' && gstType === 'percent' ? Math.max(0, Number(gstInput) || 0) : 0
  const gstIncluded = includedGst(discountedSubtotal, inclusiveRate)
  const totalGst = billGstEnabled && inclusiveRate === 0
    ? (gstType === 'percent'
      ? Math.max(0, Math.round((discountedSubtotal * (Math.max(0, Number(gstInput) || 0) / 100)) * 100) / 100)
      : Math.max(0, Number(gstInput) || 0))
    : 0
  const total = Math.max(0, discountedSubtotal + (Number(shipping || 0) || 0) + totalGst + membershipFee)

  // UPI: how the payment came through (kept with the bill), and the WhatsApp payment link
  const upiViaValue = upiVia || (linkSent ? 'whatsapp_link' : 'counter_qr')
  const sendPayLink = (amount: number) => {
    if (!upiCfg || amount <= 0 || customerPhone10.length !== 10 || sendingLink) return
    setSendingLink(true)
    try {
      const text = fillUpiMessage(shopPrefs.upiMessage, {
        name: (customer.name || '').trim().split(' ')[0], amount, shop: upiCfg.name || BRAND_EN,
        link: payUrl(makePayToken(amount, customer.name)), upi: upiCfg.id,
        gpay: upiCfg.phone ? `${upiCfg.phone.slice(0, 5)} ${upiCfg.phone.slice(5)}` : '',
      })
      window.open(toWhatsAppUrl(customerPhone10, text), '_blank', 'noopener,noreferrer')
      setLinkSent(true) // if they then pay it, it is recorded as paid through the WhatsApp link
    } finally {
      setSendingLink(false)
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const itemQtyMap = useMemo(() => {
    const m: Record<string | number, number> = {}
    items.forEach(i => { m[i.id] = i.qty })
    return m
  }, [items])

  // ── Cart actions ──────────────────────────────────────────────────────
  const addItem = async (product: Product, specificVariant?: ProductVariant) => {
    setError('')
    setMobilePanelView('catalogue')

    if (specificVariant) {
      const variantProduct: Product = {
        ...product,
        id: specificVariant.id,
        name: `${product.name} - ${specificVariant.variantName}`,
        price: specificVariant.price,
        offerPrice: null,
        stock: specificVariant.stock,
        stockQuantity: specificVariant.stock,
        hasVariants: false,
        unitType: 'unit',
        baseQuantity: 1,
        unitLabel: specificVariant.sizeLabel || specificVariant.variantName || 'piece',
      }
      setItems(cur => {
        const ex = cur.find(i => (i.variantId === specificVariant.id || String(i.id) === String(specificVariant.id)))
        if (!ex) {
          const item = makePosItem(variantProduct, 1)
          item.variantId = specificVariant.id
          item.variantName = specificVariant.variantName
          item.parentProductId = String(product.id)
          return [item, ...cur]
        }
        return cur.map(i => (i.variantId === specificVariant.id || String(i.id) === String(specificVariant.id)) ? recalc(i, i.qty + 1) : i)
      })
      return
    }

    // If product has variants, check its variants from DB or store
    if (product.hasVariants) {
      try {
        let vars = getVariants(String(product.id))
        if (!vars || vars.length === 0) {
          vars = await fetchVariantsByProduct(String(product.id))
        }

        if (vars && vars.length > 1) {
          // Multiple variants: open variant picker
          setAvailableVariants(vars)
          setVariantPickerProduct(product)
          setSelectedVariant(vars[0])
          setVariantPickerQty(1)
          return
        } else if (vars && vars.length === 1) {
          // Only 1 variant: add it directly
          void addItem(product, vars[0])
          return
        }
      } catch (err) {
        console.warn('Failed to load variants for product:', err)
      }
    }

    // Standard non-variant product
    setItems(cur => {
      const ex = cur.find(i => String(i.id) === String(product.id))
      if (!ex) return [makePosItem(product), ...cur]
      return cur.map(i => String(i.id) === String(product.id) ? recalc(i, i.qty + 1) : i)
    })
  }

  const addVariantToItems = () => {
    if (!variantPickerProduct || !selectedVariant) return
    setError('')
    const variantProduct: Product = {
      ...variantPickerProduct,
      id: selectedVariant.id,
      name: `${variantPickerProduct.name} - ${selectedVariant.variantName}`,
      price: selectedVariant.price,
      offerPrice: null,
      stock: selectedVariant.stock,
      stockQuantity: selectedVariant.stock,
      hasVariants: false,
      unitType: 'unit',
      baseQuantity: 1,
      unitLabel: selectedVariant.sizeLabel || variantPickerProduct.unitLabel || 'piece',
    }
    const addQty = Math.max(1, variantPickerQty)
    setItems(cur => {
      const ex = cur.find(i => (i.variantId === selectedVariant.id || String(i.id) === String(selectedVariant.id)))
      if (!ex) {
        const item = makePosItem(variantProduct, addQty)
        item.variantId = selectedVariant.id
        item.variantName = selectedVariant.variantName
        item.parentProductId = String(variantPickerProduct.id)
        return [item, ...cur]
      }
      return cur.map(i => (i.variantId === selectedVariant.id || String(i.id) === String(selectedVariant.id)) ? recalc(i, i.qty + addQty) : i)
    })
    setVariantPickerProduct(null)
    setSelectedVariant(null)
    setVariantPickerQty(1)
    setAvailableVariants([])
    setMobilePanelView('catalogue')
  }

  // Barcode scanner item handler (Consecutive scan increments cart quantity)
  const handleScannedItem = (scanned: ScannedItemPayload) => {
    setError('')
    const targetId = scanned.variant_id ? scanned.variant_id : scanned.product_id

    setItems(cur => {
      const ex = cur.find(i => (scanned.variant_id ? i.variantId === scanned.variant_id : i.id === scanned.product_id))
      if (!ex) {
        const item = makePosItem({
          id: targetId,
          name: scanned.product_name,
          nameTa: scanned.name_ta || undefined,
          tamilName: scanned.name_ta || undefined,
          category: scanned.category || 'Apparel',
          remedy: [],
          price: scanned.price,
          offerPrice: scanned.variant_id ? null : (scanned.offer_price || null),
          stock: scanned.stock,
          stockQuantity: scanned.stock,
          hasVariants: false,
          unitType: 'unit',
          unitLabel: scanned.variant_name || 'piece',
          baseQuantity: 1,
          stockUnit: 'piece',
          allowDecimalQuantity: false,
          predefinedOptions: [],
          isActive: true,
          sortOrder: 0,
          unit: '1pc',
          rating: 5,
          description: '',
          benefits: '',
          image: scanned.image_url || '/product-placeholder.svg',
          imageUrl: scanned.image_url || '/product-placeholder.svg',
          barcode: scanned.barcode,
        }, 1)
        item.variantId = scanned.variant_id || undefined
        item.variantName = scanned.variant_name || undefined
        item.parentProductId = String(scanned.product_id)
        return [...cur, item]
      }

      // Existing item: increment quantity by 1
      return cur.map(i => {
        if ((scanned.variant_id && i.variantId === scanned.variant_id) || (!scanned.variant_id && i.id === scanned.product_id)) {
          return recalc(i, i.qty + 1)
        }
        return i
      })
    })
  }

  const externalCodeFromStore = useNavigationStore((s) => s.externalScannedCode)
  const setExternalScannedCode = useNavigationStore((s) => s.setExternalScannedCode)

  const processIncomingCode = useCallback(async (codeToProcess: string) => {
    const clean = codeToProcess.trim()
    if (!clean) return
    try {
      const record = await barcodeService.lookupBarcode(clean)
      if (!record || !record.product) {
        setError(`Barcode "${clean}" not recognized in catalog`)
        return
      }
      const prod = record.product
      const varnt = record.variant
      const effectiveStock = varnt ? (Number(varnt.stock) || 0) : 999
      const price = varnt?.price ? Number(varnt.price) : Number(prod.price)

      const payload: ScannedItemPayload = {
        product_id: record.product_id,
        variant_id: record.variant_id || null,
        product_name: prod.name,
        name_ta: prod.name_ta,
        variant_name: varnt?.variant_name,
        price: price,
        offer_price: record.variant_id ? undefined : (prod.offer_price ? Number(prod.offer_price) : undefined),
        stock: effectiveStock,
        barcode: clean,
        image_url: prod.image_url,
        category: prod.category,
      }
      handleScannedItem(payload)
    } catch (err) {
      console.error('Failed to process incoming barcode:', err)
      setError('Failed to scan barcode')
    }
  }, [])

  useEffect(() => {
    const code = props.externalScannedCode || externalCodeFromStore
    if (code) {
      void processIncomingCode(code)
      setExternalScannedCode(null)
      props.onCodeProcessed?.()
    }
  }, [props.externalScannedCode, externalCodeFromStore, processIncomingCode, setExternalScannedCode, props])



  const handleAddUnregisteredItem = async (input: {
    name: string
    price: number
    quantity: number
    note?: string
  }) => {
    try {
      const product = await getOrCreateUnregisteredProduct(input.name, input.price)
      const newItem: PosItem = {
        id: product.id,
        name: input.name,
        nameTa: undefined,
        tamilName: undefined,
        category: 'Unregistered',
        categoryId: '4',
        remedy: [],
        price: input.price,
        offerPrice: null,
        stock: 999999,
        stockQuantity: 999999,
        hasVariants: false,
        unitType: 'unit',
        unitLabel: 'piece',
        baseQuantity: 1,
        stockUnit: 'piece',
        allowDecimalQuantity: false,
        predefinedOptions: [],
        isActive: true,
        sortOrder: 999,
        unit: 'piece',
        rating: 5,
        description: '',
        benefits: '',
        image: '/product-placeholder.svg',
        imageUrl: '/product-placeholder.svg',
        qty: input.quantity,
        selectedUnit: 'piece',
        basePrice: input.price,
        lineTotal: calculateLineTotal(input.quantity, 'unit', 1, input.price),
        source: 'manual',
        note: input.note || null,
      }

      setItems((cur) => {
        const ex = cur.find((i) => i.id === product.id && (i.source === 'manual' || i.category === 'Unregistered'))
        if (!ex) return [newItem, ...cur]
        return cur.map((i) => {
          if (i.id === product.id && (i.source === 'manual' || i.category === 'Unregistered')) {
            const updatedQty = i.qty + input.quantity
            return {
              ...i,
              qty: updatedQty,
              basePrice: input.price,
              lineTotal: calculateLineTotal(updatedQty, 'unit', 1, input.price),
              note: input.note || i.note,
            }
          }
          return i
        })
      })
    } catch (err: unknown) {
      console.error('Failed to add unregistered item:', err)
      throw err
    }
  }

  // A custom item typed straight into the bill (as in Mr. Black / Thennadu). It is not saved as a
  // product: the bill records it as a manual line, like any other unregistered item.
  const manualPosItem = (id: string, name: string, price: number, qty = 1): PosItem => ({
    id, name, nameTa: undefined, tamilName: undefined, category: 'Unregistered', categoryId: '4', remedy: [],
    price, offerPrice: null, stock: 999999, stockQuantity: 999999, hasVariants: false, unitType: 'unit', unitLabel: 'piece',
    baseQuantity: 1, stockUnit: 'piece', allowDecimalQuantity: false, predefinedOptions: [], isActive: true, sortOrder: 999,
    unit: 'piece', rating: 5, description: '', benefits: '', image: '/product-placeholder.svg', imageUrl: '/product-placeholder.svg',
    qty, selectedUnit: 'piece', basePrice: price, lineTotal: calculateLineTotal(qty, 'unit', 1, price), source: 'manual', note: null,
  } as PosItem)
  const newDraftId = () => `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const [draftId, setDraftId] = useState(newDraftId)
  const [showDraft, setShowDraft] = useState(false)
  const [catalogTargetId, setCatalogTargetId] = useState<string | number | null>(null)
  const toggleCatalog = (rowId: string | number | null) => {
    const same = catalogOpen && catalogTargetId === rowId
    setCatalogTargetId(rowId); setCatalogOpen(!same)
  }
  const closeCatalog = useCallback(() => { setCatalogOpen(false); setCatalogTargetId(null) }, [])
  // the catalog dropdown under a row's Catalog button (rowId null = the blank draft row)
  const catalogDropdown = (rowId: string | number | null) => catalogOpen && catalogTargetId === rowId ? (
    <CatalogModal
      variant="popover"
      isOpen
      onClose={closeCatalog}
      onAdd={(p) => {
        // picked from a custom row: the product takes that row's place
        if (rowId !== null) setItems(cur => cur.filter(i => i.id !== rowId))
        void addItem(p)
        setShowDraft(false)
        closeCatalog()
      }}
      onAddMany={(list) => {
        if (rowId !== null) setItems(cur => cur.filter(i => i.id !== rowId))
        void (async () => { for (const p of list) await addItem(p) })()
        setShowDraft(false)
        closeCatalog()
      }}
    />
  ) : null
  const focusItemRef = useRef<string | number | null>(null)
  /** puts the cursor back in a row's name box after the draft row turns into a real line */
  const focusIfNew = (id: string | number) => (el: HTMLInputElement | null) => {
    if (!el || focusItemRef.current !== id || el.offsetParent === null) return
    focusItemRef.current = null
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }
  /** the first keystroke in the blank row makes it a real bill line */
  const fillDraft = (patch: { name?: string; price?: number; qty?: number }) => {
    const item = manualPosItem(draftId, patch.name ?? '', patch.price ?? 0, patch.qty ?? 1)
    focusItemRef.current = patch.name !== undefined ? draftId : null
    setItems(cur => [...cur, item])
    setDraftId(newDraftId())
    setShowDraft(false)
  }

  const removeItem = (id: string | number) => setItems(cur => cur.filter(i => i.id !== id))

  const updateItem = (id: string | number, field: 'name' | 'basePrice' | 'qty', value: string | number) => {
    setItems(cur => cur.map((item) => {
      if (item.id !== id) return item
      let safeVal = value
      if (field === 'basePrice') {
        safeVal = Math.max(0, Number(value) || 0)
      } else if (field === 'qty') {
        safeVal = Math.max(1, Number(value) || 1)
      }
      const nextItem = { ...item, [field]: safeVal } as PosItem
      return field === 'basePrice' || field === 'qty' ? recalc(nextItem, nextItem.qty) : nextItem
    }))
  }

  const bumpQty = (id: string | number, delta: number) => {
    setItems(cur => {
      const ex = cur.find(i => i.id === id)
      if (!ex) return cur
      const next = ex.qty + delta
      if (next <= 0) return cur.filter(i => i.id !== id)
      return cur.map(i => i.id === id ? recalc(i, next) : i)
    })
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const setQty = (id: string | number, val: number) => {
    if (val <= 0) { removeItem(id); return }
    setItems(cur => cur.map(i => i.id === id ? recalc(i, val) : i))
  }

  const handleOpenPriceEdit = (item: PosItem) => {
    setPriceEditModal({
      isOpen: true,
      item,
      newPrice: String(item.basePrice ?? 0),
      isSubmitting: false,
      error: '',
    })
  }

  const handleClosePriceEdit = () => {
    setPriceEditModal({
      isOpen: false,
      item: null,
      newPrice: '',
      isSubmitting: false,
      error: '',
    })
  }

  const handleSavePrice = async (updateInventory: boolean) => {
    const { item, newPrice } = priceEditModal
    if (!item) return

    const parsedPrice = parseFloat(newPrice)
    if (isNaN(parsedPrice) || parsedPrice < 0) {
      setPriceEditModal(prev => ({ ...prev, error: 'Please enter a valid price (0 or greater).' }))
      return
    }

    if (updateInventory) {
      setPriceEditModal(prev => ({ ...prev, isSubmitting: true, error: '' }))
      try {
        if (!isSupabaseConfigured) {
          throw new Error('Database is not configured')
        }

        // 1. If item has a variant ID, update product_variants table
        if (item.variantId) {
          const { error: variantErr } = await supabase
            .from('product_variants')
            .update({ price: parsedPrice })
            .eq('id', item.variantId)
          if (variantErr) throw variantErr
        } else {
          // 2. Otherwise update standard products table
          const realDbId = toProductId(item.parentProductId || item.id)
          if (realDbId) {
            const { error: prodErr } = await supabase
              .from('products')
              .update({ price: parsedPrice })
              .eq('id', realDbId)
            if (prodErr) throw prodErr
          }
        }

        // Refresh product stores so catalog reflects new price
        void fetchProducts(true)
        void fetchVariants()
      } catch (err: unknown) {
        console.error('Failed to update price in inventory:', err)
        setPriceEditModal(prev => ({
          ...prev,
          isSubmitting: false,
          error: err instanceof Error ? err.message : 'Failed to update price in inventory'
        }))
        return
      }
    }

    // Update the item price in the active billing cart
    updateItem(item.id, 'basePrice', parsedPrice)
    handleClosePriceEdit()
  }

  // Suggest matching customers as the cashier types (wait a moment so we don't search on every key)
  const runSuggest = (field: 'name' | 'phone', text: string) => {
    if (suggestTimer.current) window.clearTimeout(suggestTimer.current)
    setSuggestField(field)
    const digits = text.replace(/\D/g, '')
    // a full valid number is handled by the autofill below, so only suggest while it is still incomplete
    if (field === 'phone' && normalizePhone(text)) return setSuggestions([])
    if (field === 'phone' ? digits.length < 2 : text.trim().length < 2) return setSuggestions([])
    suggestTimer.current = window.setTimeout(() => {
      void searchCustomers(text).then(list => setSuggestions(list))
    }, 250)
  }

  const pickSuggestion = (c: CustomerSuggestion) => {
    setSuggestions([])
    setSuggestField(null)
    const phoneText = getSubscriberDigits(c.phone) || c.phone
    setCustomer(prev => ({ ...prev, name: c.name || prev.name, phone: phoneText, address: c.address || prev.address }))
    setAutofilledPhone(c.phone)
    lastLookupRef.current = c.phone
    if (c.birthday) {
      const pad = (n: number) => String(n).padStart(2, '0')
      if (c.birthday.year) setBirthday(`${c.birthday.year}-${pad(c.birthday.month)}-${pad(c.birthday.day)}`)
      else setKnownBirthday(formatBirthday({ birth_day: c.birthday.day, birth_month: c.birthday.month, birth_year: null }))
    }
  }

  const suggestionList = (field: 'name' | 'phone') =>
    suggestField === field && suggestions.length > 0 ? (
      <div className="absolute z-30 left-0 right-0 top-full mt-1 rounded-xl border border-black/10 bg-white shadow-xl max-h-64 overflow-y-auto">
        <p className="px-3 pt-2 pb-1 text-[10px] font-black uppercase tracking-wider text-gray-400">Pick a customer</p>
        {suggestions.map(c => (
          <button
            key={c.phone}
            type="button"
            onMouseDown={e => { e.preventDefault(); pickSuggestion(c) }}
            className="w-full text-left px-3 py-2 border-t border-black/5 hover:bg-black/5 cursor-pointer"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="block text-xs font-black text-[#0A0A0A] truncate">{c.name || 'Customer'}</span>
              <span className="flex shrink-0 gap-1">
                {c.memberNo && <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-black uppercase text-emerald-700">{c.memberPlan || 'Member'}</span>}
                {c.loyaltyPoints !== undefined && <span className="rounded border border-black/10 bg-white px-1.5 py-0.5 text-[9px] font-black text-[#0A0A0A]">★ {c.loyaltyPoints} pts</span>}
              </span>
            </span>
            <span className="block text-[11px] font-semibold text-gray-600">{formatPhone(c.phone)}</span>
            {c.address && <span className="block text-[10px] font-medium text-gray-400 truncate">{c.address}</span>}
          </button>
        ))}
      </div>
    ) : null

  // Fill in name / address from the customer's earlier bills once a full mobile number is typed.
  // Anything the cashier already typed is kept.
  useEffect(() => {
    const normalized = normalizePhone(debouncedPhone || '')
    if (!normalized) {
      lastLookupRef.current = ''
      return
    }
    if (lastLookupRef.current === normalized) return
    lastLookupRef.current = normalized
    // A late answer is harmless: it only fills in while the typed number is still this one
    void lookupCustomerByPhone(normalized).then(found => {
      if (!found) return
      setCustomer(prev => {
        if (normalizePhone(prev.phone || '') !== normalized) return prev
        return {
          ...prev,
          name: prev.name.trim() ? prev.name : found.name,
          address: prev.address.trim() ? prev.address : found.address,
        }
      })
      setDepositForm(prev => (prev.address.trim() || !found.address ? prev : { ...prev, address: found.address }))
      if (found.birthday) {
        const known = found.birthday
        if (known.year) {
          const pad = (n: number) => String(n).padStart(2, '0')
          setBirthday(prev => prev || `${known.year}-${pad(known.month)}-${pad(known.day)}`)
        } else {
          setKnownBirthday(formatBirthday({ birth_day: known.day, birth_month: known.month, birth_year: null }))
        }
      }
      setAutofilledPhone(normalized)
    })
  }, [debouncedPhone])

  const clearAll = () => {
    setItems([])
    setCustomer({ name: '', phone: '', address: '' })
    setSplitInputs({ cash: '', card: '', qr: '' })
    setBirthday('')
      setKnownBirthday('')
    setInvoice(null)
    setCashReceived('')
    setCouponInput('')
    setAppliedCoupon(null)
    setCouponError('')
    setManualDiscountValue('')
    setManualDiscountType('flat')
    setMshipApplied(null)
    setMshipRemoved(null)
    setPendingEnroll(null)
    setSavedMembershipMsg(null)
    setUpiVia('')
    setLinkSent(false)
    setSavedMembershipNote('')
    setSavedLoyaltyNote('')
    setLoyaltyMember(null)
    setPointsToUse(0)
    setClaimedVouchers([])
    setAddedOffers([])
    setError('')
    setShipping('0')
    setBillingDate('')
    setRemarks('')
    setBillGstEnabled(shopPrefs.gstDefault)
    setTaxMode(shopPrefs.taxMode)
    setGstInput(String(shopPrefs.gstRate || ''))
    setGstType('percent')
    setOrdermode('offline')
    setMobilePanelView('catalogue')
    searchRef.current?.focus()
  }

  // a "sent only" coupon is dropped if the mobile number on the bill changes
  const [couponLockPhone, setCouponLockPhone] = useState('')
  useEffect(() => {
    if (appliedCoupon && couponLockPhone && normalizePhone(customer.phone || '') !== couponLockPhone) {
      setAppliedCoupon(null)
      setCouponLockPhone('')
      setCouponError('Coupon removed: it belongs to a different mobile number')
    }
  }, [appliedCoupon, couponLockPhone, customer.phone])

  const applyCoupon = async (overrideCode?: string) => {
    const code = (typeof overrideCode === 'string' ? overrideCode : couponInput).trim().toUpperCase()
    if (!code) { setCouponError('Enter a coupon code'); return }

    setCouponLoading(true)
    setCouponError('')
    setAppliedCoupon(null)

    try {
      if (!isSupabaseConfigured) {
        setCouponError('Coupon validation requires a live connection')
        return
      }

      const { data, error: dbErr } = await supabase
        .from('coupons')
        .select('*')
        .eq('is_active', true)
        .ilike('code', code)
        .single()

      if (dbErr || !data) {
        setCouponError('Invalid or expired coupon code')
        return
      }

      if (data.expiry_date && new Date(data.expiry_date) < new Date()) {
        setCouponError('This coupon has expired')
        return
      }

      if (data.usage_limit && data.usage_count >= data.usage_limit) {
        setCouponError('Coupon usage limit has been reached')
        return
      }

      if (data.min_order_value && subtotal < Number(data.min_order_value)) {
        setCouponError(`Minimum order of ${formatCurrency(Number(data.min_order_value))} required`)
        return
      }

      const notAllowed = await couponShareService.sentOnlyError(data, customer.phone)
      if (notAllowed) {
        setCouponError(notAllowed)
        return
      }
      setCouponLockPhone(data.sent_only ? normalizePhone(customer.phone) || '' : '')

      setAppliedCoupon({ code: String(data.code), percentage: Number(data.percentage), minOrderValue: Number(data.min_order_value || 0), discount: Number(data.discount || 0) })
    } catch {
      setCouponError('Failed to validate coupon. Try again.')
    } finally {
      setCouponLoading(false)
    }
  }

  const removeCoupon = () => {
    setAppliedCoupon(null)
    setCouponInput('')
    setCouponError('')
  }

  const getOrderType = (): 'pos_sale' | 'manual_sale' => (items.length > 0 && items.every((item) => item.source === 'manual') ? 'manual_sale' : 'pos_sale')

  const openDepositOrder = () => {
    if (!items.length) { setError('Add at least one product before creating a deposit order.'); return }
    if (!customer.name.trim()) { setError('Enter the customer name for the deposit order.'); return }
    if (!customer.phone.trim()) { setError('Enter the customer phone number for the deposit order.'); return }
    if (total <= 0) { setError('The order total must be greater than zero.'); return }
    const enteredAmount = Number(cashReceived) || 0
    const suggestedDeposit = enteredAmount > 0 && enteredAmount < total ? String(enteredAmount) : ''
    setDepositForm({ amount: suggestedDeposit, expectedDeliveryDate: '', paymentMethod: 'cash', address: customer.address || '', remarks: '', referenceNumber: '' })
    setError('')
    setDepositOpen(true)
  }

  const saveDepositOrder = async (event: FormEvent) => {
    event.preventDefault()
    const depositAmount = Number(depositForm.amount)
    if (!Number.isFinite(depositAmount) || depositAmount <= 0 || depositAmount >= total) { setError(`Deposit must be greater than ${formatCurrency(0)} and less than ${formatCurrency(total)}.`); return }
    if (!depositForm.expectedDeliveryDate) { setError('Select the due date.'); return }
    setSaving(true); setError('')
    try {
      const allocationBase = items.reduce((sum, item) => sum + item.lineTotal, 0)
      let allocated = 0
      const productsSnapshot = items.map((item, index) => {
        const lineTotal = index === items.length - 1
          ? Math.max(0, Math.round((total - allocated) * 100) / 100)
          : Math.max(0, Math.round((allocationBase > 0 ? total * item.lineTotal / allocationBase : total / items.length) * 100) / 100)
        allocated += lineTotal
        return {
          product_id: item.parentProductId || toProductId(item.id), variant_id: item.variantId || null,
          variant_name: item.variantName || null, name: item.name, category: item.category,
          description: item.note || '', quantity: item.qty, unit: item.selectedUnit, unit_type: item.unitType,
          base_quantity: item.baseQuantity, base_price: Number(item.basePrice) || 0, line_total: lineTotal,
          source: 'advance_order', note: item.note || null,
        }
      })
      const created = await createAdvanceOrder({
        customerName: customer.name.trim(), phone: customer.phone.trim(), address: depositForm.address.trim(),
        productName: items.map(item => `${item.qty}× ${item.name}`).join(', '),
        category: Array.from(new Set(items.map(item => item.category).filter(Boolean))).join(', '),
        description: items.map(item => `${item.qty}× ${item.name}${item.note ? ` — ${item.note}` : ''}`).join('\n'),
        totalAmount: total, depositAmount, expectedDeliveryDate: depositForm.expectedDeliveryDate,
        remarks: remarks.trim() || depositForm.remarks, referenceNumber: depositForm.referenceNumber, paymentMethod: depositForm.paymentMethod, createdByName: role || 'Staff',
        products: productsSnapshot,
      })
      setDepositCreated(created)
      setDepositOpen(false)
      clearAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create deposit order')
    } finally {
      setSaving(false)
    }
  }

  // ── Generate bill ─────────────────────────────────────────────────────
  const generateBill = async () => {
    if (!items.length) { setError('Add at least one product.'); return }
    if (items.some(i => i.source === 'manual' && (!String(i.name || '').trim() || !(Number(i.basePrice) > 0)))) {
      setError('Give every custom item a name and a price.'); return
    }
    // Validate required phone
    const normalizedPhone = normalizePhone(customer.phone || '')
    if (!normalizedPhone) { setError('Please enter a valid Indian mobile number (e.g. 9876543210 or +91 9876543210)'); return }
    // Loyalty: points used plus points set aside for gifts can't be more than the member has; added offers must still apply
    if (loyaltyMember?.customer && loyaltyPoints + giftPointsReserved > loyaltyMember.customer.available) {
      setError(`This bill uses ${loyaltyPoints + giftPointsReserved} loyalty points (discount + gifts) but ${loyaltyMember.customer.name || 'the customer'} has only ${loyaltyMember.customer.available}.`)
      return
    }
    const stillEntitled = new Set(offerEntitled.map(e => e.key))
    if (addedOffers.some(k => !stillEntitled.has(k))) {
      setError('The bill no longer qualifies for a free gift that was added. Remove that free gift line, or change the bill back.')
      return
    }
    // Validate payment amount (only required for cash)
    if (paymentType === 'cash' && !cashReceived.trim()) { setError('Enter the amount received from customer'); return }
    if (paymentType === 'cash' && cashReceivedNum < total) { setError(`Insufficient payment. Customer still owes ${formatCurrency(total - cashReceivedNum)}`); return }
    if (ordermode !== 'online' && paymentType === 'split' && Math.abs(splitDiff) > 0.004) {
      setError(splitDiff > 0 ? `Split amounts are short by ${formatCurrency(splitDiff)}` : `Split amounts exceed the total by ${formatCurrency(-splitDiff)}`)
      return
    }
    // Validate online mode availability
    if (ordermode === 'online' && !isSupabaseConfigured) { setError('Cannot place online orders while offline'); return }
    setSaving(true); setError('')
    try {
      const paymentMode = ordermode === 'online' ? 'online' : paymentType
      const created = await createOrderWithStock({
        customerName: customer.name.trim() || 'Walk-in Customer',
        phone: normalizedPhone,
        address: customer.address.trim() || 'POS Counter',
        items: items.map(item => buildStructuredOrderItem({
          productId:    item.parentProductId ? item.parentProductId : toProductId(item.id),
          variantId:    item.variantId   ?? null,
          variantName:  item.variantName ?? null,
          name: item.name,
          tamilName: item.tamilName || item.nameTa || null,
          quantity: item.qty,
          unit: item.selectedUnit,
          unitType: item.unitType,
          baseQuantity: item.baseQuantity,
          basePrice: Number(item.basePrice) || 0,
          imageUrl: item.imageUrl || item.image || null,
          source: item.source || 'catalogue',
          isManual: item.source === 'manual' || item.category === 'Unregistered',
          category: item.category || null,
          note: item.note || null,
        }) as StructuredOrderItem & { free?: boolean }).map((line, idx) => (items[idx].free ? { ...line, free: true } : line)),
        shipping: Number(shipping || 0),
        status: 'completed',
        orderMode: ordermode,
        orderType: getOrderType(),
        deliveryCharge: Number(shipping || 0),
        discountAmount: couponDiscount,
        manualDiscountAmount: manualDiscountForBill,
        manualDiscountType,
        manualDiscountValue: manualDiscountNumeric,
        couponCode: appliedCoupon?.code,
        couponPercentage: appliedCoupon?.percentage,
        totalGst,
        gstEnabled: billGstEnabled,
        paymentMethod: paymentMode,
        splitDetails: paymentMode === 'split' ? { ...splitAmounts } : undefined,
      })

      // ── CRITICAL: immediately fix totals in DB, independent of PDF upload ──
      // The RPC may store an incorrect total if items JSONB parsing differs.
      // This guarantees the correct client-computed values are always saved.
      // Determine the effective billing date/time
      const effectiveBillingDate = billingDate.trim()
        ? new Date(billingDate).toISOString()
        : new Date().toISOString()
      await supabase.from('orders').update({
        subtotal,
        total,
        total_gst: totalGst,
        gst_amount: totalGst,
        payment_mode: paymentMode,
        payment_method: paymentMode,
        discount_amount: couponDiscount,
        manual_discount_amount: manualDiscountForBill,
        delivery_charge: Number(shipping || 0),
        remarks: remarks.trim(),
        reference_number: referenceNumber.trim(),
        billing_date: effectiveBillingDate,
      }).eq('id', created.orderId)
      if (inclusiveRate > 0) {
        const taxUpdate = await supabase.from('orders').update({ gst_inclusive_rate: inclusiveRate }).eq('id', created.orderId)
        if (taxUpdate.error) console.warn('Could not save the included GST rate on the bill:', taxUpdate.error.message)
      }
      // How the UPI payment came through (kept apart from the totals update so an older database never blocks a sale)
      const usedUpi = ordermode !== 'online' && (paymentType === 'qr' || (paymentType === 'split' && splitAmounts.qr > 0))
      if (usedUpi) {
        const upiUpdate = await supabase.from('orders').update({ upi_channel: upiViaValue }).eq('id', created.orderId)
        if (upiUpdate.error) console.warn('Could not save the UPI channel on the bill:', upiUpdate.error.message)
      }
      // Membership details on the bill (kept apart from the totals update above so an older database never blocks a sale)
      const enroll = pendingEnroll && pendingEnroll.phone === customerPhone10 ? pendingEnroll : null
      const enrollLabel = enroll ? (enroll.kind === 'upgrade' ? `Upgraded to ${enroll.planName}` : `${enroll.planName} ${enroll.kind === 'activate' ? 'activated' : 'renewed'}`) : null
      // the same membership details go on the receipt
      let receiptMember: MemberReceipt | null = memberDiscountOn
        ? { memberNo: mshipApplied!.memberNo, plan: mshipApplied!.plan, event: enrollLabel ?? '', eventNo: '', offer: currentMember ? liveOffer(currentMember) : '', offerAmount: Math.round(memberEligible.amount * mshipApplied!.offerPct) / 100 }
        : enroll ? { memberNo: '', plan: '', event: enrollLabel ?? '', eventNo: '', offer: '', offerAmount: 0 } : null
      if (memberDiscountOn || enroll) {
        const memberUpdate = await supabase.from('orders').update({
          member_no: memberDiscountOn ? mshipApplied!.memberNo : null,
          member_plan: memberDiscountOn ? mshipApplied!.plan : null,
          membership_fee: membershipFee,
          member_event: enrollLabel,
          member_offer: memberDiscountOn && currentMember ? liveOffer(currentMember) || null : null,
          member_offer_amount: memberDiscountOn ? Math.round(memberEligible.amount * mshipApplied!.offerPct) / 100 : 0,
        }).eq('id', created.orderId)
        if (memberUpdate.error) console.warn('Could not save the membership details on the bill:', memberUpdate.error.message)
      }
      if (enroll) {
        try {
          const r = await unwrap(enrollFromBillingAction({ kind: enroll.kind, planId: enroll.planId, phone: customerPhone10, name: (customer.name || enroll.name).trim(), source: enroll.source }))
          membership.setData(d => applyResult(d, r))
          void attachMemberToOrderAction(created.orderId, r.member.memberNo)
          setSavedMembershipMsg(r.message ?? null)
          setSavedMembershipNote(`Membership: ${r.label} · ${r.member.memberNo}`)
          if (receiptMember) receiptMember = { ...receiptMember, eventNo: r.member.memberNo }
        } catch (e) {
          alert(`The bill was saved, but the membership could not be set up: ${e instanceof Error ? e.message : 'unknown error'}. You can do it from the Membership screen.`)
        }
      }
      // Loyalty: take the points used, give the points earned, mark gifts claimed (everything is re-checked from the saved bill)
      let receiptLoyalty: LoyaltyReceipt | null = null
      if (loyaltyMember?.customer) {
        const settled = await loyaltySettleAction({ orderId: created.orderId, phone: customerPhone10, pointsUsed: loyaltyPoints, voucherIds: claimedVouchers }, role ?? undefined).catch(() => null)
        const showSummary = !!settled && loyaltyMember.config.display.receiptSummary
        if (loyaltyDiscount > 0 || showSummary) {
          receiptLoyalty = {
            usedPoints: loyaltyPoints, discount: loyaltyDiscount,
            summary: settled && showSummary ? { prev: settled.balance - settled.earned + settled.used, earned: settled.earned, used: settled.used, balance: settled.balance } : null,
          }
        }
        if (settled && (settled.earned > 0 || settled.used > 0)) {
          setSavedLoyaltyNote(`${loyaltyMember.customer.name || 'Customer'}: earned ${settled.earned} points${settled.used > 0 ? ` · used ${settled.used}` : ''} · balance ${settled.balance}`)
        }
      }
      if (addedOffers.length > 0) {
        void recordOffersGivenAction(offerEntitled.filter(e => addedOffers.includes(e.key)).map(e => ({ offerId: e.key.replace(/^offer:/, ''), qty: e.qty })))
      }
      const createdInvoice: InvoiceSnap = {
        id: created.orderId,
        invoiceNo: created.invoiceNo,
        orderType: getOrderType(),
        date: billingDate.trim() ? new Date(billingDate).toISOString() : created.createdAt,
        items: [...items],
        subtotal,
        shipping: Number(shipping || 0),
        couponCode: appliedCoupon?.code,
        couponDiscount,
        manualDiscountAmount: manualDiscountForBill,
        manualDiscountType,
        manualDiscountValue: manualDiscountNumeric,
        gstAmount: totalGst,
        gstInclusiveRate: inclusiveRate,
        membershipFee,
        loyalty: receiptLoyalty,
        member: receiptMember,
        total,
        customerName: customer.name.trim() || 'Walk-in Customer',
        phone: normalizedPhone,
        address: customer.address.trim() || 'POS Counter',
        amountReceived: paymentType === 'split' ? total : cashReceivedNum,
        balanceReturned: paymentType === 'split' ? 0 : balanceToReturn,
        paymentMode: ordermode === 'online' ? 'Online' : `${paymentDisplayLabel(paymentType, splitAmounts)}${usedUpi ? ` · ${upiChannelLabel(upiViaValue)}` : ''}`,
        paymentMethod: paymentMode,
        gstOn: billGstEnabled && (totalGst > 0 || gstIncluded > 0),
        gstPercent: gstType === 'percent' ? Math.max(0, Number(gstInput) || 0) : 0,
        gstIncludedAmount: gstIncluded,
        remarks: remarks.trim() || undefined,
      }
      // remember the birthday for the Birthdays tab (does nothing if it was left blank)
      const [bYear, bMonth, bDay] = birthday.split('-').map(Number)
      if (bYear && bMonth && bDay && customer.name.trim()) {
        void birthdayService.saveCustomer({
          name: customer.name, phone: normalizedPhone, birth_day: bDay, birth_month: bMonth, birth_year: bYear,
        })
      }
      setInvoice(createdInvoice)
      setUpiVia('')
      setLinkSent(false)
      setPendingEnroll(null)
      setMshipApplied(null)
      setClaimedVouchers([])
      setAddedOffers([])
      setItems([])
      setCustomer({ name: '', phone: '', address: '' })
      setSplitInputs({ cash: '', card: '', qr: '' })
      setBirthday('')
      setKnownBirthday('')
      void fetchProducts()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to generate bill')
    } finally {
      setSaving(false)
    }
  }

  const cashReceivedNum = Number(cashReceived) || 0
  const balanceToReturn = cashReceivedNum > 0 && cashReceivedNum >= total ? cashReceivedNum - total : 0
  const splitAmounts: SplitAmounts = {
    cash: Number(splitInputs.cash) || 0,
    card: Number(splitInputs.card) || 0,
    qr: Number(splitInputs.qr) || 0,
  }
  const splitDiff = splitDifference(splitAmounts, total)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const isInsufficientPayment = cashReceived !== '' && cashReceivedNum > 0 && cashReceivedNum < total
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const change = cashReceived && Number(cashReceived) >= total
    ? Number(cashReceived) - total : null

  const sendPosWhatsApp = (inv: InvoiceSnap) => {
    const invoiceUrl = publicInvoiceUrl(inv.invoiceNo)
    const message = buildProfessionalWhatsAppMessage({
      customerName: inv.customerName,
      phone: inv.phone,
      invoiceNumber: inv.invoiceNo,
      invoiceUrl,
      paymentMode: inv.paymentMode || 'POS',
      items: inv.items.map((item) => ({
        name: item.name,
        qty: item.qty,
        unit: item.selectedUnit,
        unitType: item.unitType,
        rate: Number(item.basePrice) || 0,
        lineTotal: item.lineTotal,
      })),
      subtotal: inv.subtotal,
      couponDiscount: inv.couponDiscount,
      manualDiscountAmount: inv.manualDiscountAmount,
      shipping: inv.shipping,
      gstAmount: inv.gstAmount,
      total: inv.total,
    })
    forceUnlockScroll()
    window.location.href = toWhatsAppUrl(inv.phone || customer.phone || '', message)
  }

  const printReceipt = (inv: InvoiceSnap) => printInvoice({
    invoiceNo: inv.invoiceNo,
    date: inv.date,
    customerName: inv.customerName,
    phone: inv.phone,
    items: inv.items.map(item => ({ id: String(item.id), name: item.name, qty: item.qty, quantity: item.qty, unit: item.selectedUnit, unit_type: item.unitType, base_quantity: item.baseQuantity, base_price: Number(item.basePrice) || 0, line_total: item.lineTotal, price: item.price })),
    subtotal: inv.subtotal,
    shipping: inv.shipping,
    discountAmount: inv.couponDiscount,
    manualDiscountAmount: manualWithoutLoyalty(inv.manualDiscountAmount, inv.loyalty),
    gstAmount: inv.gstAmount,
    gstInclusiveRate: inv.gstInclusiveRate,
    paymentMode: inv.paymentMode,
    membershipFee: inv.membershipFee,
    loyalty: inv.loyalty,
    member: inv.member,
    remarks: inv.remarks,
    total: inv.total,
  })

  // ══ INVOICE SCREEN ════════════════════════════════════════════════════
  let invoiceView: ReactNode = null
  if (invoice) {
    const invoiceItems = invoice.items.map(item => ({
      id: String(item.id),
      name: item.name,
      nameTa: item.nameTa,
      qty: item.qty,
      quantity: item.qty,
      unit: item.selectedUnit,
      unit_type: item.unitType,
      base_quantity: item.baseQuantity,
      base_price: Number(item.basePrice) || 0,
      line_total: item.lineTotal,
      price: item.price,
      offerPrice: item.offerPrice ?? undefined,
    }))

    invoiceView = (
      <div className="print:bg-white print:min-h-0 print:h-auto print:m-0 print:p-0 print:overflow-visible">
        {/* Screen UI: Bill Generated modal over the billing screen */}
        <div className="fixed inset-0 z-[390] flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-sm print:hidden">
        <div className="flex flex-col gap-4 w-full max-w-[640px] min-w-0 bg-white rounded-2xl shadow-2xl p-4 sm:p-5 max-h-[94dvh] overflow-y-auto">
          {/* Header Bar */}
          <div className="flex justify-between items-center pb-2 border-b border-black/10">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-black text-black tracking-tight">{l('Bill Generated', 'பில் உருவாக்கப்பட்டது')}</h1>
                <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded ${invoice.gstOn ? 'bg-accent/10 text-accent-dark' : 'bg-black/5 text-gray-900'}`}>
                  {invoice.gstOn ? 'GST' : 'Non-GST'}
                </span>
              </div>
              <p className="text-sm font-mono font-black tracking-wider text-accent-dark mt-0.5">#{formatInvoiceNo(invoice.invoiceNo)}</p>
              <p className="text-[11px] font-semibold text-gray-500 mt-0.5">
                {invoice.customerName || 'Walk-in Customer'}{invoice.phone ? ` · ${formatPhone(invoice.phone)}` : ''} · {new Date(invoice.date).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
              </p>
            </div>
            <button onClick={clearAll} aria-label="Close"
              className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-accent-dark hover:border-accent-dark hover:text-white transition-colors cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Payment Receipt Card */}
          {(() => {
            const row = (label: string, value: string, cls = '') => (
              <div key={label} className="flex justify-between items-center text-xs">
                <span className="font-semibold text-gray-600">{label}</span>
                <span className={`font-bold text-black ${cls}`}>{value}</span>
              </div>
            )
            const manual = manualWithoutLoyalty(invoice.manualDiscountAmount || 0, invoice.loyalty)
            const loyaltyOff = Math.max(0, (invoice.manualDiscountAmount || 0) - manual)
            const afterDiscount = Math.max(0, invoice.subtotal - (invoice.couponDiscount || 0) - (invoice.manualDiscountAmount || 0))
            const rate = invoice.gstInclusiveRate || invoice.gstPercent || 0
            const inclusive = (invoice.gstInclusiveRate || 0) > 0
            const gst = inclusive ? (invoice.gstIncludedAmount || 0) : (invoice.gstAmount || 0)
            const taxable = inclusive ? afterDiscount - gst : afterDiscount
            const paid = invoice.amountReceived || 0
            const mode = String(invoice.paymentMode || 'POS')
            return (
              <div className="bg-white rounded-xl p-4 sm:p-5 border border-black/10 shadow-sm space-y-3">
                <div className="text-[10px] font-extrabold text-gray-400 uppercase tracking-widest border-b border-gray-100 pb-2 flex justify-between items-center">
                  <span>Payment Receipt</span>
                  <span className="text-[9px] font-black text-accent-dark bg-black/5 px-2 py-0.5 rounded uppercase">{mode}</span>
                </div>
                <div className="space-y-1.5 pb-2 border-b border-dashed border-gray-200">
                  {row('Subtotal', formatCurrency(invoice.subtotal))}
                  {manual > 0 && row(`Manual Discount${invoice.manualDiscountType === 'percent' && invoice.manualDiscountValue > 0 ? ` (${invoice.manualDiscountValue}%)` : ''}`, `-${formatCurrency(manual)}`, 'text-accent-dark')}
                  {loyaltyOff > 0 && row('Loyalty Points', `-${formatCurrency(loyaltyOff)}`, 'text-accent-dark')}
                  {(invoice.couponDiscount || 0) > 0 && row(`Coupon${invoice.couponCode ? ` (${invoice.couponCode})` : ''}`, `-${formatCurrency(invoice.couponDiscount)}`, 'text-accent-dark')}
                  {gst > 0 ? (
                    <>
                      {row(inclusive ? 'Taxable Amount' : 'Taxable Amount (before GST)', formatCurrency(taxable))}
                      {rate > 0 ? (
                        <>
                          {row(`GST @ ${rate}% (${inclusive ? 'included' : 'added'})`, formatCurrency(gst))}
                          {row(`CGST @ ${rate / 2}%`, formatCurrency(gst / 2))}
                          {row(`SGST @ ${rate / 2}%`, formatCurrency(gst / 2))}
                        </>
                      ) : row('GST', formatCurrency(gst))}
                    </>
                  ) : row('GST', 'Non-GST bill')}
                  {(invoice.membershipFee || 0) > 0 && row('Membership Fee', formatCurrency(invoice.membershipFee || 0))}
                  {invoice.shipping > 0 && row('Delivery', formatCurrency(invoice.shipping))}
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="font-semibold text-gray-600">{l('Grand Total', 'மொத்த தொகை')}</span>
                  <span className="text-xl font-black text-black tabular-nums">{formatCurrency(invoice.total)}</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="font-semibold text-gray-600">{l('Amount Received', 'பெற்ற தொகை')}</span>
                  <span className="text-sm font-black text-emerald-600 tabular-nums">{formatCurrency(paid)}</span>
                </div>
                <div className="bg-[#F4F4F5] border border-[#E4E4E7] rounded-lg p-3 sm:p-3.5 flex justify-between items-center mt-1">
                  <span className="text-xs font-bold text-[#7C5A52]">{l('Change Returned', 'திரும்பிய பணம்')}</span>
                  <span className="text-base sm:text-lg font-black text-[#7C5A52] tabular-nums">{formatCurrency(Math.max(0, invoice.balanceReturned || 0))}</span>
                </div>
              </div>
            )
          })()}

          {/* Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button onClick={() => printReceipt(invoice)} className="bg-white border border-gray-300 hover:bg-gray-50 text-black h-11 px-3 rounded-xl font-black text-[10px] uppercase tracking-wider whitespace-nowrap flex items-center justify-center gap-1.5 transition-colors cursor-pointer">
              <Printer className="w-3.5 h-3.5 text-accent-dark" /> {l('Print Receipt', 'ரசீது அச்சிடு')}
            </button>
            <button onClick={() => sendPosWhatsApp(invoice)} className="bg-[#10B981] hover:bg-[#059669] text-white shadow-sm h-11 px-3 rounded-xl font-black text-[10px] uppercase tracking-wider whitespace-nowrap flex items-center justify-center gap-1.5 transition-colors cursor-pointer">
              <WhatsAppIcon className="w-3.5 h-3.5" /> WhatsApp Invoice
            </button>
            <button onClick={clearAll} className="bg-accent-dark hover:brightness-90 text-white shadow-sm h-11 px-3 rounded-xl font-black text-[10px] uppercase tracking-wider whitespace-nowrap flex items-center justify-center gap-1.5 transition-colors cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> New Sale
            </button>
          </div>

          {(savedMembershipNote || savedMembershipMsg || savedLoyaltyNote) && (
            <div className="space-y-2">
              {savedLoyaltyNote && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">⭐ {savedLoyaltyNote}</div>}
              {savedMembershipNote && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{savedMembershipNote}</div>}
              {savedMembershipMsg && (
                <button
                  type="button"
                  onClick={() => {
                    const msg = savedMembershipMsg
                    const w = window.open(waLink(msg.phone, msg.text), '_blank', 'noopener,noreferrer')
                    void unwrap(markMessageAction(msg.id, w ? 'sent' : 'failed')).catch(() => {})
                    membership.setData(d => ({ ...d, messages: d.messages.map(x => (x.id === msg.id ? { ...x, status: w ? 'sent' : 'failed' } : x)) }))
                    setSavedMembershipMsg(null)
                  }}
                  className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-green-500 px-4 py-2.5 text-xs font-black uppercase tracking-wide text-white hover:bg-green-600"
                >
                  <MessageCircle size={15} /> Send the membership message on WhatsApp
                </button>
              )}
            </div>
          )}

          {invoice.remarks && (
            <div className="bg-white rounded-xl px-4 py-3 sm:px-5 border border-black/10 shadow-sm">
              <div className="text-[10px] font-extrabold text-gray-400 uppercase tracking-widest">Remarks</div>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm font-semibold text-black">{invoice.remarks}</p>
            </div>
          )}

          {/* Items summary */}
          <div className="bg-white rounded-xl p-4 sm:p-5 border border-black/10 shadow-sm space-y-3">
            <div className="text-[10px] font-extrabold text-gray-400 uppercase tracking-widest border-b border-gray-100 pb-2">{l('Items Sold', 'விற்ற பொருட்கள்')}</div>
            <div className="space-y-1.5">
              {invoice.items.map(item => (
                <div key={item.id} className="flex justify-between text-sm">
                  <span className="text-textMain">{item.name} × {formatQuantityDisplay(item.qty, item.selectedUnit, item.unitType)}</span>
                  <span className="font-bold">{formatCurrency(item.lineTotal)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
        </div>

        {/* Print view — full A4 invoice */}
        <div className="hidden print:block print:m-0 print:p-0 print:h-auto print:min-h-0 print:overflow-visible">
          <Invoice
            invoiceNo={invoice.invoiceNo}
            date={invoice.date}
            customerName={invoice.customerName}
            phone={invoice.phone}
            address={invoice.address}
            items={invoiceItems}
            subtotal={invoice.subtotal}
            shipping={invoice.shipping}
            total={invoice.total}
            status="Completed"
            discountAmount={invoice.couponDiscount || 0}
            manualDiscountAmount={manualWithoutLoyalty(invoice.manualDiscountAmount || 0, invoice.loyalty)}
            gstAmount={invoice.gstAmount || 0}
            gstInclusiveRate={invoice.gstInclusiveRate}
            membershipFee={invoice.membershipFee || 0}
            loyalty={invoice.loyalty}
            member={invoice.member}
            couponCode={invoice.couponCode}
            remarks={invoice.remarks}
          />
        </div>
      </div>
    )
  }

  // Offline / Online switch: in the dashboard's top bar on big screens (like Mr. Black), in this header otherwise.
  const orderModeToggle = (extra: string) => (
    <div className={`flex items-center justify-center bg-white/60 border border-black/10 rounded-full p-1 shadow-sm ${extra}`}>
      <button
        type="button"
        onClick={() => setOrdermode('offline')}
        className={`flex items-center justify-center gap-2 px-4 py-1.5 min-h-[34px] rounded-full text-[10px] font-bold tracking-wider transition-all uppercase cursor-pointer ${ordermode === 'offline' ? 'bg-accent-dark text-white shadow-sm' : 'text-black'}`}
      >
        <span className="w-2 h-2 rounded-full bg-white" /> Offline (POS)
      </button>
      <button
        type="button"
        onClick={() => setOrdermode('online')}
        className={`flex items-center justify-center gap-2 px-4 py-1.5 min-h-[34px] rounded-full text-[10px] font-bold tracking-wider transition-all uppercase cursor-pointer ${ordermode === 'online' ? 'bg-[#00A86B] text-white shadow-sm' : 'text-black'}`}
      >
        <span className="w-2 h-2 rounded-full bg-[#00A86B]" /> Online Order
      </button>
    </div>
  )

  // ══ MAIN POS SCREEN ══════════════════════════════════════════════════
  return (
    <>
    {invoiceView}
    {topbarSlot && createPortal(orderModeToggle(''), topbarSlot)}
    <div data-embedded={embeddedMode} data-panel={mobilePanelView} className="flex flex-col h-full bg-white print:hidden overflow-y-auto overflow-x-hidden hide-scrollbar">
      {/* Header */}
      <div className="py-2 shrink-0 flex flex-col gap-3 min-[480px]:flex-row min-[480px]:items-center min-[480px]:justify-between mx-3 sm:mx-4 md:mx-6 border-b border-black/10 mb-6">
        <div className="min-w-0">
          <h2 className="text-[22px] sm:text-[28px] md:text-3xl font-black tracking-tight text-[#111111] flex items-center gap-2.5 leading-tight">
            <span className="inline-block w-1.5 h-8 bg-accent-dark rounded-full shrink-0" />
            POS Billing Panel
          </h2>
          <p className="text-xs sm:text-sm text-gray-500 font-medium ml-4 mt-1 pr-2 leading-snug">Quick Invoice generator & database synced checkout</p>
        </div>

        {/* Online/Offline Toggle & Logout */}
        <div className="flex gap-2 w-full min-[480px]:w-auto">
          {orderModeToggle(`flex-1 min-[480px]:flex-none ${topbarSlot ? 'lg:hidden' : ''}`)}
          {!embeddedMode && (
            <>
              <button
                onClick={() => navigate('/dashboard')}
                className="flex items-center justify-center min-h-[38px] sm:min-h-[42px] px-3 sm:px-4 rounded-xl bg-accent-dark text-white hover:brightness-90 transition-colors text-[11px] font-black tracking-wider uppercase"
              >
                Dashboard
              </button>
              <button
                onClick={() => { logout(); navigate('/admin-login', { replace: true }) }}
                title="Logout"
                className="flex items-center justify-center min-h-[38px] sm:min-h-[42px] px-3 rounded-xl border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 transition-colors"
              >
                <Power size={16} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Content Split */}
      <div className="flex flex-col lg:flex-row gap-6 lg:gap-8 px-3 sm:px-4 md:px-6 pb-6 w-full max-w-[1400px] mx-auto">

        {/* LEFT COLUMN (approx 68%) */}
        <div className="w-full lg:w-[60%] xl:w-[65%] flex flex-col gap-6 min-w-0 max-w-full">

          {/* Customer Details Card */}
          <div className="bg-white rounded-xl border border-black/10 shadow-sm p-4 sm:p-6 shrink-0 min-w-0 max-w-full">
            <h3 className="text-base font-black tracking-tight text-black flex items-center gap-3 mb-6">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-accent"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
              Customer Details
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-x-6 gap-y-5 min-w-0">
              <div className="min-w-0 relative">
                <label className="block text-[10px] font-bold text-black uppercase tracking-[0.15em] mb-2">Customer Name</label>
                <input
                  type="text"
                  value={customer.name}
                  onChange={e => { setCustomer({...customer, name: e.target.value}); runSuggest('name', e.target.value) }}
                  onFocus={() => runSuggest('name', customer.name)}
                  onBlur={() => window.setTimeout(() => setSuggestField(f => (f === 'name' ? null : f)), 180)}
                  name="clad-customer-lookup-name" autoComplete="nope" data-lpignore="true" data-form-type="other"
                  placeholder="Enter name"
                  className="w-full min-w-0 max-w-full box-border h-11 px-4 bg-white border border-black/10 rounded-lg shadow-sm focus:outline-none focus:border-accent text-sm font-semibold text-black placeholder:text-gray-400 placeholder:font-normal"
                />
                {suggestionList('name')}
              </div>
              <div className="min-w-0 relative">
                <label className="block text-[10px] font-bold text-black uppercase tracking-[0.15em] mb-2">Mobile Number (WhatsApp)</label>
                <input
                  type="text"
                  value={customer.phone}
                  onChange={e => { setCustomer({...customer, phone: e.target.value}); runSuggest('phone', e.target.value) }}
                  onFocus={() => runSuggest('phone', customer.phone)}
                  onBlur={() => window.setTimeout(() => setSuggestField(f => (f === 'phone' ? null : f)), 180)}
                  name="clad-customer-lookup-phone" autoComplete="nope" data-lpignore="true" data-form-type="other"
                  placeholder="Enter WhatsApp number"
                  aria-invalid={!!customer.phone && !normalizePhone(customer.phone)}
                  className="aria-[invalid=true]:!border-red-400 aria-[invalid=true]:!bg-red-50 w-full min-w-0 max-w-full box-border h-11 px-4 bg-white border border-black/10 rounded-lg shadow-sm focus:outline-none focus:border-accent text-sm font-semibold text-black placeholder:text-gray-400 placeholder:font-normal"
                />
                {suggestionList('phone')}
                {autofilledPhone && normalizePhone(customer.phone || '') === autofilledPhone && (
                  <p className="mt-1 text-[10px] font-bold text-emerald-700">Returning customer: details filled in from their last bill.</p>
                )}
              </div>
              <div className="min-w-0">
                <label className="block text-[10px] font-bold text-black uppercase tracking-[0.15em] mb-2">Birthday (optional)</label>
                <input
                  type="date"
                  value={birthday}
                  max={new Date().toISOString().slice(0, 10)}
                  onChange={e => setBirthday(e.target.value)}
                  className="w-full min-w-0 max-w-full box-border h-11 px-4 bg-white border border-black/10 rounded-lg shadow-sm focus:outline-none focus:border-accent text-sm font-semibold text-black"
                />
                {knownBirthday && !birthday && (
                  <p className="mt-1 text-[10px] font-bold text-gray-500">Birthday saved: {knownBirthday} (add the year here to complete it)</p>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-[10px] font-bold text-black uppercase tracking-[0.15em] mb-2">Billing Date (Optional)</label>
                  {billingDate && (
                    <button
                      type="button"
                      onClick={() => setBillingDate('')}
                      className="text-[10px] font-bold text-red-600 hover:text-red-700 bg-red-50 hover:bg-red-100 px-2 py-0.5 rounded transition-colors"
                    >
                      Reset to Now
                    </button>
                  )}
                </div>
                <input
                  id="pos-billing-date"
                  type="datetime-local"
                  value={billingDate}
                  onChange={e => setBillingDate(e.target.value)}
                  className="block w-full min-w-0 max-w-full box-border h-11 px-4 bg-white border border-black/10 rounded-lg shadow-sm focus:outline-none focus:border-accent text-sm font-semibold text-black"
                  style={{ maxWidth: '100%', boxSizing: 'border-box' }}
                />
                <p className="mt-1 text-[10px] text-gray-400 font-medium">Leave blank to use today's date &amp; time</p>
              </div>
              <div className="min-w-0 md:col-span-2">
                <label htmlFor="pos-remarks" className="block text-[10px] font-bold text-black uppercase tracking-[0.15em] mb-2">Remarks (optional)</label>
                <textarea
                  id="pos-remarks"
                  value={remarks}
                  onChange={e => setRemarks(e.target.value)}
                  rows={2}
                  maxLength={300}
                  placeholder="Notes for this bill: alteration details, delivery note…"
                  className="block w-full min-w-0 max-w-full box-border h-11 min-h-11 resize-y px-4 py-2.5 bg-white border border-black/10 rounded-lg shadow-sm focus:outline-none focus:border-accent text-sm font-semibold text-black placeholder:text-gray-400 placeholder:font-normal"
                />
                <p className="mt-1 text-[10px] text-gray-400 font-medium">Printed on the invoice and kept with the bill</p>
              </div>
            </div>
              {membershipOn(programs) && (
              <MembershipBillingBox
                phone={customerPhone10}
                name={customer.name}
                members={membership.data.members}
                plans={membership.data.plans}
                basis={membership.data.settings.basis}
                countCurrent={membership.data.settings.countCurrentBill}
                eligibleAmount={memberEligible.amount}
                restricted={memberEligible.restricted}
                bills={membership.bills}
                billSubtotal={subtotal}
                billDiscount={couponDiscount + manualDiscountAmount}
                applied={memberDiscountOn}
                pending={pendingEnroll}
                onPending={setPendingEnroll}
                onApply={(m, d) => {
                  const slot = slotFor(d)
                  setManualDiscountType(slot.type)
                  setManualDiscountValue(String(slot.value))
                  setAppliedCoupon(null)
                  setCouponInput('')
                  setMshipRemoved(null)
                  setMshipApplied({ memberNo: m.memberNo, plan: m.planName, pct: d.total, offerPct: d.offerPct, fixed: slot.type === 'flat' ? slot.value : undefined, phone: m.phone })
                }}
                onRemove={() => {
                  setManualDiscountValue('')
                  setMshipApplied(null)
                  setMshipRemoved(customerPhone10)
                }}
                onRegistered={r => membership.setData(d => applyResult(d, r))}
              />
              )}

          </div>

          {/* Order Items Card */}
          <div className="bg-white rounded-xl border border-black/10 shadow-sm flex-1 flex flex-col min-h-[400px]">
            {/* Card Header & Barcode Scanner */}
            <div className="flex flex-col">
              <div className="flex-shrink-0 flex flex-col min-[1500px]:flex-row justify-between items-start min-[1500px]:items-center px-4 sm:px-6 pt-4 sm:pt-6 pb-2 gap-3">
                <h3 className="text-base font-black tracking-tight text-black flex items-center gap-3 shrink-0">
                  <Receipt size={16} className="text-accent-dark" />
                  Order Items
                </h3>
                <div className="flex flex-wrap min-[1500px]:flex-nowrap gap-2 w-full min-[1500px]:w-auto justify-start min-[1500px]:justify-end">
                  <button type="button" onClick={clearAll}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-[10px] font-bold uppercase tracking-wider rounded-lg border transition-colors shrink-0 cursor-pointer border-black/10 bg-white text-black">
                    <Trash2 className="w-3.5 h-3.5" /> Clear Order
                  </button>
                  {role === 'admin' && (
                    <button type="button" onClick={() => setAddToCatalogOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-[10px] font-bold uppercase tracking-wider rounded-lg border transition-colors shrink-0 cursor-pointer border-black/10 bg-white text-black hover:border-accent">
                      <PackagePlus className="w-3.5 h-3.5 text-accent" /> Add To Catalog
                    </button>
                  )}
                  <button type="button" onClick={() => setShowDraft(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-[10px] font-bold uppercase tracking-wider rounded-lg border transition-colors shrink-0 cursor-pointer border-accent/30 bg-accent/5 text-accent-dark hover:bg-accent/10">
                    <Plus className="w-3.5 h-3.5" /> Add Custom Item
                  </button>
                </div>
              </div>

              {/* Barcode Scanner Bar */}
              <div className="w-full px-4 sm:px-6 pt-2">
                {/* Inside Dashboard, its global scanner hook already handles hardware scans */}
                <BarcodeScannerInput onItemScanned={handleScannedItem} listenForHardwareScanner={!embeddedMode} />
              </div>
            </div>

            {/* Table Header */}
            <div className="hidden md:grid grid-cols-[1fr_100px_120px_40px] gap-3 mx-4 sm:mx-6 mt-4 mb-2 pl-2 pb-3 border-b border-black/10">
              <span className="text-[9px] font-black text-black uppercase tracking-[0.15em]">Item Name / Description</span>
              <span className="text-[9px] font-black text-black uppercase tracking-[0.15em] text-center">Price (₹)</span>
              <span className="text-[9px] font-black text-black uppercase tracking-[0.15em] text-center">Qty</span>
              <span></span>
            </div>

            {/* Table Body */}
            <div className="flex-1 px-4 sm:px-6 pt-3 pb-4 sm:pb-6 space-y-3 md:space-y-2">
              {items.map(item => (
                <div key={item.id}>
                  <div className="md:hidden bg-white border border-black/10 rounded-2xl p-3.5 shadow-sm hover:border-accent/50 transition-all space-y-3">
                    {/* Header Row: Product Name + Trash Delete */}
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        {item.source === 'manual' ? (
                          <input
                            type="text"
                            value={item.name}
                            onChange={e => updateItem(item.id, 'name', e.target.value)}
                            placeholder="Enter item name..."
                            className="w-full px-3 py-1.5 bg-[#FCFCFC] border border-black/10 rounded-xl text-xs sm:text-[13px] font-semibold text-[#111111] placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:border-accent"
                          />
                        ) : (
                          <div>
                            <h4 className="text-[14px] font-bold text-[#111111] leading-snug break-words">
                              {item.name}
                            </h4>
                            {item.variantName && (
                              <span className="inline-block mt-0.5 text-[10.5px] font-semibold text-accent-dark bg-accent/10 border border-black/10 px-1.5 py-0.5 rounded">
                                {item.variantName}
                              </span>
                            )}
                          </div>
                        )}
                        {/* Clickable Unit Price Pill Badge */}
                        <div className="mt-1.5 flex items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FBF9F4] border border-black/10 focus-within:border-accent text-[12px] text-[#374151] transition-all">
                            <span className="text-gray-500 font-medium">Rate: ₹</span>
                            <input type="number" min="0" inputMode="decimal" onWheel={e => (e.target as HTMLInputElement).blur()}
                              value={item.basePrice || ''} placeholder="0"
                              onChange={e => updateItem(item.id, 'basePrice', e.target.value)}
                              onFocus={e => e.target.select()}
                              className="w-16 bg-transparent font-bold text-[#111111] focus:outline-none placeholder:text-black/40" />
                          </label>
                        </div>
                      </div>

                      {/* Delete Button */}
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        className="w-9 h-9 flex items-center justify-center rounded-xl border border-black/10 text-gray-400 hover:text-red-500 hover:bg-red-50 hover:border-red-200 transition-colors shrink-0 active:scale-95"
                        aria-label={`Delete ${item.name}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>

                    {/* Bottom Row: Quantity Stepper & Line Total */}
                    <div className="flex items-center justify-between gap-3 pt-2.5 border-t border-black/5">
                      {/* Quantity Stepper */}
                      <div className="inline-flex items-center bg-[#FCFCFC] border border-black/10 rounded-xl p-1">
                        <button
                          type="button"
                          onClick={() => bumpQty(item.id, -1)}
                          className="w-8 h-8 rounded-lg bg-white border border-black/10 hover:bg-gray-100 text-gray-700 font-bold flex items-center justify-center text-[18px] shadow-sm active:scale-90 transition-all cursor-pointer"
                          aria-label="Decrease quantity"
                        >
                          −
                        </button>
                        <span className="w-10 text-center text-[15px] font-black text-[#111111]">
                          {item.qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => bumpQty(item.id, 1)}
                          className="w-8 h-8 rounded-lg bg-white border border-black/10 hover:bg-gray-100 text-gray-700 font-bold flex items-center justify-center text-[18px] shadow-sm active:scale-90 transition-all cursor-pointer"
                          aria-label="Increase quantity"
                        >
                          +
                        </button>
                      </div>

                      {/* Line Total */}
                      <div className="text-right">
                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">Total</span>
                        <span className="text-[17px] font-black text-[#0A0A0A] leading-tight block">
                          {formatCurrency(item.lineTotal)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="hidden md:grid grid-cols-[1fr_100px_120px_40px] items-center gap-3 p-2 bg-white border border-black/10 rounded-xl hover:border-accent/50 transition-colors">
                    {/* Item Name */}
                    <div className="relative min-w-0 flex items-center gap-2">
                      {item.source === 'manual' ? (
                        <>
                          <input
                            ref={focusIfNew(item.id)}
                            type="text"
                            value={item.name}
                            onChange={e => updateItem(item.id, 'name', e.target.value)}
                            placeholder="Type custom item name..."
                            className="flex-1 h-9 bg-white border border-black/10 focus:border-accent rounded-lg px-3 text-xs font-semibold text-black focus:outline-none transition-colors placeholder:text-black/40 placeholder:font-medium min-w-0"
                          />
                          <button type="button" data-catalog-toggle onClick={() => toggleCatalog(item.id)} className="inline-flex h-9 items-center justify-center gap-1.5 border border-accent/30 bg-accent/5 text-accent-dark hover:bg-accent/10 px-3 rounded-lg text-[10px] font-bold uppercase tracking-wider shrink-0 cursor-pointer">
                            <List className="w-3.5 h-3.5" /> Catalog
                          </button>
                          {catalogDropdown(item.id)}
                        </>
                      ) : (
                        <div className="px-3 py-2 w-full border border-transparent flex items-center gap-2 min-w-0">
                          <span className="text-[13px] font-bold text-[#111111] whitespace-normal [overflow-wrap:anywhere] [word-break:break-word]">{item.name} {item.variantName ? `- ${item.variantName}` : ''}</span>
                        </div>
                      )}
                      {item.source !== 'manual' && (
                        <span className="hidden sm:inline-flex px-2 py-0.5 rounded border border-accent/30 text-accent-dark text-[9px] font-black tracking-wider uppercase shrink-0 bg-accent/10">
                          CATALOG
                        </span>
                      )}
                    </div>

                    {/* Price */}
                    <div className="flex items-center justify-end px-2 py-1 text-right">
                      {item.source === 'manual' ? (
                        <input type="number" min="0" onWheel={e => (e.target as HTMLInputElement).blur()}
                          value={item.basePrice || ''} placeholder="0"
                          onChange={e => updateItem(item.id, 'basePrice', e.target.value)}
                          className="w-full text-center h-9 bg-white border border-black/10 focus:border-accent rounded-lg px-3 text-xs font-semibold text-black focus:outline-none transition-colors placeholder:text-black/40 placeholder:font-medium min-w-0" />
                      ) : (
                      <div className="relative w-full">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-black/40 pointer-events-none">₹</span>
                        <input type="number" min="0" onWheel={e => (e.target as HTMLInputElement).blur()}
                          value={item.basePrice || ''} placeholder="0" title="Edit price"
                          onChange={e => updateItem(item.id, 'basePrice', e.target.value)}
                          onFocus={e => e.target.select()}
                          className="w-full text-center h-9 bg-white border border-black/10 hover:border-accent/50 focus:border-accent rounded-lg pl-5 pr-2 text-xs font-semibold text-black focus:outline-none transition-colors placeholder:text-black/40 placeholder:font-medium min-w-0" />
                      </div>
                      )}
                    </div>

                    {/* Quantity Controls */}
                    <div className="flex items-center justify-between border border-black/10 rounded-lg px-2 py-1 bg-white">
                      <button
                        onClick={() => bumpQty(item.id, -1)}
                        className="w-6 h-6 rounded-md hover:bg-black/[0.03] flex items-center justify-center text-[#374151] font-bold"
                      >-</button>
                      <span className="text-[13px] font-black text-[#111111] min-w-[20px] text-center">{item.qty}</span>
                      <button
                        onClick={() => bumpQty(item.id, 1)}
                        className="w-6 h-6 rounded-md hover:bg-black/[0.03] flex items-center justify-center text-[#374151] font-bold"
                      >+</button>
                    </div>

                    {/* Delete */}
                    <button
                      onClick={() => removeItem(item.id)}
                      className="w-9 h-9 flex items-center justify-center rounded-lg border border-black/10 text-[#374151] hover:bg-red-50 hover:text-red-500 hover:border-red-200 transition-colors"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}

              {/* The blank row: type a custom item, or pick one from the catalog (as in Mr. Black / Thennadu) */}
              {(items.length === 0 || showDraft) && (
                <div key={draftId} className="grid grid-cols-1 md:grid-cols-[1fr_100px_120px_40px] items-center gap-2 md:gap-3 p-2 bg-white border border-dashed border-black/15 rounded-xl">
                  <div className="relative min-w-0 flex items-center gap-2">
                    <input
                      type="text" value="" autoFocus={showDraft}
                      onChange={e => fillDraft({ name: e.target.value })}
                      placeholder="Type custom item name..."
                      className="flex-1 h-9 bg-white border border-black/10 focus:border-accent rounded-lg px-3 text-xs font-semibold text-black focus:outline-none transition-colors placeholder:text-black/40 placeholder:font-medium min-w-0"
                    />
                    <button type="button" data-catalog-toggle onClick={() => toggleCatalog(null)} className="inline-flex h-9 items-center justify-center gap-1.5 border border-accent/30 bg-accent/5 text-accent-dark hover:bg-accent/10 px-3 rounded-lg text-[10px] font-bold uppercase tracking-wider shrink-0 cursor-pointer">
                      <List className="w-3.5 h-3.5" /> Catalog
                    </button>
                    {catalogDropdown(null)}
                  </div>
                  <div className="grid grid-cols-[1fr_120px_40px] md:contents gap-2">
                    <input type="number" min="0" value="" placeholder="0" onWheel={e => (e.target as HTMLInputElement).blur()}
                      onChange={e => fillDraft({ price: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-full text-center h-9 bg-white border border-black/10 focus:border-accent rounded-lg px-3 text-xs font-semibold text-black focus:outline-none transition-colors placeholder:text-black/40 placeholder:font-medium min-w-0" />
                    <div className="flex items-center justify-between border border-black/10 rounded-lg px-2 py-1 bg-white opacity-60">
                      <span className="w-6 h-6 flex items-center justify-center text-[#374151] font-bold">-</span>
                      <span className="text-[13px] font-black text-[#111111] min-w-[20px] text-center">1</span>
                      <span className="w-6 h-6 flex items-center justify-center text-[#374151] font-bold">+</span>
                    </div>
                    <button type="button" onClick={() => setShowDraft(false)} disabled={items.length === 0} title="Remove this row"
                      className="w-9 h-9 flex items-center justify-center rounded-lg border border-black/10 text-[#374151] hover:bg-red-50 hover:text-red-500 hover:border-red-200 transition-colors disabled:opacity-40 cursor-pointer">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN */}
        <div className="w-full lg:w-[40%] xl:w-[35%] shrink-0 lg:sticky lg:top-4 lg:self-start">
          <div className="flex flex-col overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">

            {/* Header */}
            <div className="flex items-center justify-between p-4 sm:px-6 sm:pt-6 sm:pb-4 border-b border-black/10">
              <h3 className="text-base font-black tracking-tight text-black flex items-center gap-3">
                <ShoppingBag size={16} className="text-accent" />
                Current Order
              </h3>
              <span className={`px-3 py-1 rounded-full border border-black/10 bg-white text-[9px] font-bold uppercase flex items-center gap-2 ${ordermode === 'online' ? 'text-emerald-600' : 'text-accent-dark'}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${ordermode === 'online' ? 'bg-emerald-600' : 'bg-accent-dark'}`} />
                {ordermode} (POS)
              </span>
            </div>

            {/* Content body */}
            <div className="p-4 sm:p-6 space-y-4">

              {/* Info Table */}
              <div className="rounded-xl border border-black/10 p-4 space-y-2.5 text-xs">
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-black">SOURCE</span>
                  <span className="px-2 py-0.5 rounded border border-accent-dark bg-accent-dark/10 text-accent-dark text-[9px] font-bold tracking-widest uppercase">{ordermode}</span>
                </div>
                <div className="flex justify-between items-center gap-3">
                  <span className="font-semibold text-black">CUSTOMER</span>
                  <span className="font-bold text-black truncate">{customer.name || 'Walk-in Customer'}</span>
                </div>
                <div className="flex justify-between items-center gap-3">
                  <span className="font-semibold text-black">PHONE</span>
                  <span className={`font-bold ${customer.phone && !normalizePhone(customer.phone) ? 'text-red-600' : 'text-black'}`}>{customer.phone || '—'}</span>
                </div>
                <div className="border-t border-black/10 pt-2.5">
                  {items.length === 0 ? (
                    <p className="py-1 text-center text-[10px] font-semibold italic text-black">No items added yet</p>
                  ) : (
                    <div className="max-h-24 overflow-y-auto space-y-1.5 pr-1">
                      {items.map(item => (
                        <div key={item.id} className="flex justify-between gap-2 text-[10px] font-semibold text-black">
                          <span className="min-w-0 [overflow-wrap:anywhere]">{item.qty}x {item.name}</span>
                          <span className="shrink-0 font-bold text-accent-dark">{formatCurrency(item.lineTotal)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Discount */}
              <div>
                <label className="block text-[10px] font-black text-[#374151] tracking-wider uppercase mb-1">Manual Discount</label>
                <div className="flex gap-2">
                  <div className="relative shrink-0">
                    <select
                      value={manualDiscountType}
                      onChange={e => setManualDiscountType(e.target.value as 'flat'|'percent')}
                      className="appearance-none h-9 bg-white border border-black/10 rounded-xl pl-2 pr-7 text-[12px] font-black text-[#111111] focus:outline-none focus:border-accent"
                    >
                      <option value="flat">₹</option>
                      <option value="percent">%</option>
                    </select>
                    <ChevronDown size={12} className="absolute right-2 top-1/2 -translate-y-1/2 text-[#374151] pointer-events-none" />
                  </div>
                  <input
                    type="number" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                    value={manualDiscountValue}
                    onChange={e => setManualDiscountValue(e.target.value)}
                    placeholder="0"
                    className="w-full h-9 px-3 bg-white border border-black/10 rounded-xl text-[12px] font-black text-[#111111] text-right focus:outline-none focus:border-accent"
                  />
                </div>
              </div>

              {/* Coupon Code */}
              <div>
                <label className="block text-[10px] font-black text-[#374151] tracking-wider uppercase mb-1">Coupon Code</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={couponInput}
                    onChange={e => {
                      const val = e.target.value.toUpperCase()
                      setCouponInput(val)
                      if (availableCoupons.some(c => c.code.toUpperCase() === val)) {
                        void applyCoupon(val)
                      }
                    }}
                    placeholder="Enter code"
                    disabled={appliedCoupon !== null}
                    list="pos-coupons"
                    className="w-full h-9 px-3 bg-white border border-black/10 rounded-xl text-xs font-semibold text-[#111111] placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:border-accent uppercase disabled:bg-gray-100"
                  />
                  <datalist id="pos-coupons">
                    {availableCoupons.map(c => (
                      <option key={c.code} value={c.code} />
                    ))}
                  </datalist>
                  {appliedCoupon ? (
                    <button
                      onClick={removeCoupon}
                      className="h-9 px-3 bg-red-100 text-red-600 hover:bg-red-200 rounded-xl text-[11px] font-black transition-colors shrink-0"
                    >
                      Remove
                    </button>
                  ) : (
                    <button
                      onClick={() => void applyCoupon()}
                      disabled={couponLoading || !couponInput.trim()}
                      className="h-9 px-3 bg-accent-dark text-white border border-accent-dark hover:brightness-90 rounded-xl text-[11px] font-black transition-colors disabled:opacity-50 shrink-0"
                    >
                      Apply
                    </button>
                  )}
                </div>
                {couponError && <p className="text-[10px] font-bold text-red-500 mt-0.5">{couponError}</p>}
                {appliedCoupon && (
                  <p className="text-[10px] font-bold text-green-600 mt-0.5">Applied: -{formatCurrency(couponDiscount)}</p>
                )}
              </div>

              {/* Loyalty: member card, automatic points and free gifts */}
              {customerPhone10.length === 10 && loyaltyMember?.enabled && (
                <div className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5 space-y-2">
                  {!loyaltyMember.customer ? (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[11px] font-semibold text-emerald-900">Not in the loyalty programme yet.</span>
                      <button type="button" onClick={() => void enrolLoyalty()} disabled={enrollingLoyalty}
                        className="px-3 py-1.5 rounded-lg bg-accent-dark text-white text-[10px] font-black uppercase tracking-wider disabled:opacity-60 cursor-pointer">
                        {enrollingLoyalty ? 'Adding…' : 'Add to loyalty'}
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[10px] font-black uppercase tracking-wider text-emerald-900">Loyalty · {loyaltyMember.customer.name || loyaltyMember.customer.phone}</span>
                        <span className="text-xs font-black text-emerald-800">{loyaltyMember.customer.available} pts</span>
                      </div>
                      {loyaltyCap && loyaltyCap.maxPoints > 0 ? (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white/70 px-3 py-1.5" title="Points are chosen automatically for the bill amount and can't be changed">
                          <span className="flex items-center gap-1.5 text-xs font-black text-emerald-900"><Lock size={13} className="text-emerald-700" /> {loyaltyPoints > 0 ? `${loyaltyPoints} points` : 'No points on this bill'}</span>
                        </div>
                      ) : (
                        loyaltyCap?.reason && <p className="text-[10px] font-semibold text-emerald-900/70">{loyaltyCap.reason}</p>
                      )}
                      {loyaltyDiscount > 0 && (
                        <p className="text-[11px] font-bold text-emerald-800">{loyaltyPoints} points = {formatCurrency(loyaltyDiscount)} off this bill</p>
                      )}
                      {loyaltyMember.vouchers.length > 0 && (
                        <div className="space-y-1.5 border-t border-emerald-200 pt-2">
                          <span className="block text-[10px] font-black uppercase tracking-wider text-emerald-900">Free gifts unlocked</span>
                          {loyaltyMember.vouchers.map(v => {
                            const added = claimedVouchers.includes(v.id)
                            const left = loyaltyAvailable - loyaltyPoints - giftPointsReserved
                            return (
                              <div key={v.id} className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="font-semibold">{v.name} × {v.giftQty}{v.pointsCost > 0 && <span className="text-emerald-800/70"> · uses {v.pointsCost} pts</span>}</span>
                                <button type="button" disabled={added || (v.pointsCost || 0) > left}
                                  title={(v.pointsCost || 0) > left && !added ? 'Not enough points left for this gift while points are used on the bill' : undefined}
                                  onClick={() => { void addGiftLine(v.productId, v.giftQty).then(ok => { if (ok) setClaimedVouchers(c => [...c, v.id]) }) }}
                                  className="px-2.5 py-1 rounded bg-accent-dark text-white text-[10px] font-black uppercase tracking-wider disabled:opacity-50 cursor-pointer">
                                  {added ? 'Added' : 'Add to bill'}
                                </button>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* Offers on the bill: shown when the bill qualifies, added with one tap */}
              {offerEntitled.length > 0 && (
                <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 space-y-1.5">
                  <span className="block text-[10px] font-black uppercase tracking-wider text-amber-900">Offer on this bill</span>
                  {offerEntitled.map(e => {
                    const giftName = giftRefs.find(r => r.id === e.productId)?.name ?? products.find(pr => String(pr.id) === String(e.productId))?.name
                    const added = addedOffers.includes(e.key)
                    return (
                      <div key={e.key} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-amber-950">{e.name}: free {e.qty} × {giftName ?? 'item'}</span>
                        <button type="button" disabled={added || !giftName}
                          onClick={() => { void addGiftLine(e.productId, e.qty).then(ok => { if (ok) setAddedOffers(a => [...a, e.key]) }) }}
                          className="px-2.5 py-1 rounded bg-accent-dark text-white text-[10px] font-black uppercase tracking-wider disabled:opacity-50 cursor-pointer">
                          {added ? 'Added' : 'Add free gift'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* Summary calculations */}
              <div className="border-t border-black/10 pt-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black text-[#374151]">Subtotal ({items.length} items)</span>
                  <span className="text-[12px] font-black font-mono text-[#111111]">{formatCurrency(subtotal)}</span>
                </div>

                {billGstEnabled && totalGst > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-black text-[#374151]">GST Amount</span>
                    <span className="text-[12px] font-black font-mono text-[#111111]">{formatCurrency(totalGst)}</span>
                  </div>
                )}

                {gstIncluded > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-black text-[#374151]">GST included @ {inclusiveRate}%</span>
                    <span className="text-[12px] font-black font-mono text-[#111111]">{formatCurrency(gstIncluded)}</span>
                  </div>
                )}

                {loyaltyDiscount > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-black text-[#374151]">Loyalty points ({loyaltyPoints} pts)</span>
                    <span className="text-[12px] font-black text-green-700">- {formatCurrency(loyaltyDiscount)}</span>
                  </div>
                )}
                {membershipFee > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-black text-[#374151]">Membership fee · {pendingEnroll?.planName}</span>
                    <span className="text-[12px] font-black text-[#111111]">{formatCurrency(membershipFee)}</span>
                  </div>
                )}

                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black text-[#374151]">Delivery</span>
                  <input
                    type="number" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                    value={shipping}
                    onChange={e => setShipping(e.target.value)}
                    className="w-20 h-8 px-2 bg-white border border-black/10 rounded-lg text-[12px] font-black text-[#111111] text-right focus:outline-none focus:border-accent"
                  />
                </div>
              </div>

              {/* Bill type */}
              <div className="flex items-center w-full rounded-full border border-black/10 bg-white p-1">
                {([['Non-GST Bill', false], ['GST Invoice', true]] as const).map(([label, on]) => (
                  <button key={label} type="button" onClick={() => setBillGstEnabled(on)} aria-pressed={billGstEnabled === on}
                    className={`flex-1 py-1.5 rounded-full text-[10px] font-bold tracking-wider uppercase transition-all cursor-pointer ${billGstEnabled === on ? 'bg-accent-dark text-white shadow-sm' : 'text-black'}`}>
                    {label}
                  </button>
                ))}
              </div>

              {billGstEnabled && (() => {
                const rate = Math.max(0, Number(gstInput) || 0)
                const gstNow = taxMode === 'inclusive' ? gstIncluded : totalGst
                const taxableNow = taxMode === 'inclusive' ? discountedSubtotal - gstIncluded : discountedSubtotal
                const money = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                return (
                  <div className="space-y-2 p-2.5 bg-gray-50/80 border border-black/10 rounded-xl">
                    <div className="flex items-center bg-white border border-black/10 rounded-lg p-0.5 w-full gap-1">
                      {([['Exclusive (+GST)', 'exclusive'], ['Inclusive (Tax incl.)', 'inclusive']] as const).map(([label, mode]) => (
                        <button key={mode} type="button" onClick={() => { setTaxMode(mode); setGstType('percent') }} aria-pressed={taxMode === mode}
                          className={`flex-1 py-1 rounded-md text-[10px] font-bold tracking-wider uppercase transition-all cursor-pointer ${taxMode === mode ? 'bg-accent-dark text-white shadow-sm' : 'text-black hover:bg-black/5'}`}>
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-bold text-black uppercase tracking-wider">GST Rate</span>
                      <div className="flex items-center gap-1">
                        <input
                          type="number" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                          value={gstInput}
                          onChange={e => { setGstType('percent'); setGstInput(e.target.value) }}
                          placeholder="%"
                          className="w-14 text-right bg-white border border-black/10 rounded-lg px-2 py-1 text-xs font-bold text-black focus:outline-none focus:border-accent [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <span className="text-xs font-bold text-black">%</span>
                      </div>
                    </div>
                    <div className="flex justify-between items-center text-xs text-gray-600">
                      <span>{taxMode === 'inclusive' ? 'Taxable Base Value' : 'Taxable Amount (before GST)'}</span>
                      <span className="font-bold text-black font-mono">{money(taxableNow)}</span>
                    </div>
                    <div className="flex justify-between items-center text-xs font-semibold">
                      <span className="text-black">GST Total ({taxMode === 'inclusive' ? `included @ ${rate}%` : `+${rate}% added`})</span>
                      <span className="text-xs font-bold text-accent-dark font-mono">{money(gstNow)}</span>
                    </div>
                    {rate > 0 && gstNow > 0 && (
                      <div className="flex justify-between items-center text-[10px] font-semibold text-gray-500 pl-1 border-t border-black/5 pt-1">
                        <span>CGST ({(rate / 2).toFixed(1)}%) {money(gstNow / 2)}</span>
                        <span className="font-mono">SGST ({(rate / 2).toFixed(1)}%) {money(gstNow / 2)}</span>
                      </div>
                    )}
                  </div>
                )
              })()}

              {/* Payment Mode Selector */}
              <div>
                <label className="block text-[10px] font-black text-[#374151] tracking-wider uppercase mb-1">Financial Option</label>
                <div className="grid grid-cols-4 gap-1.5">
                  {PAYMENT_MODES.map(mode => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setPaymentType(mode.id)}
                      className={`py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider border transition-all cursor-pointer ${
                        paymentType === mode.id
                          ? 'bg-accent-dark text-white border-accent-dark'
                          : 'bg-white text-black border-black/10 hover:border-accent'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Grand Total */}
              <div className="flex items-center justify-between pt-4 border-t border-black/10">
                <span className="text-sm font-bold text-black uppercase tracking-wider">Grand Total</span>
                <span className="text-xl font-black font-mono text-accent-dark">{formatCurrency(total)}</span>
              </div>

              {/* UPI: how it came through, the scan-to-pay QR and the WhatsApp payment link */}
              {ordermode !== 'online' && (paymentType === 'qr' || (paymentType === 'split' && splitAmounts.qr > 0)) && (() => {
                const upiAmount = paymentType === 'qr' ? total : splitAmounts.qr
                return (
                  <UpiPaymentPanel
                    amount={upiAmount} cfg={upiCfg} savedPhone={savedUpiPhone} shop={BRAND_EN}
                    via={upiViaValue} onVia={setUpiVia} onOpenSettings={() => navigate('/dashboard?tab=settings')}
                    canSendLink={!!upiCfg && upiAmount > 0 && customerPhone10.length === 10} onSendLink={() => sendPayLink(upiAmount)}
                    sending={sendingLink} linkSent={linkSent} heading={paymentType === 'split' ? 'Collect the UPI part,' : 'Collect'}
                  />
                )
              })()}

              {/* Amount Received (shown for all payment modes) */}
              {ordermode !== 'online' && paymentType === 'split' && (
              <div className="border border-black/10 rounded-xl p-2.5 bg-white space-y-2">
                <label className="block text-[10px] font-black text-[#374151] tracking-wider uppercase">Split: amount in each mode (₹)</label>
                <div className="grid grid-cols-3 gap-2">
                  {SPLIT_PARTS.map(part => (
                    <div key={part.id}>
                      <span className="block text-[10px] font-bold text-[#6B7280] mb-0.5">{part.label}</span>
                      <input
                        type="number" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                        min="0" step="0.01"
                        value={splitInputs[part.id]}
                        onChange={e => setSplitInputs({ ...splitInputs, [part.id]: e.target.value })}
                        placeholder="0.00"
                        className="w-full h-9 px-2 bg-[#FCFCFC] border border-black/10 rounded-xl text-xs font-semibold text-[#111111] placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:border-accent"
                      />
                    </div>
                  ))}
                </div>
                <div className={`flex justify-between items-center px-3 py-1.5 rounded-lg border text-[11px] font-black ${
                  Math.abs(splitDiff) <= 0.004 ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-amber-50 border-amber-200 text-amber-700'
                }`}>
                  <span>{Math.abs(splitDiff) <= 0.004 ? 'Matches the total' : splitDiff > 0 ? 'Still to collect' : 'Over the total by'}</span>
                  <span>{Math.abs(splitDiff) <= 0.004 ? formatCurrency(total) : formatCurrency(Math.abs(splitDiff))}</span>
                </div>
                {total > 0 && Math.abs(splitDiff) > 0.004 && (
                  <button
                    type="button"
                    onClick={() => {
                      const others = splitAmounts.cash + splitAmounts.card
                      const rest = Math.max(0, Math.round((total - others) * 100) / 100)
                      setSplitInputs({ ...splitInputs, qr: rest ? String(rest) : '' })
                    }}
                    className="text-[10px] font-bold text-[#374151] underline cursor-pointer"
                  >
                    Put the rest in UPI
                  </button>
                )}
              </div>
              )}

              {ordermode !== 'online' && paymentType !== 'split' && paymentType !== 'qr' && (
              <div>
                <div className="border border-black/10 rounded-xl p-2.5 bg-white">
                  <label className="block text-[10px] font-black text-[#374151] tracking-wider uppercase mb-0.5">
                    {paymentModeLabel(paymentType)} — Amount Received (₹)
                  </label>
                  <input
                    type="number" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                    value={cashReceived}
                    onChange={e => setCashReceived(e.target.value)}
                    placeholder="0.00"
                    className="w-full h-9 px-3 bg-[#FCFCFC] border border-black/10 rounded-xl text-xs font-semibold text-[#111111] placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:border-accent"
                  />
                  {cashReceivedNum > 0 && (
                    <div className="mt-2 flex justify-between items-center bg-[#FCFCFC] px-3 py-1.5 rounded-lg border border-black/10">
                      <span className="text-[10px] font-bold text-[#374151]">Return Balance:</span>
                      <span className="text-[12px] font-black text-[#111111]">{formatCurrency(balanceToReturn)}</span>
                    </div>
                  )}
                </div>
              </div>
              )}

              {error && (
                <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-600 text-[11px] font-bold">
                  {error}
                </div>
              )}

              {/* Action Buttons */}
              <button
                type="button"
                onClick={generateBill}
                disabled={saving}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-lg bg-accent-dark hover:brightness-90 text-white text-[11px] font-black uppercase tracking-[0.1em] shadow-md transition-all active:scale-[0.98] disabled:opacity-50 cursor-pointer"
              >
                <Check size={16} /> {saving ? 'Processing...' : 'Complete Sale'}
              </button>
              <button
                type="button"
                onClick={openDepositOrder}
                disabled={saving || items.length === 0}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-lg border-2 border-amber-500 bg-white text-amber-700 text-[10px] font-black uppercase tracking-[0.1em] transition-all hover:bg-amber-100 disabled:opacity-40 cursor-pointer"
              >
                <Clock size={16} /> Save as Advance Order
              </button>
              <p className="text-center text-[10px] font-bold text-[#6B7280]">Advance orders do not count as revenue until the remaining payment is received.</p>
            </div>
          </div>
        </div>

      </div>

      {depositOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm">
          <form onSubmit={saveDepositOrder} className="max-h-[94vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-black/10 pb-3">
              <div>
                <h3 className="text-lg font-black tracking-tight text-black">Save as Advance Order</h3>
                <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-700">Not counted as revenue until fully paid</p>
              </div>
              <button type="button" onClick={() => { setDepositOpen(false); setError('') }} className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-black/10 bg-white text-black transition-colors hover:border-accent-dark hover:bg-accent-dark hover:text-white"><X size={16}/></button>
            </div>

            <div className="mt-4 space-y-4">
              <div className="rounded-lg border border-amber-400/40 bg-amber-50 p-3">
                <div className="flex justify-between text-[10px] font-bold uppercase tracking-wider text-amber-900"><span>Order Total</span><span>{formatCurrency(total)}</span></div>
                <div className="mt-2 max-h-24 space-y-1 overflow-y-auto border-t border-amber-400/30 pt-2">{items.map(item => <div key={item.id} className="flex justify-between gap-3 text-[11px] text-amber-900"><span className="truncate">{item.qty}× {item.name}</span><span className="font-bold">{formatCurrency(item.lineTotal)}</span></div>)}</div>
              </div>

              <div>
                <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-wider text-black">Deposit Amount (₹) *</label>
                <input required autoFocus type="number" onWheel={(e) => (e.target as HTMLInputElement).blur()} min="0.01" max={Math.max(0, total - 0.01)} step="0.01" value={depositForm.amount} onChange={e => setDepositForm({...depositForm, amount:e.target.value})} placeholder="0.00" className="w-full rounded-lg border border-black/15 bg-white px-3 py-2.5 text-sm font-bold text-black outline-none focus:border-amber-500"/>
                {Number(depositForm.amount) > 0 && <p className="mt-1.5 text-[10px] font-bold text-[#7C5A52]">Balance due: {formatCurrency(Math.max(0,total-Number(depositForm.amount||0)))}</p>}
              </div>

              <div>
                <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-wider text-black">Deposit Payment Mode</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {ADVANCE_PAYMENT_METHODS.map(m => (
                    <button key={m.value} type="button" onClick={() => setDepositForm({...depositForm, paymentMethod: m.value})}
                      className={`cursor-pointer rounded-lg border py-1.5 text-[10px] font-bold uppercase tracking-wider transition-all ${depositForm.paymentMethod === m.value ? 'border-accent-dark bg-accent-dark text-white' : 'border-black/10 bg-white text-black hover:border-accent-dark'}`}>
                      {m.label}
                    </button>
                  ))}
                </div>
                {depositForm.paymentMethod === 'upi' && <div className="mt-2"><UpiCollect amount={Number(depositForm.amount) || 0} name={customer.name} phone={customer.phone} heading="Collect the deposit," /></div>}
              </div>

              <div>
                <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-wider text-black">Due Date *</label>
                <input required type="date" value={depositForm.expectedDeliveryDate} onChange={e => setDepositForm({...depositForm, expectedDeliveryDate:e.target.value})} className="w-full rounded-lg border border-black/15 bg-white px-3 py-2 text-sm font-bold text-black outline-none focus:border-amber-500"/>
              </div>

              {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-600">{error}</div>}

              <button disabled={saving} className={`flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 py-3 text-[11px] font-black uppercase tracking-[0.1em] text-white shadow-md transition-all hover:bg-amber-600 ${saving ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
                <Clock size={16} /> {saving ? 'Saving…' : 'Confirm Advance Order'}
              </button>
            </div>
          </form>
        </div>
      )}

      {depositCreated && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-2xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-2xl">✓</div>
            <p className="mt-4 text-[11px] font-black uppercase tracking-[.16em] text-accent-dark">Deposit order saved</p>
            <h3 className="mt-1 text-2xl font-black text-[#111111]">{depositCreated.deposit_id}</h3>
            <p className="mt-2 text-sm text-[#6B7280]">Deposit {formatCurrency(depositCreated.deposit_amount)} · Balance {formatCurrency(depositCreated.remaining_balance)}</p>
            <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button onClick={() => void loadAdvanceInvoice(depositCreated).then(printInvoice)} className="bg-white border border-gray-300 hover:bg-gray-50 text-black py-2.5 px-3 rounded-lg font-bold text-[10px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors cursor-pointer">
                <Printer className="w-3.5 h-3.5 text-accent-dark" /> Print Receipt
              </button>
              <button onClick={() => { const msg = buildAdvanceDepositWhatsAppMessage({ customerName: depositCreated.customer_name, depositId: depositCreated.deposit_id, productName: depositCreated.product_name, totalAmount: depositCreated.total_amount, depositAmount: depositCreated.deposit_amount, remainingBalance: depositCreated.remaining_balance, expectedDeliveryDate: depositCreated.expected_delivery_date }); forceUnlockScroll(); window.location.href = toWhatsAppUrl(depositCreated.phone, msg) }} className="bg-[#10B981] hover:bg-[#059669] text-white shadow-sm py-2.5 px-3 rounded-lg font-bold text-[10px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors cursor-pointer">
                <WhatsAppIcon className="w-3.5 h-3.5" /> WhatsApp
              </button>
              <button onClick={() => { setDepositCreated(null); searchRef.current?.focus() }} className="bg-accent-dark hover:brightness-90 text-white shadow-sm py-2.5 px-3 rounded-lg font-bold text-[10px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition-colors cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> New Sale
              </button>
            </div>
          </div>
        </div>
      )}

      {addToCatalogOpen && (
        <AddToCatalogModal
          onClose={() => setAddToCatalogOpen(false)}
          onSaved={() => {
            void supabase.from('categories').select('name_en').eq('is_active', true).order('sort_order')
              .then(({ data }) => { if (data) setDbCategories(data.map(c => c.name_en as string)) })
          }}
        />
      )}
      {addUnregisteredOpen && (
        <AddUnregisteredItemModal
          isOpen={addUnregisteredOpen}
          onClose={() => setAddUnregisteredOpen(false)}
          onSubmit={handleAddUnregisteredItem}
        />
      )}

      {/* Variant Picker Modal for Multi-Variant Products */}
      {variantPickerProduct && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-md w-full border border-black/10 shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-black/5 flex items-center justify-between bg-white">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider text-[#0A0A0A]">
                  Select Variant / Size
                </h3>
                <p className="text-xs text-gray-500 font-bold">
                  {variantPickerProduct.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setVariantPickerProduct(null)
                  setAvailableVariants([])
                }}
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-700 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="space-y-2">
                <label className="block text-[11px] font-black uppercase tracking-wider text-gray-600">
                  Available Sizes &amp; Options ({availableVariants.length})
                </label>
                <div className="grid grid-cols-2 gap-2.5 max-h-52 overflow-y-auto pr-1">
                  {availableVariants.map((v) => (
                    <div
                      key={v.id}
                      onClick={() => setSelectedVariant(v)}
                      className={`p-3 rounded-2xl border-2 cursor-pointer transition-all flex flex-col justify-between ${
                        selectedVariant?.id === v.id
                          ? 'border-[#0A0A0A] bg-[#FFF9E6] shadow-xs'
                          : 'border-black/10 bg-white hover:border-black/10'
                      }`}
                    >
                      <div className="font-black text-xs text-gray-900">
                        {v.variantName}
                      </div>
                      <div className="flex items-center justify-between mt-2 pt-1 border-t border-black/5 text-[11px]">
                        <span className="font-black text-black">₹{v.price}</span>
                        <span className="text-[10px] text-emerald-700 font-bold">Stock: {v.stock}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Quantity Stepper */}
              <div className="flex items-center justify-between p-3 rounded-2xl bg-white border border-black/10">
                <span className="text-xs font-black uppercase tracking-wider text-gray-700">Quantity</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setVariantPickerQty((q) => Math.max(1, q - 1))}
                    className="w-8 h-8 rounded-xl border border-black/10 bg-white font-black text-sm flex items-center justify-center hover:bg-gray-100 cursor-pointer"
                  >
                    -
                  </button>
                  <span className="font-black text-sm text-black min-w-[20px] text-center">
                    {variantPickerQty}
                  </span>
                  <button
                    type="button"
                    onClick={() => setVariantPickerQty((q) => q + 1)}
                    className="w-8 h-8 rounded-xl border border-black/10 bg-white font-black text-sm flex items-center justify-center hover:bg-gray-100 cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>

              {/* Add Button */}
              <button
                type="button"
                onClick={addVariantToItems}
                className="w-full py-3 rounded-2xl bg-accent-dark border border-accent-dark text-white text-xs font-black uppercase tracking-wider hover:brightness-90 transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
              >
                Add to Order (₹{((selectedVariant?.price || variantPickerProduct.price || 0) * variantPickerQty).toFixed(2)})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Price Edit & Inventory Confirmation Modal */}
      {priceEditModal.isOpen && priceEditModal.item && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl shadow-2xl border border-black/10 w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="px-5 py-4 border-b border-black/5 flex items-center justify-between bg-gradient-to-r from-amber-50/50 to-white">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-accent/10 flex items-center justify-center text-accent-dark">
                  <Edit2 size={16} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-gray-900">Edit Item Price</h3>
                  <p className="text-xs text-gray-500 whitespace-normal [overflow-wrap:anywhere] [word-break:break-word]">{priceEditModal.item.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClosePriceEdit}
                className="w-8 h-8 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider">
                    New Price (₹)
                  </label>
                  <span className="text-[11px] text-gray-500 font-semibold">
                    Current: ₹{Number(priceEditModal.item.basePrice || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500 font-bold text-base">₹</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    autoFocus
                    value={priceEditModal.newPrice}
                    onChange={(e) => setPriceEditModal(prev => ({ ...prev, newPrice: e.target.value, error: '' }))}
                    placeholder="0.00"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        void handleSavePrice(false)
                      }
                    }}
                    className="w-full h-12 pl-8 pr-4 bg-gray-50 border-2 border-black/10 rounded-xl text-lg font-black text-gray-900 focus:outline-none focus:border-accent focus:bg-white transition-all"
                  />
                </div>
                {priceEditModal.error && (
                  <p className="text-xs font-semibold text-red-500 mt-1.5">{priceEditModal.error}</p>
                )}
              </div>

              <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200/60 text-xs text-amber-900 space-y-1">
                <p className="font-bold flex items-center gap-1.5 text-amber-800">
                  <AlertCircle size={14} className="shrink-0 text-accent-dark" />
                  Do you want to update this price in inventory also?
                </p>
                <p className="text-[11px] text-amber-700/90 pl-5 leading-relaxed">
                  Selecting <strong>Yes</strong> updates the price in your master product catalog and inventory database. Selecting <strong>No</strong> updates it for this billing session only.
                </p>
              </div>

              <div className="pt-2 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={priceEditModal.isSubmitting}
                  onClick={() => void handleSavePrice(true)}
                  className="h-11 px-3 bg-accent-dark hover:brightness-90 text-white border border-accent-dark font-bold text-xs rounded-xl shadow-sm hover:shadow transition-all flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {priceEditModal.isSubmitting ? (
                    <RefreshCw size={14} className="animate-spin" />
                  ) : (
                    <Check size={14} />
                  )}
                  <span>Yes (Update Inventory)</span>
                </button>

                <button
                  type="button"
                  disabled={priceEditModal.isSubmitting}
                  onClick={() => void handleSavePrice(false)}
                  className="h-11 px-3 bg-gray-100 hover:bg-gray-200 text-gray-800 font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-1 disabled:opacity-50 cursor-pointer"
                >
                  <span>No (This Bill Only)</span>
                </button>
              </div>

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={handleClosePriceEdit}
                  className="text-xs font-semibold text-gray-400 hover:text-gray-600 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
    </>
  )
}
