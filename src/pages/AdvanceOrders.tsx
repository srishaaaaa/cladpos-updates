import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { couponShareService } from '../services/couponShareService'
import { createPortal } from 'react-dom'
import { CheckCircle2, ChevronDown, Download, Eye, FileText, IndianRupee, MessageCircle, PackageCheck, Printer, Search, Trash2, X } from 'lucide-react'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { formatCurrency } from '../lib/retail'
import { invoicePdfFile } from '../lib/invoicePdf'
import { printThermalReceipt } from '../lib/thermalPrint'
import { buildAdvanceDepositWhatsAppMessage, buildProfessionalWhatsAppMessage, publicInvoiceUrl } from '../lib/whatsappMessage'
import { toWhatsAppUrl, formatPhone } from '../lib/phone'
import { getDateRange, isInRange } from '../lib/dateRange'
import { ADVANCE_PAYMENT_METHODS, advanceMethodLabel } from '../lib/paymentModes'
import { advanceReceiptPdf, downloadFile, printAdvanceReceipt } from '../lib/advanceReceipt'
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
  waiting_final_payment: 'bg-violet-50 text-violet-700 border-violet-200', completed: 'bg-emerald-50 text-emerald-700 border-emerald-200', cancelled: 'bg-red-50 text-red-700 border-red-200',
}
const initialForm = { customerName: '', phone: '', address: '', productName: '', category: '', description: '', totalAmount: '', depositAmount: '', expectedDeliveryDate: '', status: 'pending_deposit' as AdvanceStatus, remarks: '', reference_number: '', paymentMethod: 'cash' as AdvancePaymentMethod }
const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

type AdvanceOrdersProps = {
  onOrderCompleted?: (order?: AdvanceOrder) => void
  onOrderDeleted?: (completedOrderId?: string | null) => void
}

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block"><span className="mb-1.5 block text-[11px] font-black uppercase tracking-wide text-[#6B7280]">{label}</span>{children}</label> }
const inputClass = 'w-full rounded-xl border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-sm text-[#273126] outline-none transition focus:border-[#7e22ce] focus:ring-2 focus:ring-violet-100'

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

  // Fetch active coupons for the payment modal
  useEffect(() => {
    if (!isSupabaseConfigured) return
    supabase.from('coupons').select('*').eq('is_active', true)
      .then(({ data }) => { if (data) setAvailableCoupons(data as { id: number; code: string; percentage: number; sent_only?: boolean }[]) })
  }, [])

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
    if (status === 'completed') { setPaymentOrder(order); return }
    try { const updated = await updateAdvanceStatus(order.id, status); setOrders(rows => rows.map(row => row.id === order.id ? updated : row)); if (selected?.id === order.id) void openDetails(updated) } catch (err) { setError(err instanceof Error ? err.message : 'Unable to update status') }
  }

  const receivePayment = async (event: FormEvent) => {
    event.preventDefault(); if (!paymentOrder) return; setSaving(true); setError('')
    try {
      const couponDiscount = appliedCoupon ? Math.round(paymentOrder.remaining_balance * (appliedCoupon.percentage / 100) * 100) / 100 : 0
      const manualDiscountNum = Math.max(0, Number(manualDiscount) || 0)
      const manualDisc = manualDiscountType === '%'
        ? Math.round(paymentOrder.remaining_balance * (manualDiscountNum / 100) * 100) / 100
        : manualDiscountNum
      const finalAmount = Math.max(0, paymentOrder.remaining_balance - couponDiscount - manualDisc)
      const parts = [paymentForm.remarks]
      if (appliedCoupon) parts.push(`Coupon: ${appliedCoupon.code} (-${appliedCoupon.percentage}%) = -INR ${couponDiscount.toFixed(2)}`)
      if (manualDisc > 0) parts.push(`Manual Discount: ${manualDiscountType === '%' ? manualDiscountNum + '%' : '₹' + manualDiscountNum.toFixed(2)} = -INR ${manualDisc.toFixed(2)}`)
      const remarksWithCoupon = parts.filter(Boolean).join(' | ')
      const result = await completeAdvanceOrder(
        paymentOrder.id, 
        paymentForm.method, 
        finalAmount,
        appliedCoupon?.code || null,
        appliedCoupon?.percentage || 0,
        manualDisc,
        remarksWithCoupon
      )
      if (paymentForm.method === 'upi' && result.order_id && isSupabaseConfigured) {
        await supabase.from('orders').update({ upi_channel: upiVia }).eq('id', result.order_id)
      }
      const completed: AdvanceOrder = { ...paymentOrder, status: 'completed', remaining_balance: finalAmount, completed_at: result.completed_at, completed_order_id: result.order_id, invoice_number: result.invoice_no, final_payment_method: paymentForm.method }
      setOrders(rows => rows.map(row => row.id === completed.id ? completed : row)); onOrderCompleted?.(completed); setPaymentOrder(null); setPaymentForm({ method: 'cash', remarks: '' }); setAppliedCoupon(null); setCouponInput(''); setCouponError(''); setManualDiscount(''); setManualDiscountType('rm'); setNotice(`${result.invoice_no} generated once. The full ${formatCurrency(completed.total_amount)} is now recognized as revenue.`)

      // Redirect to WhatsApp with final invoice URL + Instagram + Feedback form
      whatsappInvoice(completed)
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to complete payment') } finally { setSaving(false) }
  }

  const productRows = (order: AdvanceOrder) => order.products.length ? order.products : [{ name: order.product_name, quantity: 1, base_price: order.total_amount, line_total: order.total_amount, unit: 'piece', unit_type: 'unit' }]
  const invoiceFile = (order: AdvanceOrder) => invoicePdfFile({ invoiceNo: order.invoice_number || order.deposit_id, date: order.completed_at || new Date().toISOString(), customerName: order.customer_name, phone: order.phone, address: order.address, items: productRows(order), subtotal: order.total_amount, shipping: 0, total: order.total_amount, paymentMode: order.final_payment_method || 'Paid' })
  const printFinal = (order: AdvanceOrder) => printThermalReceipt({ invoiceNo: order.invoice_number || order.deposit_id, date: order.completed_at || new Date().toISOString(), customerName: order.customer_name, phone: order.phone, items: productRows(order).map(item => ({ name: String(item.name || 'Product'), qty: Number(item.quantity || 1), unit: String(item.unit || 'piece'), price: Number(item.base_price || 0), line_total: Number(item.line_total || 0) })), subtotal: order.total_amount, shipping: 0, total: order.total_amount })
  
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
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to update the delivery date') }
  }

  const exportCsv = () => {
    const head = ['Deposit ID', 'Date', 'Time', 'Customer', 'Mobile', 'Product', 'Total', 'Paid', 'Balance', 'Delivery', 'Status']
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
  const small = 'h-8 w-full rounded-lg border border-gray-200 bg-white px-2.5 text-xs font-semibold text-[#0A0A0A] outline-none transition focus:border-[#0A0A0A]'
  const th = 'px-3 py-2.5 text-[10px] font-black uppercase tracking-wider text-[#0A0A0A] whitespace-nowrap'
  const iconBtn = 'w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer shrink-0'

  return <div className="space-y-3">
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div>
        <h2 className="text-2xl font-black leading-tight text-[#0A0A0A]">Advance Orders</h2>
        <p className="text-xs font-semibold text-gray-600">Manage deposits and collect balances</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-0.5 rounded-full border border-gray-200 bg-white p-0.5">
          <span className="px-2 text-[9px] font-black uppercase tracking-wider text-gray-500">Period:</span>
          {periods.map(([value, text]) => {
            const active = !customRange && dateFilter === value
            return <button key={value} type="button" onClick={() => { setDateFilter(value); setDateFrom(''); setDateTo('') }}
              className={`rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wide cursor-pointer transition-colors ${active ? 'bg-[#0A0A0A] text-accent' : 'text-gray-700 hover:bg-gray-100'}`}>{text}</button>
          })}
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-2 py-1">
          <label className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-gray-500">From
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="h-6 rounded-md bg-transparent text-[11px] font-bold text-[#0A0A0A] outline-none" /></label>
          <label className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-gray-500">To
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="h-6 rounded-md bg-transparent text-[11px] font-bold text-[#0A0A0A] outline-none" /></label>
        </div>
        <button type="button" onClick={exportCsv} className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-accent bg-white px-3 text-[11px] font-black uppercase tracking-wide text-accent-dark cursor-pointer hover:bg-accent-soft"><Download size={13} /> Export CSV</button>
      </div>
    </div>

    {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{error}</div>}
    {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">{notice}</div>}

    <div className="grid gap-2.5 sm:grid-cols-3">
      {cards.map(([label, value, Icon, color]) => (
        <div key={label} className="flex items-center justify-between rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-sm">
          <div>
            <p className="text-[10px] font-black uppercase tracking-wide text-accent-dark">{label}</p>
            <p className="text-xl font-black leading-tight text-[#0A0A0A]">{value}</p>
          </div>
          <div className={`rounded-lg p-2 ${color}`}><Icon size={17} /></div>
        </div>
      ))}
    </div>

    <div className="grid gap-2.5 rounded-xl border border-gray-200 bg-white p-3 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
      <label className="block"><span className="mb-1 block text-[10px] font-black uppercase tracking-wider text-[#0A0A0A]">Search Deposit ID</span>
        <span className="relative block"><Search size={13} className="absolute left-2.5 top-2.5 text-gray-400" /><input className={`${small} pl-8`} value={depositSearch} onChange={e => setDepositSearch(e.target.value)} placeholder="e.g. DEP-..." /></span></label>
      <label className="block"><span className="mb-1 block text-[10px] font-black uppercase tracking-wider text-[#0A0A0A]">Customer Name</span>
        <input className={small} value={nameSearch} onChange={e => setNameSearch(e.target.value)} placeholder="Search name..." /></label>
      <label className="block"><span className="mb-1 block text-[10px] font-black uppercase tracking-wider text-[#0A0A0A]">Customer Phone</span>
        <input className={small} value={phoneSearch} onChange={e => setPhoneSearch(e.target.value)} placeholder="Search phone..." inputMode="tel" /></label>
      <label className="block"><span className="mb-1 block text-[10px] font-black uppercase tracking-wider text-[#0A0A0A]">Order Status</span>
        <select className={`${small} cursor-pointer`} value={statusFilter} onChange={e => setStatusFilter(e.target.value as StatusFilter)}>
          <option value="all">All Statuses</option><option value="pending">Pending</option><option value="ready">Ready to Collect</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option>
        </select></label>
    </div>

    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-left">
          <thead className="border-b border-gray-200">
            <tr>
              <th className={th}>Deposit ID</th><th className={th}>Date &amp; Time</th><th className={th}>Customer Name</th><th className={th}>Mobile Number</th>
              <th className={th}>Total Due</th><th className={th}>Delivery</th><th className={`${th} text-right`}>Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {loading ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-xs font-semibold text-gray-500">Loading advance orders...</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-xs font-semibold text-gray-500">No advance orders match these filters.</td></tr>
            ) : filtered.map(order => (
              <tr key={order.id} className="hover:bg-accent-soft/40 transition-colors">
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
                    className="h-7 rounded-lg border border-gray-200 bg-white px-2 text-[11px] font-semibold text-[#0A0A0A] outline-none focus:border-[#0A0A0A]"
                  />
                </td>
                <td className="px-3 py-2.5 align-middle">
                  <div className="flex flex-col items-end gap-1.5">
                    <div className="relative">
                      <select
                        value={order.status}
                        onChange={e => void changeStatus(order, e.target.value as AdvanceStatus)}
                        className={`appearance-none rounded-md border py-1 pl-2.5 pr-6 text-[10px] font-black uppercase tracking-wide outline-none cursor-pointer ${STATUS_STYLES[order.status]}`}
                      >
                        <option value="pending_deposit">Pending</option>
                        <option value="waiting_final_payment">Waiting for Final Payment</option>
                        <option value="completed">Completed (receive payment)</option>
                        <option value="ready_for_delivery">Ready to Collect</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                      <ChevronDown size={11} className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-current opacity-70" />
                    </div>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => order.status === 'completed' ? whatsappInvoice(order) : whatsappDepositReceipt(order)} className={`${iconBtn} bg-emerald-50 text-emerald-700 hover:bg-emerald-100`} title="Share via WhatsApp"><MessageCircle size={13} /></button>
                      <button type="button" onClick={() => downloadFile(order.status === 'completed' ? invoiceFile(order) : advanceReceiptPdf(order))} className={`${iconBtn} bg-red-50 text-red-600 hover:bg-red-100`} title="Download PDF"><FileText size={13} /></button>
                      <button type="button" onClick={() => order.status === 'completed' ? printFinal(order) : printAdvanceReceipt(order)} className={`${iconBtn} bg-gray-100 text-gray-700 hover:bg-gray-200`} title="Print"><Printer size={13} /></button>
                      <button type="button" onClick={() => void openDetails(order)} className={`${iconBtn} bg-gray-100 text-gray-700 hover:bg-gray-200`} title="View details"><Eye size={13} /></button>
                      {order.status !== 'completed' && order.status !== 'cancelled' && (
                        <button type="button" onClick={() => setPaymentOrder(order)} className={`${iconBtn} bg-emerald-100 text-emerald-700 hover:bg-emerald-200`} title="Receive remaining balance"><IndianRupee size={13} /></button>
                      )}
                      <button type="button" onClick={() => void handleDeleteOrder(order)} disabled={saving} className={`${iconBtn} bg-red-50 text-red-600 hover:bg-red-100 disabled:opacity-40`} title="Delete advance order"><Trash2 size={13} /></button>
                    </div>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>

    {createOpen && createPortal(
      <div
        className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150"
        style={overlayStyle}
      >
        <form onSubmit={create} className="max-h-[92dvh] w-full max-w-4xl overflow-hidden overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl border border-accent-light">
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
            <Field label="Remaining Balance (automatic)"><div className="rounded-xl bg-violet-50 px-4 py-3 font-black text-violet-800">{formatCurrency(Math.max(0, Number(form.totalAmount||0)-Number(form.depositAmount||0)))}</div></Field>
            <Field label="Deposit Payment Method"><select className={inputClass} value={form.paymentMethod} onChange={e=>setForm({...form,paymentMethod:e.target.value as AdvancePaymentMethod})}>{ADVANCE_PAYMENT_METHODS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}</select></Field>
            {form.paymentMethod === 'upi' && <div className="md:col-span-2"><UpiCollect amount={Number(form.depositAmount) || 0} name={form.customerName} phone={form.phone} heading="Collect the deposit," /></div>}
            <Field label="Expected Delivery Date *"><input required type="date" className={inputClass} value={form.expectedDeliveryDate} onChange={e=>setForm({...form,expectedDeliveryDate:e.target.value})}/></Field>
            <Field label="Order Status"><select disabled className={inputClass} value="pending_deposit"><option value="pending_deposit">Pending Deposit</option></select></Field>
            <div className="md:col-span-2"><Field label="Reference Number"><input className={inputClass} value={form.reference_number} onChange={e=>setForm({...form,reference_number:e.target.value})} placeholder="e.g. PO-001, booking ref (optional)"/></Field></div>
            <div className="md:col-span-2"><Field label="Remarks"><textarea className={inputClass} value={form.remarks} onChange={e=>setForm({...form,remarks:e.target.value})} placeholder="e.g. special instructions, colour, size notes"/></Field></div>
          </div>
          <div className="mt-6 flex justify-end gap-3">
            <button type="button" onClick={()=>setCreateOpen(false)} className="rounded-xl border px-5 py-2.5 font-bold cursor-pointer hover:bg-gray-50 transition">Cancel</button>
            <button disabled={saving} className="rounded-xl bg-[#7e22ce] px-5 py-2.5 font-black text-white shadow-md disabled:opacity-50 cursor-pointer hover:bg-[#6b1cb1] transition">{saving?'Creating...':'Create & Save Advance Receipt'}</button>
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
        <form onSubmit={receivePayment} className="w-full max-w-md max-h-[92dvh] overflow-hidden overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl border border-accent-light">
          <div className="mb-5 flex items-start justify-between">
            <div>
              <p className="text-xs font-black uppercase tracking-wider text-emerald-600 font-mono">{paymentOrder.deposit_id}</p>
              <h3 className="text-xl font-black text-[#273126]">Receive Remaining Payment</h3>
            </div>
            <button type="button" onClick={()=>setPaymentOrder(null)} className="w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-700 transition cursor-pointer">
              <X size={16}/>
            </button>
          </div>
          <div className="mb-6 rounded-2xl bg-emerald-50 py-5 text-center">
            {(() => {
              const couponDisc = appliedCoupon ? Math.round(paymentOrder.remaining_balance * (appliedCoupon.percentage / 100) * 100) / 100 : 0;
              const manualNum = Math.max(0, Number(manualDiscount) || 0);
              const manualDisc = manualDiscountType === '%' ? Math.round(paymentOrder.remaining_balance * (manualNum / 100) * 100) / 100 : manualNum;
              const finalAmt = Math.max(0, paymentOrder.remaining_balance - couponDisc - manualDisc);
              return (
                <>
                  <p className="text-[11px] font-black uppercase tracking-widest text-emerald-600">Remaining Amount</p>
                  <p className={`mt-1 font-black text-emerald-800 ${(couponDisc > 0 || manualDisc > 0) ? 'text-xl line-through opacity-60' : 'text-4xl'}`}>{formatCurrency(paymentOrder.remaining_balance)}</p>
                  {(couponDisc > 0 || manualDisc > 0) && (
                    <>
                      <div className="mt-2 space-y-0.5 text-xs text-emerald-700">
                        {couponDisc > 0 && <p>Coupon {appliedCoupon!.code} ({appliedCoupon!.percentage}%): -{formatCurrency(couponDisc)}</p>}
                        {manualDisc > 0 && <p>Manual Discount: -{formatCurrency(manualDisc)}</p>}
                      </div>
                      <p className="mt-3 text-3xl font-black text-emerald-950">You Pay: {formatCurrency(finalAmt)}</p>
                    </>
                  )}
                </>
              )
            })()}
          </div>
          <div className="space-y-4">
            <Field label="Coupon Code (Optional)">
              <div className="flex gap-2">
                {appliedCoupon ? (
                  <div className="flex flex-1 items-center justify-between rounded-xl bg-violet-50 px-3 py-2.5 text-sm font-black text-violet-700">
                    <span>{appliedCoupon.code} — {appliedCoupon.percentage}% OFF</span>
                    <button type="button" onClick={removeCoupon} className="ml-2 text-red-500 hover:text-red-700 cursor-pointer"><X size={14}/></button>
                  </div>
                ) : (
                  <>
                    <input list="adv-coupon-list" className={`${inputClass} flex-1`} value={couponInput} onChange={e=>{setCouponInput(e.target.value.toUpperCase());setCouponError('')}} placeholder="Enter code" />
                    <datalist id="adv-coupon-list">{availableCoupons.map(c=><option key={c.code} value={c.code}/>)}</datalist>
                    <button type="button" onClick={applyCoupon} className="rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-black text-white hover:bg-violet-700 cursor-pointer transition">Apply</button>
                  </>
                )}
              </div>
              {couponError && <p className="mt-1 text-xs font-semibold text-red-600">{couponError}</p>}
            </Field>
            <Field label="Manual Discount">
              <div className="flex gap-2 items-center">
                <select value={manualDiscountType} onChange={e=>setManualDiscountType(e.target.value as 'rm'|'%')} className="rounded-xl border border-[#E5E7EB] bg-white px-3 py-2.5 text-sm font-black text-[#273126] outline-none focus:border-[#7e22ce] focus:ring-2 focus:ring-violet-100 cursor-pointer">
                  <option value="rm">₹</option>
                  <option value="%">%</option>
                </select>
                <input type="number" min="0" step="0.01" className={`${inputClass} flex-1`} value={manualDiscount} onChange={e=>setManualDiscount(e.target.value)} placeholder="0" />
              </div>
            </Field>
            <Field label="Payment Method">
              <select className={inputClass} value={paymentForm.method} onChange={e=>setPaymentForm({...paymentForm,method:e.target.value as AdvancePaymentMethod})}>
                {ADVANCE_PAYMENT_METHODS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </Field>
            {paymentForm.method === 'upi' && (() => {
              const share = (n: number) => Math.round(paymentOrder.remaining_balance * (n / 100) * 100) / 100
              const coupon = appliedCoupon ? share(appliedCoupon.percentage) : 0
              const typed = Math.max(0, Number(manualDiscount) || 0)
              const due = Math.max(0, paymentOrder.remaining_balance - coupon - (manualDiscountType === '%' ? share(typed) : typed))
              return <UpiCollect amount={due} name={paymentOrder.customer_name} phone={paymentOrder.phone} via={upiVia} onVia={setUpiVia} heading="Collect the balance," />
            })()}
            <Field label="Payment Notes">
              <textarea className={inputClass} value={paymentForm.remarks} onChange={e=>setPaymentForm({...paymentForm,remarks:e.target.value})} placeholder="Notes about this payment (optional)"/>
            </Field>
            <p className="mt-2 rounded-xl bg-amber-50 p-3 text-[11px] font-semibold text-amber-800">Confirmation marks the order Completed, creates one official invoice, and recognizes the full {formatCurrency(paymentOrder.total_amount)} as revenue.</p>
            <button disabled={saving} className="mt-5 w-full rounded-xl bg-emerald-600 py-3.5 font-black text-white shadow-lg shadow-emerald-600/30 transition-transform active:scale-95 disabled:opacity-50 cursor-pointer hover:bg-emerald-700">
              {saving?'Processing...':'Confirm Final Payment'}
            </button>
          </div>
        </form>
      </div>,
      document.body
    )}

    {selected && createPortal(
      <div className="fixed inset-0 z-[9999] flex justify-end bg-black/60 backdrop-blur-xs animate-in fade-in duration-150" style={overlayStyle}>
        {/* Backdrop click dismiss */}
        <div className="absolute inset-0" onClick={() => setSelected(null)} />

        {/* Drawer Panel covering full view height */}
        <div className="relative z-10 w-full max-w-xl bg-white shadow-2xl flex flex-col border-l border-accent-light animate-in slide-in-from-right duration-200" style={{ height: vvh ? `${vvh}px` : '100dvh' }}>
          {/* Sticky Drawer Header */}
          <div className="shrink-0 px-6 py-4 border-b border-gray-200 bg-[#0A0A0A] text-white flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#1A1A1A] border border-accent flex items-center justify-center text-accent shrink-0">
                <FileText size={18} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-black text-accent tracking-wider font-mono">{selected.deposit_id}</span>
                  <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded border ${STATUS_STYLES[selected.status]}`}>
                    {STATUS_LABELS[selected.status]}
                  </span>
                </div>
                <h3 className="text-base font-black text-white tracking-wide">Order Details</h3>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors cursor-pointer shrink-0"
              title="Close (Esc)"
            >
              <X size={16} />
            </button>
          </div>

          {/* Scrollable Drawer Body */}
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            <div className="grid grid-cols-2 gap-3">
              {[
                ['Customer', selected.customer_name],
                ['Phone', formatPhone(selected.phone)],
                ['Address', selected.address || '-'],
                ['Product', selected.product_name],
                ['Category', selected.category || '-'],
                ['Total', formatCurrency(selected.total_amount)],
                ['Deposit Paid', formatCurrency(selected.deposit_amount)],
                ['Remaining Balance', formatCurrency(selected.remaining_balance)],
                ['Delivery Date', new Date(`${selected.expected_delivery_date}T00:00:00`).toLocaleDateString('en-IN')],
                ['Created Date', new Date(selected.created_at).toLocaleDateString('en-IN')],
                ['Created Time', new Date(selected.created_at).toLocaleTimeString('en-IN')],
                ['Created By', selected.created_by_name || '-'],
                ['Current Status', STATUS_LABELS[selected.status]],
                ['Invoice Number', selected.invoice_number || 'Not generated'],
                ['Reference No', selected.reference_number || '—'],
              ].map(([k, v]) => (
                <div key={k} className="rounded-xl bg-[#F8F7F4] p-3 border border-gray-100">
                  <p className="text-[10px] font-black uppercase text-[#858C83]">{k}</p>
                  <p className="mt-1 break-words text-sm font-bold text-[#273126]">{v}</p>
                </div>
              ))}
            </div>

            {selected.remarks && (
              <div className="rounded-xl border border-violet-200 bg-violet-50 p-3.5">
                <p className="text-[10px] font-black uppercase text-violet-600">Remarks</p>
                <p className="mt-1 text-sm text-[#273126] font-medium">{selected.remarks}</p>
              </div>
            )}

            {selected.description && (
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5">
                <p className="text-[10px] font-black uppercase text-[#858C83]">Description</p>
                <p className="mt-1 text-sm text-gray-800">{selected.description}</p>
              </div>
            )}

            <div>
              <h4 className="text-sm font-black text-gray-900">Quick Timeline Updates</h4>
              <div className="mt-2 flex flex-wrap gap-2">
                {[
                  ['order_confirmed', 'Order Confirmed'],
                  ['order_packed', 'Order Packed'],
                  ['ready_for_delivery', 'Ready for Delivery'],
                  ['customer_contacted', 'Customer Contacted'],
                  ['delivered', 'Delivered'],
                ].map(([type, label]) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => void addEvent(selected, type, label)}
                    className="rounded-lg border border-violet-200 bg-violet-50 hover:bg-violet-100 px-3 py-2 text-xs font-black text-violet-700 transition cursor-pointer"
                  >
                    + {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <h4 className="text-sm font-black text-gray-900">Payment History</h4>
              <div className="mt-2 space-y-2">
                {payments.length === 0 ? (
                  <p className="text-xs text-gray-400 italic">No payments recorded yet.</p>
                ) : (
                  payments.map((payment) => (
                    <div key={payment.id} className="flex justify-between items-center rounded-xl bg-emerald-50 border border-emerald-100 p-3 text-sm">
                      <span className="font-bold capitalize text-emerald-900">{payment.payment_type} — {advanceMethodLabel(payment.payment_method)}</span>
                      <span className="font-black text-emerald-800">{formatCurrency(Number(payment.amount))}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div>
              <h4 className="text-sm font-black text-gray-900">Order Timeline</h4>
              <div className="mt-3 border-l-2 border-violet-200 pl-4 space-y-4">
                {timeline.length === 0 ? (
                  <p className="text-xs text-gray-400 italic">No timeline events recorded.</p>
                ) : (
                  timeline.map((event) => (
                    <div key={event.id} className="relative pb-2 before:absolute before:-left-[21px] before:top-1.5 before:h-2.5 before:w-2.5 before:rounded-full before:bg-violet-600">
                      <p className="text-sm font-black text-gray-900">{event.label}</p>
                      <p className="text-xs text-[#81887F]">{new Date(event.created_at).toLocaleString('en-IN')}</p>
                      {event.remarks && <p className="mt-1 text-xs text-gray-600 bg-white/70 p-2 rounded-lg border border-gray-100">{event.remarks}</p>}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Sticky Drawer Footer */}
          <div
            className="shrink-0 px-6 py-4 border-t border-gray-200 bg-accent-soft flex items-center justify-between gap-3 sticky bottom-0 z-20"
            style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
          >
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => downloadFile(selected.status === 'completed' ? invoiceFile(selected) : advanceReceiptPdf(selected))}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-700 hover:bg-gray-100 cursor-pointer transition shadow-xs"
                title={selected.status === 'completed' ? 'Download PDF Invoice' : 'Download PDF Receipt'}
              >
                <Download size={14} /> PDF
              </button>
              <button
                type="button"
                onClick={() => selected.status === 'completed' ? whatsappInvoice(selected) : whatsappDepositReceipt(selected)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold hover:bg-emerald-100 cursor-pointer transition shadow-xs"
                title="Share via WhatsApp"
              >
                <MessageCircle size={14} /> WhatsApp
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteOrder(selected)}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-red-50 text-red-600 border border-red-200 text-xs font-bold hover:bg-red-100 cursor-pointer transition shadow-xs disabled:opacity-40"
                title={selected.status === 'completed' ? 'Delete Order & Remove from Revenue' : 'Delete Advance Order'}
              >
                <Trash2 size={14} /> Delete
              </button>
            </div>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="px-5 py-2 rounded-xl bg-[#0A0A0A] text-white text-xs font-black hover:bg-gray-800 cursor-pointer transition"
            >
              Close
            </button>
          </div>
        </div>
      </div>,
      document.body
    )}
  </div>
}
