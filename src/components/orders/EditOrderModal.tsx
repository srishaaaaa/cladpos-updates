import React,{ useEffect, useMemo, useState } from 'react'
import { Pencil } from 'lucide-react'
import { useProductStore, useVariantStore } from '../../store/store'
import { buildStructuredOrderItem, calculateLineTotal, formatCurrency, normalizeStructuredOrderItem, type StructuredOrderItem } from '../../lib/retail'
import { normalizePhone } from '../../lib/phone'
import { lockScroll, unlockScroll } from '../../lib/scrollLock'
import { splitDifference, type PaymentMode, type SplitAmounts } from '../../lib/paymentModes'
import { AddItemCard, CancelButton, ErrorBanner, ItemRows, ModalFrame, Columns, BelowColumns, PaymentPicker, PrimaryButton, Section, SumRow, fieldCls, labelCls } from './modalKit'
import { updateOrderWithStock } from '../../services/orderEditService'
import { supabase } from '../../lib/supabase'
import { UpiCollect } from '../common/UpiCollect'

export interface EditableOrder {
  id: string
  invoice_no: string
  customer_name: string
  phone: string
  address: string
  items: Record<string, unknown>[]
  discount_amount: number
  manual_discount_amount: number
  delivery_charge: number
  total_gst: number
  payment_mode: string
  remarks?: string
  reference_number?: string
}

export interface SavedOrderEdit {
  customer_name: string
  phone: string
  address: string
  items: StructuredOrderItem[]
  total: number
  delivery_charge: number
  manual_discount_amount: number
  payment_mode: string
  remarks: string
  reference_number: string
}

type Row = StructuredOrderItem & { key: string }


const toMode = (raw: string): PaymentMode | 'keep' => {
  const v = raw.toLowerCase()
  if (v.includes('split')) return 'split'
  if (v === 'qr' || v.includes('gpay') || v.includes('upi')) return 'qr'
  if (v.includes('card')) return 'card'
  if (v.includes('cash')) return 'cash'
  return 'keep' // online / request orders: leave the payment mode alone
}

const num = (v: string): number => (v.trim() === '' ? 0 : Number(v) || 0)
const toProductId = (v: unknown): string | null => {
  const s = String(v ?? '').trim()
  return /^\d+$/.test(s) ? s : null
}

export const EditOrderModal: React.FC<{
  order: EditableOrder
  /** a bill with returns keeps its products: only customer, charges and payment can change */
  itemsLocked?: boolean
  onClose: () => void
  onSaved: (edit: SavedOrderEdit) => void
}> = ({ order, itemsLocked = false, onClose, onSaved }) => {
  const { products, fetchProducts } = useProductStore()
  const { variantsMap, fetchVariants } = useVariantStore()

  const [name, setName] = useState(order.customer_name)
  const [phone, setPhone] = useState(order.phone)
  const [address, setAddress] = useState(order.address)
  const [rows, setRows] = useState<Row[]>(() =>
    order.items.map((raw, i) => ({ ...normalizeStructuredOrderItem(raw), key: `r${i}` })),
  )
  const [delivery, setDelivery] = useState(order.delivery_charge ? String(order.delivery_charge) : '')
  const [manualDiscount, setManualDiscount] = useState(order.manual_discount_amount ? String(order.manual_discount_amount) : '')
  const initialMode = toMode(order.payment_mode)
  const [mode, setMode] = useState<PaymentMode | 'keep'>(initialMode)
  const [splitInputs, setSplitInputs] = useState({ cash: '', card: '', qr: '' })
  const [remarks, setRemarks] = useState(order.remarks || '')
  const [reference, setReference] = useState(order.reference_number || '')
  const [upiVia, setUpiVia] = useState('counter_qr')
  const [search, setSearch] = useState('')
  const [manual, setManual] = useState({ name: '', qty: '1', price: '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    lockScroll()
    void fetchProducts()
    void fetchVariants()
    return () => unlockScroll()
  }, [fetchProducts, fetchVariants])

  const subtotal = rows.reduce((sum, r) => sum + r.line_total, 0)
  const total = Math.max(0, subtotal + num(delivery) + order.total_gst - order.discount_amount - num(manualDiscount))
  const splitAmounts: SplitAmounts = { cash: num(splitInputs.cash), card: num(splitInputs.card), qr: num(splitInputs.qr) }
  const splitDiff = splitDifference(splitAmounts, total)

  const updateRow = (key: string, patch: { quantity?: number; base_price?: number; name?: string }) =>
    setRows((cur) =>
      cur.map((r) => {
        if (r.key !== key) return r
        const next = { ...r, ...patch }
        return { ...next, line_total: calculateLineTotal(next.quantity, next.unit_type, next.base_quantity, next.base_price) }
      }),
    )

  // Catalogue search: products without variants, plus every active variant as its own line
  const results = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return []
    const out: { id: string; label: string; price: number; stock: number; add: () => void }[] = []
    for (const p of products) {
      if (p.isActive === false) continue
      const variants = (variantsMap[String(p.id)] || []).filter((v) => v.isActive !== false)
      if (variants.length > 0) {
        for (const v of variants) {
          const label = `${p.name} - ${v.variantName}`
          if (!label.toLowerCase().includes(q) && !(v.barcode || '').toLowerCase().includes(q)) continue
          out.push({
            id: v.id, label, price: v.price, stock: v.stock,
            add: () => addRow(buildStructuredOrderItem({
              productId: toProductId(p.id), variantId: v.id, variantName: v.variantName, name: label,
              quantity: 1, unit: v.sizeLabel || 'piece', unitType: 'unit', baseQuantity: 1, basePrice: v.price,
              imageUrl: v.imageUrl || p.image || null, category: p.category,
            })),
          })
        }
      } else if (p.name.toLowerCase().includes(q) || (p.barcode || '').toLowerCase().includes(q)) {
        out.push({
          id: String(p.id), label: p.name, price: p.offerPrice || p.price, stock: p.stockQuantity,
          add: () => addRow(buildStructuredOrderItem({
            productId: toProductId(p.id), name: p.name, quantity: 1, unit: p.unitLabel || 'piece', unitType: 'unit',
            baseQuantity: 1, basePrice: p.offerPrice || p.price, imageUrl: p.image || null, category: p.category,
          })),
        })
      }
      if (out.length >= 8) break
    }
    return out.slice(0, 8)
  }, [search, products, variantsMap])

  function addRow(item: StructuredOrderItem) {
    setRows((cur) => {
      const same = cur.find((r) => item.variant_id ? r.variant_id === item.variant_id : !r.is_manual && r.product_id === item.product_id && r.name === item.name)
      if (same) {
        return cur.map((r) => r.key === same.key
          ? { ...r, quantity: r.quantity + 1, line_total: calculateLineTotal(r.quantity + 1, r.unit_type, r.base_quantity, r.base_price) }
          : r)
      }
      return [...cur, { ...item, key: `n${Date.now()}${cur.length}` }]
    })
    setSearch('')
  }

  const addManual = () => {
    const price = num(manual.price)
    if (!manual.name.trim() || price <= 0) return setError('Give the item a name and a price.')
    setError('')
    addRow(buildStructuredOrderItem({
      productId: null, name: manual.name.trim(), quantity: Math.max(1, Math.round(num(manual.qty) || 1)), unit: 'piece',
      unitType: 'unit', baseQuantity: 1, basePrice: price, source: 'manual', isManual: true, category: 'Unregistered',
    }))
    setManual({ name: '', qty: '1', price: '' })
  }

  const save = async () => {
    if (rows.length === 0) return setError('A bill needs at least one item.')
    if (rows.some((r) => r.quantity < 1 || r.base_price < 0)) return setError('Check the quantities and prices.')
    const trimmed = phone.trim()
    const normalizedPhone = trimmed ? normalizePhone(trimmed) : ''
    if (trimmed && !normalizedPhone) return setError('Enter a valid 10-digit mobile number, or leave it blank.')
    if (mode === 'split' && Math.abs(splitDiff) > 0.004) {
      return setError(splitDiff > 0 ? `Split amounts are short by ${formatCurrency(splitDiff)}` : `Split amounts exceed the total by ${formatCurrency(-splitDiff)}`)
    }

    setSaving(true)
    setError('')
    const paymentMethod = mode === 'keep' ? order.payment_mode : mode
    const items = rows.map(({ key: _key, ...item }) => item)
    const err = await updateOrderWithStock({
      orderId: order.id,
      customerName: name.trim(),
      phone: normalizedPhone || '',
      address: address.trim(),
      items,
      subtotal,
      total,
      deliveryCharge: num(delivery),
      manualDiscountAmount: num(manualDiscount),
      totalGst: order.total_gst,
      paymentMethod,
      splitDetails: mode === 'split' ? { ...splitAmounts } : {},
      remarks: remarks.trim(),
      referenceNumber: reference.trim(),
    })
    setSaving(false)
    if (err) return setError(err)
    // how a UPI payment came through, when UPI was chosen here
    if (mode === 'qr' || (mode === 'split' && splitAmounts.qr > 0)) {
      await supabase.from('orders').update({ upi_channel: upiVia }).eq('id', order.id)
    }
    onSaved({
      customer_name: name.trim() || order.customer_name,
      phone: normalizedPhone || '',
      address: address.trim(),
      items,
      total,
      delivery_charge: num(delivery),
      manual_discount_amount: num(manualDiscount),
      payment_mode: paymentMethod,
      remarks: remarks.trim(),
      reference_number: reference.trim(),
    })
  }

  return (
    <ModalFrame
      icon={<Pencil size={16} />}
      title={`Edit bill ${order.invoice_no}`}
      onClose={onClose}
      footer={
        <>
          <CancelButton onClick={onClose} />
          <PrimaryButton onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</PrimaryButton>
        </>
      }
    >
      {error && <ErrorBanner text={error} />}

      <Columns
        left={<>
      <Section title="Customer">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div><label className={labelCls}>Customer name</label><input className={fieldCls} value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><label className={labelCls}>Mobile number</label><input className={fieldCls} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></div>
          <div><label className={labelCls}>Address</label><input className={fieldCls} value={address} onChange={(e) => setAddress(e.target.value)} /></div>
        </div>
      </Section>

      {/* Add products: the search comes first, above the item list */}
      {itemsLocked ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-800">This bill has returns, so its products and prices are locked.</p>
      ) : (
        <AddItemCard search={search} onSearch={setSearch} results={results} manual={manual} onManual={setManual} onAddManual={addManual} />
      )}

      <Section title="Products on this bill">
        <ItemRows
          rows={rows} locked={itemsLocked} emptyText="No items. Add at least one above."
          onName={(key, name) => updateRow(key, { name })}
          onQty={(key, n) => updateRow(key, { quantity: Math.max(0, Math.round(n)) })}
          onPrice={(key, n) => updateRow(key, { base_price: Math.max(0, n) })}
          onRemove={(key) => setRows((cur) => cur.filter((x) => x.key !== key))}
        />
      </Section>
        </>}
        right={<>
        <Section title="Charges">
          <div className="grid grid-cols-2 gap-2">
            <div><label className={labelCls}>Delivery charge (₹)</label><input type="number" min="0" className={`${fieldCls} text-right`} value={delivery} onChange={(e) => setDelivery(e.target.value)} placeholder="0" /></div>
            <div><label className={labelCls}>Extra discount (₹)</label><input type="number" min="0" className={`${fieldCls} text-right`} value={manualDiscount} onChange={(e) => setManualDiscount(e.target.value)} placeholder="0" /></div>
          </div>
        </Section>

        <Section title="Payment">
          <PaymentPicker
            value={mode} onChange={setMode} split={splitInputs} onSplit={setSplitInputs} splitDiff={splitDiff}
            matchText="Matches the total" shortText={(n) => `Still to collect ${formatCurrency(n)}`} overText={(n) => `Over the total by ${formatCurrency(n)}`}
          />
          {initialMode === 'keep' && (
            <button type="button" onClick={() => setMode('keep')} className={`mt-2 text-[11px] font-bold underline cursor-pointer ${mode === 'keep' ? 'text-[#0A0A0A]' : 'text-gray-500'}`}>
              Keep “{order.payment_mode || 'current'}” as it is
            </button>
          )}
        </Section>

        <Section title="Notes">
          <div className="grid grid-cols-2 gap-2">
            <div><label className={labelCls}>Remarks</label><input className={fieldCls} value={remarks} onChange={(e) => setRemarks(e.target.value)} /></div>
            <div><label className={labelCls}>Reference number</label><input className={fieldCls} value={reference} onChange={(e) => setReference(e.target.value)} /></div>
          </div>
        </Section>

        <Section title="Bill total" tone="soft">
          <div className="space-y-1">
            <SumRow label="Subtotal" value={formatCurrency(subtotal)} />
            {num(delivery) > 0 && <SumRow label="Delivery" value={formatCurrency(num(delivery))} />}
            {order.total_gst > 0 && <SumRow label="GST" value={formatCurrency(order.total_gst)} />}
            {order.discount_amount > 0 && <SumRow tone="good" label="Coupon discount (kept as billed)" value={`− ${formatCurrency(order.discount_amount)}`} />}
            {num(manualDiscount) > 0 && <SumRow tone="good" label="Extra discount" value={`− ${formatCurrency(num(manualDiscount))}`} />}
            <SumRow strong label="Bill total" value={formatCurrency(total)} />
          </div>
          <p className="mt-1.5 text-[10px] font-semibold text-gray-500">Stock is adjusted for the quantity changes. The invoice number, date and status stay the same.</p>
        </Section>
        </>}
      />

      {(mode === 'qr' || (mode === 'split' && splitAmounts.qr > 0)) && (
        <BelowColumns>
          <UpiCollect wide amount={mode === 'qr' ? total : splitAmounts.qr} name={name} phone={phone} via={upiVia} onVia={setUpiVia} />
        </BelowColumns>
      )}
    </ModalFrame>
  )
}
