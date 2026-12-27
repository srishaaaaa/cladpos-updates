import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { couponShareService } from '../services/couponShareService'
import { createPortal } from 'react-dom'
import { Check, CheckCircle2, ChevronDown, Download, Eye, FileText, IndianRupee, MessageCircle, PackageCheck, Plus, Printer, Search, Trash2, X } from 'lucide-react'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { formatCurrency, formatInvoiceNo } from '../lib/retail'
import { Invoice, type InvoiceProps } from '../components/Invoice'
import { InvoicePreviewModal } from '../components/print/InvoicePreviewModal'
import { WhatsAppIcon } from '../components/common/WhatsAppIcon'
import { loadAdvanceInvoice } from '../lib/advanceDocs'
import { printInvoice } from '../lib/invoicePrint'
import { buildAdvanceDepositWhatsAppMessage, buildProfessionalWhatsAppMessage, publicInvoiceUrl } from '../lib/whatsappMessage'
import { toWhatsAppUrl, formatPhone } from '../lib/phone'
import { getDateRange, isInRange } from '../lib/dateRange'
import { ADVANCE_PAYMENT_METHODS, advanceMethodLabel } from '../lib/paymentModes'
import { useAdminAuthStore, useProductStore } from '../store/store'
import { lockScroll, unlockScroll } from '../lib/scrollLock'
import {
  addAdvanceEvent, completeAdvanceOrder, createAdvanceOrder, deleteAdvanceOrder, getAdvanceOrderHistory, listAdvanceOrders, updateAdvanceDeliveryDate, updateAdvanceStatus,
  type AdvanceOrder, type AdvancePayment, type AdvancePaymentMethod, type AdvanceStatus, type AdvanceTimeline,
} from '../services/advanceOrderService'
import { useVisualViewportHeight } from '../hooks/useVisualViewportHeight'
import { UpiCollect } from '../components/common/UpiCollect'

type DateFilter = 'all' | 'today' | 'week' | 'month' | 'year'
type StatusFilter = 'all' | 'pending' | 'ready' | 'completed' | 'cancelled'

const STATUS_LABELS: Record<AdvanceStatus, string> = {
  pending_deposit: 'Pending Deposit', ready_for_delivery: 'Ready for Delivery', waiting_final_payment: 'Waiting for Final Payment', completed: 'Completed', cancelled: 'Cancelled',
}
const STATUS_STYLES: Record<AdvanceStatus, string> = {
  pending_deposit: 'bg-amber-50 text-amber-700 border-amber-200', ready_for_delivery: 'bg-blue-50 text-blue-700 border-blue-200',
  waiting_final_payment: 'bg-accent/10 text-accent-dark border-accent/30', completed: 'bg-emerald-50 text-emerald-700 border-emerald-200', cancelled: 'bg-red-50 text-red-700 border-red-200',
}
const initialForm = { customerName: '', phone: '', address: '', productName: '', category: '', description: '', totalAmount: '', depositAmount: '', expectedDeliveryDate: '', status: 'pending_deposit' as AdvanceStatus, remarks: '', reference_number: '', paymentMethod: 'cash' as AdvancePaymentMethod }
const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

type AdvanceOrdersProps = {
  onOrderCompleted?: (order?: AdvanceOrder) => void
  onOrderDeleted?: (completedOrderId?: string | null) => void
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block"><span className="mb-1.5 block text-[11px] font-black uppercase tracking-wide text-[#6B7280]">{label}</span>{children}</label> }
const inputClass = 'w-full rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-sm text-black outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/20'

/** The final bill has been made for this order (it may only be Completed from now on). */
const isBilled = (o: { status: string; completed_order_id?: string | null; invoice_number?: string | null }) =>
  o.status === 'completed' || !!o.completed_order_id || !!o.invoice_number

export default function AdvanceOrders({ onOrderCompleted, onOrderDeleted }: AdvanceOrdersProps = {}) {
  const role = useAdminAuthStore(state => state.role)
  const products = useProductStore(state => state.products)
  const [orders, setOrders] = useState<AdvanceOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState(initialForm)
  const [saving, setSaving] = useState(false)
  const [depositSearch, setDepositSearch] = useState('')
  const [nameSearch, setNameSearch] = useState('')
  const [phoneSearch, setPhoneSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [dateFilter, setDateFilter] = useState<DateFilter>('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [selected, setSelected] = useState<AdvanceOrder | null>(null)
  const [timeline, setTimeline] = useState<AdvanceTimeline[]>([])
  const [payments, setPayments] = useState<AdvancePayment[]>([])
  const [paymentOrder, setPaymentOrder] = useState<AdvanceOrder | null>(null)
  const [paymentForm, setPaymentForm] = useState({ method: 'cash' as AdvancePaymentMethod, remarks: '' })
  const [upiVia, setUpiVia] = useState('counter_qr')
  const [couponInput, setCouponInput] = useState('')
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; percentage: number } | null>(null)
  const [couponError, setCouponError] = useState('')
  const [availableCoupons, setAvailableCoupons] = useState<{ id: number; code: string; percentage: number; sent_only?: boolean }[]>([])
  const [manualDiscount, setManualDiscount] = useState('')
  const [manualDiscountType, setManualDiscountType] = useState<'rm' | '%'>('rm')

  const vvh = useVisualViewportHeight()
  const modalHeightVar = vvh ? ({ '--modal-vvh': `${vvh}px` } as React.CSSProperties) : undefined
  const overlayStyle: React.CSSProperties = {
    ...(modalHeightVar ?? {}),
    height: vvh ? `${vvh}px` : '100dvh',
  }

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try { setOrders(await listAdvanceOrders()) } catch (err) { setError(err instanceof Error ? err.message : 'Unable to load advance orders') } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  // No coupon or discount when the balance is received: the remaining amount is collected as it is.

  const applyCoupon = async () => {
    const code = couponInput.trim().toUpperCase()
    const found = availableCoupons.find(c => c.code.toUpperCase() === code)
    if (!found) { setCouponError('Invalid or inactive coupon code.'); return }
    const notAllowed = await couponShareService.sentOnlyError(found, paymentOrder?.phone || '')
    if (notAllowed) { setCouponError(notAllowed); return }
    setAppliedCoupon(found)
    setCouponError('')
  }

  const removeCoupon = () => { setAppliedCoupon(null); setCouponInput(''); setCouponError('') }

  // Close modals or drawer on Escape key
  useEffect(() => {
    if (!selected && !createOpen && !paymentOrder) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selected) setSelected(null)
        else if (paymentOrder) setPaymentOrder(null)
        else if (createOpen) setCreateOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selected, createOpen, paymentOrder])

  // Prevent background scroll when modal or drawer is open
  useEffect(() => {
    const isAnyOpen = !!(selected || createOpen || paymentOrder)
    if (isAnyOpen) {
      lockScroll()
    } else {
      unlockScroll()
    }
    return () => {
      unlockScroll()
    }
  }, [selected, createOpen, paymentOrder])

  const openDetails = async (order: AdvanceOrder) => {
    setSelected(order); setTimeline([]); setPayments([])
    try { const history = await getAdvanceOrderHistory(order.id); setTimeline(history.timeline); setPayments(history.payments) } catch (err) { setError(err instanceof Error ? err.message : 'Unable to load order details') }
  }

  const analytics = useMemo(() => ({
    total: orders.length,
    pending: orders.filter(o => o.status === 'pending_deposit' || o.status === 'waiting_final_payment').length,
    deposits: orders.filter(o => o.status !== 'cancelled').reduce((sum, o) => sum + o.deposit_amount, 0),
    outstanding: orders.filter(o => !['completed', 'cancelled'].includes(o.status)).reduce((sum, o) => sum + o.remaining_balance, 0),
    ready: orders.filter(o => o.status === 'ready_for_delivery').length,
    completed: orders.filter(o => o.status === 'completed').length,
  }), [orders])

  const customRange = Boolean(dateFrom || dateTo)
  const activeDateRange = useMemo(() => {
    return customRange ? getDateRange('custom', new Date(), { from: dateFrom, to: dateTo }) : getDateRange(dateFilter, new Date())
  }, [dateFilter, customRange, dateFrom, dateTo])

  const filtered = useMemo(() => orders.filter(order => {
    const idQ = depositSearch.trim().toLowerCase()
    const nameQ = nameSearch.trim().toLowerCase()
    const phoneQ = phoneSearch.replace(/\D/g, '')
    if (idQ && !order.deposit_id.toLowerCase().includes(idQ)) return false
    if (nameQ && !order.customer_name.toLowerCase().includes(nameQ)) return false
    if (phoneQ && !order.phone.replace(/\D/g, '').includes(phoneQ)) return false
    if (statusFilter === 'pending' && !['pending_deposit', 'waiting_final_payment'].includes(order.status)) return false
    if (statusFilter === 'ready' && order.status !== 'ready_for_delivery') return false
    if (statusFilter === 'completed' && order.status !== 'completed') return false
    if (statusFilter === 'cancelled' && order.status !== 'cancelled') return false
    if (customRange || dateFilter !== 'all') {
      if (!isInRange(order.created_at, activeDateRange)) return false
    }
    return true
  }), [orders, depositSearch, nameSearch, phoneSearch, statusFilter, dateFilter, customRange, activeDateRange])

  const create = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setError(''); setNotice('')
    const total = Number(form.totalAmount); const deposit = Number(form.depositAmount)
    if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(deposit) || deposit <= 0 || deposit >= total) { setError('Deposit must be greater than RM0 and less than the total order amount.'); setSaving(false); return }
    try {
      const created = await createAdvanceOrder({ ...form, totalAmount: total, depositAmount: deposit, referenceNumber: form.reference_number, createdByName: role || 'Staff', products: [{ name: form.productName, category: form.category, description: form.description, quantity: 1, base_price: total, line_total: total, unit: 'piece', unit_type: 'unit', source: 'advance_order' }] })
      setOrders(current => [created, ...current]); setForm(initialForm); setCreateOpen(false); setNotice(`${created.deposit_id} created. Deposit is tracked separately and has not been added to revenue.`)

      // Redirect to WhatsApp with advance deposit receipt
      const advanceMsg = buildAdvanceDepositWhatsAppMessage({
        customerName: created.customer_name,
        depositId: created.deposit_id,
        productName: created.product_name,
        totalAmount: created.total_amount,
        depositAmount: created.deposit_amount,
        remainingBalance: created.remaining_balance,
        expectedDeliveryDate: created.expected_delivery_date,
        paymentMethod: form.paymentMethod,
      })
      window.location.href = toWhatsAppUrl(created.phone, advanceMsg)
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to create advance order') } finally { setSaving(false) }
  }

  const changeStatus = async (order: AdvanceOrder, status: AdvanceStatus) => {
    // once the final bill is made the order stays Completed: it cannot be reopened and billed twice
    if (isBilled(order)) return
    if (status === 'completed') { setPaymentOrder(order); return }
    try { const updated = await updateAdvanceStatus(order.id, status); setOrders(rows => rows.map(row => row.id === order.id ? updated : row)); if (selected?.id === order.id) void openDetails(updated) } catch (err) { setError(err instanceof Error ? err.message : 'Unable to update status') }
  }

  // "Deposit ₹X via Cash" in the receive window
  const [depositVia, setDepositVia] = useState('')
  useEffect(() => {
    setDepositVia('')
    if (!paymentOrder) return
    let live = true
    void getAdvanceOrderHistory(paymentOrder.id).then(({ payments }) => {
      const d = payments.find(p => p.payment_type === 'deposit')
      if (live && d?.payment_method) setDepositVia(advanceMethodLabel(d.payment_method))
    }).catch(() => {})
    return () => { live = false }
  }, [paymentOrder])

  const receivePayment = async (event: FormEvent) => {
    event.preventDefault(); if (!paymentOrder) return; setSaving(true); setError('')
    try {
      const couponDiscount = appliedCoupon ? Math.round(paymentOrder.remaining_balance * (appliedCoupon.percentage / 100) * 100) / 100 : 0
      const manualDiscountNum = Math.max(0, Number(manualDiscount) || 0)
      const manualDisc = manualDiscountType === '%'
        ? Math.round(paymentOrder.remaining_balance * (manualDiscountNum / 100) * 100) / 100
        : manualDiscountNum
      const finalAmount = Math.max(0, paymentOrder.remaining_balance - couponDiscount - manualDisc)
      // only notes typed by staff go to the order (the coupon and discount are saved on the bill itself)
      const remarksWithCoupon = (paymentForm.remarks || '').trim()
      const result = await completeAdvanceOrder(
        paymentOrder.id, 
        paymentForm.method, 
        finalAmount,
        appliedCoupon?.code || null,
        appliedCoupon?.percentage || 0,
        manualDisc,
        remarksWithCoupon
      )
      if (result.order_id && isSupabaseConfigured) {
        // the final bill carries the order's remarks (and how a UPI payment came through)
        const patch: Record<string, unknown> = {}
        if (paymentOrder.remarks?.trim()) patch.remarks = paymentOrder.remarks.trim()
        if (paymentForm.method === 'upi') patch.upi_channel = upiVia
        if (Object.keys(patch).length) await supabase.from('orders').update(patch).eq('id', result.order_id)
      }
      const completed: AdvanceOrder = { ...paymentOrder, status: 'completed', remaining_balance: finalAmount, completed_at: result.completed_at, completed_order_id: result.order_id, invoice_number: result.invoice_no, final_payment_method: paymentForm.method }
      setOrders(rows => rows.map(row => row.id === completed.id ? completed : row)); onOrderCompleted?.(completed); setPaymentOrder(null); setPaymentForm({ method: 'cash', remarks: '' }); setAppliedCoupon(null); setCouponInput(''); setCouponError(''); setManualDiscount(''); setManualDiscountType('rm'); setNotice(`${result.invoice_no} generated once. The full ${formatCurrency(completed.total_amount)} is now recognized as revenue.`)

      // show the Bill Generated window, like a counter sale
      setBillDone({ order: completed, props: null, received: finalAmount, mode: advanceMethodLabel(paymentForm.method) })
      void loadAdvanceInvoice(completed).then(props => setBillDone(cur => cur?.order.id === completed.id ? { ...cur, props } : cur)).catch(() => {})
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to complete payment') } finally { setSaving(false) }
  }

  // Bill Generated window after the remaining payment is received
  const [billDone, setBillDone] = useState<{ order: AdvanceOrder; props: InvoiceProps | null; received: number; mode: string } | null>(null)
  const billOpen = !!billDone
  useEffect(() => {
    if (!billOpen) return
    lockScroll()
    return () => unlockScroll()
  }, [billOpen])

  // The advance receipt (or, once completed, the final bill) opens as an invoice preview
  const [preview, setPreview] = useState<{ order: AdvanceOrder; props: InvoiceProps | null } | null>(null)
  const openReceipt = async (order: AdvanceOrder) => {
    setPreview({ order, props: null })
    const props = await loadAdvanceInvoice(order)
    setPreview(current => current?.order.id === order.id ? { order, props } : current)
  }
  const printReceipt = (order: AdvanceOrder) => void loadAdvanceInvoice(order).then(printInvoice)

  const whatsappDepositReceipt = (order: AdvanceOrder) => {
    const message = buildAdvanceDepositWhatsAppMessage({
      customerName: order.customer_name,
      depositId: order.deposit_id,
      productName: order.product_name,
      totalAmount: order.total_amount,
      depositAmount: order.deposit_amount,
      remainingBalance: order.remaining_balance,
      expectedDeliveryDate: order.expected_delivery_date,
    })
    window.location.href = toWhatsAppUrl(order.phone, message)
  }

  const whatsappInvoice = (order: AdvanceOrder) => {
    const invNum = order.invoice_number || order.deposit_id
    const message = buildProfessionalWhatsAppMessage({
      customerName: order.customer_name,
      phone: order.phone,
      invoiceNumber: invNum,
      invoiceUrl: publicInvoiceUrl(invNum),
    })
    window.location.href = toWhatsAppUrl(order.phone, message)
  }

  const addEvent = async (order: AdvanceOrder, eventType: string, label: string) => {
    try { await addAdvanceEvent(order.id, eventType, label); await openDetails(order); setNotice(`${label} added to ${order.deposit_id}.`) } catch (err) { setError(err instanceof Error ? err.message : 'Unable to add timeline event') }
  }

  const handleDeleteOrder = async (order: AdvanceOrder) => {
    const isCompleted = order.status === 'completed'
    const warningLines = [
      `Delete advance order ${order.deposit_id} for ${order.customer_name}?`,
      '',
      isCompleted
        ? `⚠️ This order is COMPLETED. Deleting it will also remove the linked invoice (${order.invoice_number ?? ''}) and deduct ${formatCurrency(order.total_amount)} from total revenue.`
        : `This will permanently remove the deposit record. The deposit amount (${formatCurrency(order.deposit_amount)}) is NOT part of revenue, so there is no revenue impact.`,
      '',
      'This action cannot be undone.',
    ]
    if (!window.confirm(warningLines.join('\n'))) return

    setError(''); setNotice('')
    try {
      setSaving(true)
      await deleteAdvanceOrder(order)
      setOrders(prev => prev.filter(o => o.id !== order.id))
      if (selected?.id === order.id) setSelected(null)
      onOrderDeleted?.(order.completed_order_id)
      setNotice(
        isCompleted
          ? `Advance order ${order.deposit_id} and its invoice have been deleted. Revenue has been corrected.`
          : `Advance order ${order.deposit_id} deleted.`
      )
    } catch (err: any) {
      setError(err?.message || 'Failed to delete advance order.')
    } finally {
      setSaving(false)
    }
  }

  const changeDelivery = async (order: AdvanceOrder, date: string) => {
    if (!date || date === order.expected_delivery_date) return
    setError('')
    try {
      const updated = await updateAdvanceDeliveryDate(order.id, date)
      setOrders(rows => rows.map(row => row.id === order.id ? updated : row))
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to update the due date') }
  }

  const exportCsv = () => {
    const head = ['Deposit ID', 'Date', 'Time', 'Customer', 'Mobile', 'Product', 'Total', 'Paid', 'Balance', 'Due Date', 'Status']
    const rows = filtered.map(o => [
      o.deposit_id, new Date(o.created_at).toLocaleDateString('en-IN'), new Date(o.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      o.customer_name, o.phone, o.product_name, o.total_amount, o.deposit_amount, o.remaining_balance, o.expected_delivery_date, STATUS_LABELS[o.status],
    ])
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const csv = [head, ...rows].map(r => r.map(esc).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url; a.download = `advance-orders-${dateKey(new Date())}.csv`; a.click()
    URL.revokeObjectURL(url)
  }

  const cards = [
    ['Outstanding Balance', formatCurrency(analytics.outstanding), IndianRupee, 'text-red-600 bg-red-50'],
    ['Ready For Collection', analytics.ready, PackageCheck, 'text-blue-600 bg-blue-50'],
    ['Completed Deposits', analytics.completed, CheckCircle2, 'text-emerald-600 bg-emerald-50'],
  ] as const
  const periods: [DateFilter, string][] = [['all', 'All Time'], ['today', 'Today'], ['week', 'This Week'], ['month', 'This Month'], ['year', 'This Year']]
  const small = 'w-full rounded-xl border border-black/10 bg-white py-2.5 text-xs font-semibold text-black outline-none focus:border-accent px-3 transition'
  const th = 'px-3 py-2.5 text-[10px] font-black uppercase tracking-wider text-[#0A0A0A] whitespace-nowrap'
  const iconBtn = 'w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer shrink-0'

  return <div className="space-y-3">
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div>
        <h2 className="text-2xl font-black leading-tight text-[#0A0A0A]">Advance Orders</h2>
        <p className="text-xs font-semibold text-gray-600">Manage deposits and collect balances</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1">
          <span className="px-2 text-[9px] font-black uppercase tracking-wider text-gray-500">Period:</span>
          {periods.map(([value, text]) => {
            const active = !customRange && dateFilter === value
            return <button key={value} type="button" onClick={() => { setDateFilter(value); setDateFrom(''); setDateTo('') }}
              className={`rounded-xl px-2.5 py-1.5 text-[10px] font-black uppercase tracking-wider whitespace-nowrap cursor-pointer transition-all ${active ? 'bg-accent-dark text-white shadow-sm' : 'text-black hover:bg-black/5'}`}>{text}</button>
          })}
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-black/10 bg-white px-2 py-1">
          <label className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-gray-500">From
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="h-6 rounded-md bg-transparent text-[11px] font-bold text-[#0A0A0A] outline-none" /></label>
          <label className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-gray-500">To
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="h-6 rounded-md bg-transparent text-[11px] font-bold text-[#0A0A0A] outline-none" /></label>
        </div>
        <button type="button" onClick={exportCsv} className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-xl border-2 border-accent-dark bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-accent-dark hover:bg-accent/10 transition-colors cursor-pointer disabled:opacity-40"><Download size={16} /> Export CSV</button>
      </div>
    </div>

    {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</div>}
    {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">{notice}</div>}

    <div className="grid gap-2.5 sm:grid-cols-3">
      {cards.map(([label, value, Icon, color]) => (
        <div key={label} className="flex items-center justify-between rounded-xl border border-black/10 bg-white px-4 py-3 shadow-sm">
          <div>
            <p className="text-[10px] font-black uppercase tracking-wide text-accent-dark">{label}</p>
            <p className="text-xl font-black leading-tight text-[#0A0A0A]">{value}</p>
          </div>
          <div className={`rounded-lg p-2 ${color}`}><Icon size={17} /></div>
        </div>
      ))}
    </div>

    <div className="grid gap-2.5 rounded-xl border border-black/10 bg-white p-3 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
      <label className="block"><span className="mb-1 block text-[10px] font-black uppercase tracking-wider text-[#0A0A0A]">Search Deposit ID</span>
        <span className="relative block"><Search size={14} className="absolute left-3 top-3 text-gray-400" /><input className={`${small} !pl-9`} value={depositSearch} onChange={e => setDepositSearch(e.target.value)} placeholder="e.g. DEP-..." /></span></label>
      <label className="block"><span className="mb-1 block text-[10px] font-black uppercase tracking-wider text-[#0A0A0A]">Customer Name</span>
        <input className={small} value={nameSearch} onChange={e => setNameSearch(e.target.value)} placeholder="Search name..." /></label>
      <label className="block"><span className="mb-1 block text-[10px] font-black uppercase tracking-wider text-[#0A0A0A]">Customer Phone</span>
        <input className={small} value={phoneSearch} onChange={e => setPhoneSearch(e.target.value)} placeholder="Search phone..." inputMode="tel" /></label>
      <label className="block"><span className="mb-1 block text-[10px] font-black uppercase tracking-wider text-[#0A0A0A]">Order Status</span>
        <select className={`${small} cursor-pointer`} value={statusFilter} onChange={e => setStatusFilter(e.target.value as StatusFilter)}>
          <option value="all">All Statuses</option><option value="pending">Pending</option><option value="ready">Ready</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option>
        </select></label>
    </div>

    <div className="overflow-hidden rounded-xl border border-black/10 bg-white shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-left">
          <thead className="border-b border-black/10">
            <tr>
              <th className={th}>Deposit ID</th><th className={th}>Date &amp; Time</th><th className={th}>Customer Name</th><th className={th}>Mobile Number</th>
              <th className={th}>Total Due</th><th className={th}>Due Date</th><th className={`${th} text-right`}>Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {loading ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-xs font-semibold text-gray-500">Loading advance orders...</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-xs font-semibold text-gray-500">No advance orders match these filters.</td></tr>
            ) : filtered.map(order => (
              <tr key={order.id} className="hover:bg-black/5 transition-colors">
                <td className="px-3 py-2.5 align-middle whitespace-nowrap text-xs font-semibold text-[#0A0A0A]">{order.deposit_id}</td>
                <td className="px-3 py-2.5 align-middle whitespace-nowrap">
                  <p className="text-xs font-black text-[#0A0A0A]">{new Date(order.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
                  <p className="text-[10px] font-semibold text-gray-500">{new Date(order.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }).toLowerCase()}</p>
                </td>
                <td className="px-3 py-2.5 align-middle text-xs font-black text-[#0A0A0A]">{order.customer_name}</td>
                <td className="px-3 py-2.5 align-middle whitespace-nowrap text-xs font-black text-[#0A0A0A]">{formatPhone(order.phone)}</td>
                <td className="px-3 py-2.5 align-middle whitespace-nowrap leading-tight">
                  <p className="text-sm font-black text-red-600">{formatCurrency(order.total_amount)}</p>
                  <p className="text-[10px] font-bold text-emerald-700">Paid {formatCurrency(order.deposit_amount)}</p>
                  <p className="text-[10px] font-bold text-red-600">Balance {formatCurrency(order.remaining_balance)}</p>
                </td>
                <td className="px-3 py-2.5 align-middle whitespace-nowrap">
                  <input
                    key={`${order.id}-${order.expected_delivery_date}`} type="date" defaultValue={order.expected_delivery_date}
                    onChange={e => void changeDelivery(order, e.target.value)}
                    className="h-7 rounded-lg border border-black/10 bg-white px-2 text-[11px] font-semibold text-[#0A0A0A] outline-none focus:border-accent"
                  />
                </td>
                <td className="px-3 py-2.5 align-middle">
                  <div className="flex flex-col items-end gap-1.5">
                    <div className="relative">
                      <select
                        value={isBilled(order) ? 'completed' : order.status}
                        disabled={isBilled(order)}
                        title={isBilled(order) ? `Completed · bill ${order.invoice_number || ''}`.trim() : undefined}
                        onChange={e => void changeStatus(order, e.target.value as AdvanceStatus)}
                        className={`appearance-none rounded-md border py-1 pl-2.5 pr-6 text-[10px] font-black uppercase tracking-wide outline-none ${isBilled(order) ? 'cursor-default' : 'cursor-pointer'} ${STATUS_STYLES[isBilled(order) ? 'completed' : order.status]}`}
                      >
                        <option value="pending_deposit">Pending</option>
                        {order.status === 'waiting_final_payment' && <option value="waiting_final_payment">Waiting for Final Payment</option>}
                        <option value="ready_for_delivery">Ready</option>
                        <option value="completed">Completed</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                      <ChevronDown size={11} className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-current opacity-70" />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button type="button" onClick={() => isBilled(order) ? whatsappInvoice(order) : whatsappDepositReceipt(order)} className={`${iconBtn} bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20`} title="Send on WhatsApp"><WhatsAppIcon className="h-4 w-4" /></button>
                      <button type="button" onClick={() => void openReceipt(order)} className={`${iconBtn} bg-accent/15 text-accent-dark hover:bg-accent/30`} title="Receipt"><FileText size={16} /></button>
                      <button type="button" onClick={() => printReceipt(order)} className={`${iconBtn} bg-black/5 text-black hover:bg-black/10`} title="Print receipt"><Printer size={16} /></button>
                      <button type="button" onClick={() => void openDetails(order)} className={`${iconBtn} bg-black/5 text-black hover:bg-black/10`} title="View details"><Eye size={16} /></button>
                      {!isBilled(order) && order.status !== 'cancelled' && (
                        <button type="button" onClick={() => setPaymentOrder(order)} className={`${iconBtn} bg-emerald-500/15 text-emerald-600 hover:bg-emerald-500/25`} title="Receive balance"><IndianRupee size={16} /></button>
                      )}
                      <button type="button" onClick={() => void handleDeleteOrder(order)} disabled={saving} className={`${iconBtn} bg-red-50 text-red-600 hover:bg-red-100 disabled:opacity-40`} title="Delete"><Trash2 size={16} /></button>
                    </div>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>

    {billDone && createPortal((() => {
      const { order, props, received, mode } = billDone
      const row = (label: string, value: string, cls = '') => (
        <div key={label} className="flex justify-between items-center text-xs">
          <span className="font-semibold text-gray-600">{label}</span>
          <span className={`font-bold text-black ${cls}`}>{value}</span>
        </div>
      )
      const subtotal = props?.subtotal ?? order.total_amount
      const total = props?.total ?? order.total_amount
      const coupon = props?.discountAmount || 0
      const manual = props?.manualDiscountAmount || 0
      const inclusive = (props?.gstInclusiveRate || 0) > 0
      const gst = props?.gstAmount || 0
      const delivery = (props?.shipping || 0) + (props?.deliveryCharge || 0)
      const items = props?.items || []
      const close = () => setBillDone(null)
      return (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-sm" onClick={close}>
          <div className="flex flex-col gap-4 w-full max-w-[640px] min-w-0 bg-white rounded-2xl shadow-2xl p-4 sm:p-5 max-h-[94dvh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center pb-2 border-b border-black/10">
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-xl sm:text-2xl font-black text-black tracking-tight">Bill Generated</h1>
                  <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded ${gst > 0 ? 'bg-accent/10 text-accent-dark' : 'bg-black/5 text-gray-900'}`}>
                    {gst > 0 ? 'GST' : 'Non-GST'}
                  </span>
                </div>
                <p className="text-sm font-mono font-black tracking-wider text-accent-dark mt-0.5">#{formatInvoiceNo(order.invoice_number || order.deposit_id)}</p>
                <p className="text-[11px] font-semibold text-gray-500 mt-0.5">
                  {order.customer_name || 'Walk-in Customer'}{order.phone ? ` · ${formatPhone(order.phone)}` : ''} · {new Date(order.completed_at || Date.now()).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                </p>
              </div>
              <button onClick={close} aria-label="Close"
                className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-accent-dark hover:border-accent-dark hover:text-white transition-colors cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-white rounded-xl p-4 sm:p-5 border border-black/10 shadow-sm space-y-3">
              <div className="text-[10px] font-extrabold text-gray-400 uppercase tracking-widest border-b border-gray-100 pb-2 flex justify-between items-center">
                <span>Payment Receipt</span>
                <span className="text-[9px] font-black text-accent-dark bg-black/5 px-2 py-0.5 rounded uppercase">{mode}</span>
              </div>
              <div className="space-y-1.5 pb-2 border-b border-dashed border-gray-200">
                {row('Subtotal', formatCurrency(subtotal))}
                {manual > 0 && row('Discount', `-${formatCurrency(manual)}`, 'text-accent-dark')}
                {coupon > 0 && row(`Coupon${props?.couponCode ? ` (${props.couponCode})` : ''}`, `-${formatCurrency(coupon)}`, 'text-accent-dark')}
                {gst > 0
                  ? row(inclusive ? `GST @ ${props?.gstInclusiveRate}% (included)` : 'GST', formatCurrency(gst))
                  : row('GST', 'Non-GST bill')}
                {(props?.membershipFee || 0) > 0 && row('Membership Fee', formatCurrency(props?.membershipFee || 0))}
                {delivery > 0 && row('Delivery', formatCurrency(delivery))}
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className="font-semibold text-gray-600">Grand Total</span>
                <span className="text-xl font-black text-black tabular-nums">{formatCurrency(total)}</span>
              </div>
              {order.deposit_amount > 0 && (
                <div className="flex justify-between items-center text-xs">
                  <span className="font-semibold text-gray-600">Advance Paid ({order.deposit_id})</span>
                  <span className="text-sm font-black text-black tabular-nums">{formatCurrency(order.deposit_amount)}</span>
                </div>
              )}
              <div className="flex justify-between items-center text-xs">
                <span className="font-semibold text-gray-600">Amount Received</span>
                <span className="text-sm font-black text-emerald-600 tabular-nums">{formatCurrency(received)}</span>
              </div>
              <div className="bg-[#F4F4F5] border border-[#E4E4E7] rounded-lg p-3 sm:p-3.5 flex justify-between items-center mt-1">
                <span className="text-xs font-bold text-[#7C5A52]">Change Returned</span>
                <span className="text-base sm:text-lg font-black text-[#7C5A52] tabular-nums">{formatCurrency(0)}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button onClick={() => (props ? printInvoice(props) : printReceipt(order))} className="bg-white border border-gray-300 hover:bg-gray-50 text-black h-11 px-3 rounded-xl font-black text-[10px] uppercase tracking-wider whitespace-nowrap flex items-center justify-center gap-1.5 transition-colors cursor-pointer">
                <Printer className="w-3.5 h-3.5 text-accent-dark" /> Print Receipt
              </button>
              <button onClick={() => whatsappInvoice(order)} className="bg-[#10B981] hover:bg-[#059669] text-white shadow-sm h-11 px-3 rounded-xl font-black text-[10px] uppercase tracking-wider whitespace-nowrap flex items-center justify-center gap-1.5 transition-colors cursor-pointer">
                <WhatsAppIcon className="w-3.5 h-3.5" /> WhatsApp Invoice
              </button>
              <button onClick={close} className="bg-accent-dark hover:brightness-90 text-white shadow-sm h-11 px-3 rounded-xl font-black text-[10px] uppercase tracking-wider whitespace-nowrap flex items-center justify-center gap-1.5 transition-colors cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> New Sale
              </button>
            </div>

            {order.remarks && (
              <div className="bg-white rounded-xl px-4 py-3 sm:px-5 border border-black/10 shadow-sm">
                <div className="text-[10px] font-extrabold text-gray-400 uppercase tracking-widest">Remarks</div>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm font-semibold text-black">{order.remarks}</p>
              </div>
            )}

            <div className="bg-white rounded-xl p-4 sm:p-5 border border-black/10 shadow-sm space-y-3">
              <div className="text-[10px] font-extrabold text-gray-400 uppercase tracking-widest border-b border-gray-100 pb-2">Items Sold</div>
              <div className="space-y-1.5">
                {!props && <p className="text-xs font-semibold text-gray-400">Loading…</p>}
                {items.map((item, i) => {
                  const qty = Number(item.quantity ?? item.qty ?? 1) || 1
                  const unit = item.unit && item.unit !== 'unit' ? item.unit : 'piece'
                  const line = Number(item.line_total ?? item.lineTotal ?? (Number(item.price) || 0) * qty) || 0
                  return (
                    <div key={`${item.id ?? i}-${i}`} className="flex justify-between text-sm">
                      <span className="text-textMain">{item.name} × {qty} {unit}</span>
                      <span className="font-bold">{formatCurrency(line)}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      )
    })(), document.body)}

    {preview && (
      <InvoicePreviewModal
        invoiceNo={preview.props?.invoiceNo || preview.order.deposit_id}
        loading={!preview.props}
        onClose={() => setPreview(null)}
        onPrint={() => preview.props && printInvoice(preview.props)}
        fullPageHref={preview.order.status === 'completed' && preview.order.invoice_number ? `/invoice/${preview.order.invoice_number}` : undefined}
      >
        {preview.props && <Invoice {...preview.props} />}
      </InvoicePreviewModal>
    )}

    {createOpen && createPortal(
      <div
        className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150"
        style={overlayStyle}
      >
        <form onSubmit={create} className="max-h-[92dvh] w-full max-w-4xl overflow-hidden overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl border border-black/10">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <h3 className="text-xl font-black text-[#0A0A0A]">Create Advance Order</h3>
              <p className="text-xs text-amber-700">Creates an advance receipt only - no revenue or final invoice.</p>
            </div>
            <button type="button" onClick={() => setCreateOpen(false)} className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-700 transition cursor-pointer">
              <X size={18} />
            </button>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Customer Name *"><input required className={inputClass} value={form.customerName} onChange={e=>setForm({...form,customerName:e.target.value})}/></Field>
            <Field label="Phone Number *"><input required className={inputClass} value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})}/></Field>
            <Field label="Address"><textarea className={inputClass} value={form.address} onChange={e=>setForm({...form,address:e.target.value})}/></Field>
            <Field label="Product Name *"><input required list="advance-products" className={inputClass} value={form.productName} onChange={e=>{const product=products.find(p=>p.name===e.target.value);setForm({...form,productName:e.target.value,category:product?.category||form.category})}}/><datalist id="advance-products">{products.map(p=><option key={p.id} value={p.name}/>)}</datalist></Field>
            <Field label="Category"><input className={inputClass} value={form.category} onChange={e=>setForm({...form,category:e.target.value})}/></Field>
            <Field label="Description"><textarea className={inputClass} value={form.description} onChange={e=>setForm({...form,description:e.target.value})}/></Field>
            <Field label="Total Order Amount *"><input required min="0.01" step="0.01" type="number" className={inputClass} value={form.totalAmount} onChange={e=>setForm({...form,totalAmount:e.target.value})}/></Field>
            <Field label="Deposit Amount Received *"><input required min="0" step="0.01" type="number" className={inputClass} value={form.depositAmount} onChange={e=>setForm({...form,depositAmount:e.target.value})}/></Field>
            <Field label="Remaining Balance (automatic)"><div className="rounded-xl bg-accent/10 px-4 py-3 font-black text-accent-dark">{formatCurrency(Math.max(0, Number(form.totalAmount||0)-Number(form.depositAmount||0)))}</div></Field>
            <Field label="Deposit Payment Method"><select className={inputClass} value={form.paymentMethod} onChange={e=>setForm({...form,paymentMethod:e.target.value as AdvancePaymentMethod})}>{ADVANCE_PAYMENT_METHODS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}</select></Field>
            {form.paymentMethod === 'upi' && <div className="md:col-span-2"><UpiCollect amount={Number(form.depositAmount) || 0} name={form.customerName} phone={form.phone} heading="Collect the deposit," /></div>}
            <Field label="Due Date *"><input required type="date" className={inputClass} value={form.expectedDeliveryDate} onChange={e=>setForm({...form,expectedDeliveryDate:e.target.value})}/></Field>
            <Field label="Order Status"><select disabled className={inputClass} value="pending_deposit"><option value="pending_deposit">Pending Deposit</option></select></Field>
            <div className="md:col-span-2"><Field label="Remarks"><textarea maxLength={300} className={inputClass} value={form.remarks} onChange={e=>setForm({...form,remarks:e.target.value})} placeholder="Notes printed on the receipt and the final bill (optional)"/></Field></div>
          </div>
          <div className="mt-6 flex justify-end gap-3">
            <button type="button" onClick={()=>setCreateOpen(false)} className="rounded-xl border px-5 py-2.5 font-bold cursor-pointer hover:bg-gray-50 transition">Cancel</button>
            <button disabled={saving} className="rounded-xl bg-accent-dark px-5 py-2.5 font-black text-white shadow-md disabled:opacity-50 cursor-pointer hover:bg-[#6b1cb1] transition">{saving?'Creating...':'Create & Save Advance Receipt'}</button>
          </div>
        </form>
      </div>,
      document.body
    )}

    {paymentOrder && createPortal(
      <div
        className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150"
        style={overlayStyle}
      >
        <form onSubmit={receivePayment} className="w-full max-w-lg max-h-[92dvh] overflow-y-auto overscroll-contain rounded-3xl bg-white p-6 shadow-2xl border border-black/10">
          {(() => {
            const o = paymentOrder
            const couponDisc = appliedCoupon ? Math.round(o.remaining_balance * (appliedCoupon.percentage / 100) * 100) / 100 : 0
            const manualNum = Math.max(0, Number(manualDiscount) || 0)
            const manualDisc = manualDiscountType === '%' ? Math.round(o.remaining_balance * (manualNum / 100) * 100) / 100 : manualNum
            const finalAmt = Math.max(0, o.remaining_balance - couponDisc - manualDisc)
            const paid = Math.max(0, o.total_amount - o.remaining_balance)
            const lines = (o.products.length ? o.products : [{ name: o.product_name, quantity: 1, base_price: o.total_amount, line_total: o.total_amount }]) as Array<Record<string, unknown>>
            const tile = 'rounded-2xl border px-3 py-3 text-center'
            const tileK = 'text-[11px] font-black uppercase tracking-wider'
            const tileV = 'mt-1 text-lg font-black'
            return (
              <>
                <div className="flex items-start justify-between gap-3 border-b border-black/10 pb-4">
                  <div>
                    <p className="font-mono text-sm font-bold tracking-wider text-accent-dark">{o.deposit_id}</p>
                    <h3 className="mt-1 text-2xl font-black text-black">Receive Remaining Payment</h3>
                  </div>
                  <button type="button" onClick={() => setPaymentOrder(null)} aria-label="Close"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-black/10 text-black transition hover:bg-black/5 cursor-pointer">
                    <X size={18} />
                  </button>
                </div>

                <div className="mt-5 rounded-2xl border border-black/10 px-5 py-4">
                  <p className="text-[11px] font-black uppercase tracking-wider text-gray-600">Customer</p>
                  <p className="mt-1 text-base font-black text-black">{o.customer_name || 'Guest'}</p>
                  {o.phone && <p className="text-sm text-gray-600">{formatPhone(o.phone) || o.phone}</p>}
                </div>

                <div className="mt-4 divide-y divide-black/5 rounded-2xl border border-black/10">
                  {lines.map((it, i) => {
                    const qty = Number(it.quantity) || 1
                    const rate = Number(it.base_price ?? it.price) || 0
                    const amt = Number(it.line_total) || qty * rate
                    return (
                      <div key={i} className="flex items-center justify-between gap-3 px-5 py-4">
                        <div className="min-w-0">
                          <p className="truncate text-base font-black text-black">{String(it.name || o.product_name)}</p>
                          <p className="text-sm text-gray-500">Qty: {qty} × {formatCurrency(rate)}</p>
                        </div>
                        <p className="shrink-0 text-base font-black text-black">{formatCurrency(amt)}</p>
                      </div>
                    )
                  })}
                </div>

                <div className="mt-4 grid grid-cols-3 gap-3">
                  <div className={`${tile} border-black/10 bg-gray-50`}><p className={`${tileK} text-gray-600`}>Total</p><p className={`${tileV} text-black`}>{formatCurrency(o.total_amount)}</p></div>
                  <div className={`${tile} border-emerald-200 bg-emerald-50`}><p className={`${tileK} text-emerald-700`}>Paid</p><p className={`${tileV} text-emerald-700`}>{formatCurrency(paid)}</p></div>
                  <div className={`${tile} border-red-200 bg-red-50`}><p className={`${tileK} text-red-600`}>Balance</p><p className={`${tileV} text-red-600`}>{formatCurrency(o.remaining_balance)}</p></div>
                </div>

                {paid > 0 && (
                  <p className="mt-4 rounded-2xl border border-sky-200 bg-sky-50 px-5 py-3 text-sm font-bold text-sky-900">
                    Deposit {formatCurrency(paid)}{depositVia ? ` via ${depositVia}` : ''}
                  </p>
                )}

                <p className="mt-5 text-xs font-black uppercase tracking-wider text-black">Payment Method</p>
                <div className="mt-2 grid grid-cols-3 gap-3">
                  {ADVANCE_PAYMENT_METHODS.map(m => (
                    <button key={m.value} type="button" onClick={() => setPaymentForm({ ...paymentForm, method: m.value as AdvancePaymentMethod })}
                      className={`h-12 rounded-xl border text-sm font-black uppercase tracking-wider transition cursor-pointer ${paymentForm.method === m.value ? 'border-accent-dark bg-accent-dark text-white shadow-sm' : 'border-black/10 bg-white text-black hover:border-accent'}`}>
                      {m.label}
                    </button>
                  ))}
                </div>

                {paymentForm.method === 'upi' && (
                  <div className="mt-4"><UpiCollect amount={finalAmt} name={o.customer_name} phone={o.phone} via={upiVia} onVia={setUpiVia} heading="Collect the balance," /></div>
                )}

                <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-5 text-center">
                  <p className="text-xs font-black uppercase tracking-wider text-emerald-700">Final Amount to Collect</p>
                  <p className="mt-1 text-4xl font-black text-emerald-900">{formatCurrency(finalAmt)}</p>
                  {(couponDisc > 0 || manualDisc > 0) && (
                    <p className="mt-1.5 text-xs font-semibold text-emerald-700">
                      Balance {formatCurrency(o.remaining_balance)}{couponDisc > 0 ? ` − coupon ${formatCurrency(couponDisc)}` : ''}{manualDisc > 0 ? ` − discount ${formatCurrency(manualDisc)}` : ''}
                    </p>
                  )}
                </div>

                <p className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3.5 text-sm font-semibold leading-relaxed text-amber-800">
                  Confirmation marks the order Completed, creates one official invoice, and recognizes the full {formatCurrency(o.total_amount)} as revenue.
                </p>
                <button disabled={saving}
                  className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-4 text-sm font-black uppercase tracking-wider text-white shadow-lg shadow-emerald-500/30 transition hover:bg-emerald-600 active:scale-[0.99] disabled:opacity-50 cursor-pointer">
                  <Check size={18} strokeWidth={3} /> {saving ? 'Processing…' : 'Confirm Final Payment'}
                </button>
              </>
            )
          })()}
        </form>
      </div>,
      document.body
    )}

    {selected && createPortal(
      <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-3 backdrop-blur-xs animate-in fade-in duration-150 sm:p-6" style={overlayStyle} onClick={() => setSelected(null)}>
        {/* Compact portrait card, like the bill details popup */}
        <div role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}
          className="relative z-10 flex w-full max-w-[400px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
          style={{ maxHeight: vvh ? `${Math.round(vvh * 0.88)}px` : '88dvh' }}>
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-black/10 px-5 py-4">
            <div className="min-w-0">
              <h3 className="text-lg font-black text-black">Order Details</h3>
              <p className="mt-0.5 font-mono text-xs font-bold tracking-wider text-accent-dark">{selected.deposit_id}</p>
            </div>
            <button type="button" onClick={() => setSelected(null)} title="Close (Esc)"
              className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-black/10 text-black transition-colors hover:bg-black/5">
              <X size={15} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4">
            <div className="grid grid-cols-2 gap-x-4 gap-y-3">
              {([
                ['Customer Name', selected.customer_name || 'Guest'],
                ['Contact Number', formatPhone(selected.phone) || '—'],
                ['Category', selected.category || '—'],
                ['Due Date', new Date(`${selected.expected_delivery_date}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })],
                ['Created', new Date(selected.created_at).toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })],
                ['Created By', selected.created_by_name || '—'],
                ['Invoice', selected.invoice_number || 'Not generated'],
              ] as [string, React.ReactNode][]).concat([['Status', <span className={`inline-block rounded-md border px-2 py-0.5 text-[10px] font-black uppercase ${STATUS_STYLES[selected.status]}`}>{STATUS_LABELS[selected.status]}</span>]]).map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <p className="text-[9px] font-black uppercase tracking-wider text-gray-500">{k}</p>
                  <div className="mt-0.5 break-words text-[13px] font-semibold text-black">{v}</div>
                </div>
              ))}
            </div>
            {selected.remarks?.trim() && (
              <div className="mt-4 rounded-lg border border-black/10 bg-[#FAFAFA] px-3 py-2">
                <p className="text-[9px] font-black uppercase tracking-wider text-gray-500">Remarks</p>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] font-semibold text-black">{selected.remarks.trim()}</p>
              </div>
            )}

            <p className="mt-5 border-b border-black/10 pb-2 text-[10px] font-black uppercase tracking-[0.15em] text-black">Order Items</p>
            <div className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-[13px] font-bold text-black">{selected.product_name}</p>
                {selected.description && <p className="text-[11px] text-gray-500">{selected.description}</p>}
              </div>
              <p className="shrink-0 text-[13px] font-bold tabular-nums text-black">{formatCurrency(selected.total_amount)}</p>
            </div>

            <div className="mt-1 space-y-1.5 border-t border-black/10 pt-3 text-[13px] text-black">
              <div className="flex items-baseline justify-between gap-3"><span>Order total</span><span className="font-bold tabular-nums">{formatCurrency(selected.total_amount)}</span></div>
              <div className="flex items-baseline justify-between gap-3"><span>Deposit paid</span><span className="font-bold tabular-nums text-emerald-700">-{formatCurrency(selected.deposit_amount)}</span></div>
              <div className="flex items-baseline justify-between gap-3 border-t-2 border-black pt-2 text-[15px] font-black">
                <span>BALANCE DUE</span>
                <span className="tabular-nums text-accent-dark">{formatCurrency(selected.remaining_balance)}</span>
              </div>
            </div>

            <p className="mt-5 text-[10px] font-black uppercase tracking-[0.15em] text-black">Quick updates</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[
                ['order_confirmed', 'Order Confirmed'],
                ['order_packed', 'Order Packed'],
                ['ready_for_delivery', 'Ready for Delivery'],
                ['customer_contacted', 'Customer Contacted'],
                ['delivered', 'Delivered'],
              ].map(([type, label]) => (
                <button key={type} type="button" onClick={() => void addEvent(selected, type, label)}
                  className="cursor-pointer rounded-md border border-accent/30 bg-accent/10 px-2 py-1 text-[10px] font-black text-accent-dark transition hover:bg-accent/20">
                  + {label}
                </button>
              ))}
            </div>

            <p className="mt-5 border-b border-black/10 pb-2 text-[10px] font-black uppercase tracking-[0.15em] text-black">Payments</p>
            {payments.length === 0 ? (
              <p className="py-2 text-xs text-gray-500">No payments recorded yet.</p>
            ) : (
              <div className="divide-y divide-black/5">
                {payments.map((payment) => (
                  <div key={payment.id} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                    <span className="font-semibold capitalize text-black">{payment.payment_type} · {advanceMethodLabel(payment.payment_method)}</span>
                    <span className="font-bold tabular-nums text-emerald-700">{formatCurrency(Number(payment.amount))}</span>
                  </div>
                ))}
              </div>
            )}

            <p className="mt-5 border-b border-black/10 pb-2 text-[10px] font-black uppercase tracking-[0.15em] text-black">Timeline</p>
            {timeline.length === 0 ? (
              <p className="py-2 text-xs text-gray-500">No timeline events recorded.</p>
            ) : (
              <div className="mt-2 space-y-2.5 border-l-2 border-accent/30 pl-3">
                {timeline.map((event) => (
                  <div key={event.id} className="relative before:absolute before:-left-[17px] before:top-1.5 before:h-2 before:w-2 before:rounded-full before:bg-accent-dark">
                    <p className="text-[12px] font-bold text-black">{event.label}</p>
                    <p className="text-[10px] text-gray-500">{new Date(event.created_at).toLocaleString('en-IN')}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

        </div>
      </div>,
      document.body
    )}
  </div>
}
