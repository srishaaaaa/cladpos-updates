import React, { useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, ShieldCheck, Undo2 } from 'lucide-react'
import { computeRefund, exchangeSettlement, returnableLines, type OrderReturn } from '../../lib/returns'
import { ExchangeItemsEditor, type ExchangeRow } from './ExchangeItemsEditor'
import { ExchangeBillPanel } from './ExchangeBillPanel'
import { computeBill, emptyBillState, type ExchangeBillState } from '../../lib/exchangeBill'
import { formatCurrency } from '../../lib/retail'
import { splitDifference, type SplitAmounts } from '../../lib/paymentModes'
import { CancelButton, ErrorBanner, ModalFrame, Columns, BelowColumns, PaymentPicker, PrimaryButton, ReasonPicker, ReturnHistory, Section, Stepper, SumRow, fieldCls, type BillInfo, type BillTab } from './modalKit'
import { lockScroll, unlockScroll } from '../../lib/scrollLock'
import { verifyAdminPassword } from '../../lib/adminConfirm'
import { returnService } from '../../services/returnService'
import { supabase } from '../../lib/supabase'
import { UpiCollect } from '../common/UpiCollect'
import { UpiRefund } from '../common/UpiRefund'

export interface ReturnableOrder {
  id: string
  invoice_no: string
  customer_name: string
  phone?: string
  items: Record<string, unknown>[]
  discount_amount: number
  manual_discount_amount: number
  total_gst: number
  delivery_charge: number
}

export const ReturnOrderModal: React.FC<{
  order: ReturnableOrder
  previousReturns: OrderReturn[]
  /** the window header: bill number, customer, date, items and total */
  bill: BillInfo
  mode: 'return' | 'exchange'
  onTab: (tab: BillTab) => void
  /** 'admin' confirms with a tick; anyone else needs the admin password */
  role: 'admin' | 'staff' | null
  adminName: string
  onClose: () => void
  onCreated: (ret: OrderReturn) => void
}> = ({ order, previousReturns, bill, mode, onTab, role, adminName, onClose, onCreated }) => {
  const lines = useMemo(() => returnableLines(order.items, previousReturns), [order.items, previousReturns])
  const [qty, setQty] = useState<Record<number, number>>({})
  // Only the admin decides whether returned items go back into stock. Staff see the choices locked
  // (nothing is added) until the admin password is entered.
  const [adminUnlocked, setAdminUnlocked] = useState(role === 'admin')
  const [restock, setRestock] = useState<Record<number, boolean>>(() =>
    Object.fromEntries(lines.map((l) => [l.line_index, role === 'admin' && !l.is_manual])),
  )
  // 'exchange' = return items and take new ones; the difference is paid by the customer or paid back by the shop
  const [newRows, setNewRows] = useState<ExchangeRow[]>([])
  const [billState, setBillState] = useState<ExchangeBillState>(emptyBillState)
  const [method, setMethod] = useState<'cash' | 'card' | 'qr' | 'split'>('cash')
  const [splitInputs, setSplitInputs] = useState({ cash: '', card: '', qr: '' })
  const [reason, setReason] = useState('')
  const [upiVia, setUpiVia] = useState('counter_qr')
  const [adminPassword, setAdminPassword] = useState('')
  const [adminTick, setAdminTick] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    lockScroll()
    return () => unlockScroll()
  }, [])

  const picks = lines.map((l) => ({ line_index: l.line_index, quantity: qty[l.line_index] || 0, restock: Boolean(restock[l.line_index]) }))
  const refund = computeRefund(order, picks)
  const splitAmounts: SplitAmounts = {
    cash: Number(splitInputs.cash) || 0,
    card: Number(splitInputs.card) || 0,
    qr: Number(splitInputs.qr) || 0,
  }
  const isExchange = mode === 'exchange'
  const newItemsTotal = newRows.reduce((sum, r) => sum + r.line_total, 0)
  // the new bill's grand total: items - coupon - discount + GST + delivery
  const billCalc = computeBill(newItemsTotal, billState)
  const newTotal = billCalc.total
  // plain return: the same options adjust the refund (coupon/discount/delivery deducted, GST added)
  const refundCalc = computeBill(refund.refund_total, billState, -1)
  const finalRefund = isExchange ? refund.refund_total : refundCalc.total
  const settle = exchangeSettlement(refund.refund_total, newTotal)
  // the money that really changes hands: the refund (return), or the customer's extra / the shop's pay-back (exchange)
  const moneyDue = isExchange ? (settle.pay > 0 ? settle.pay : settle.back) : finalRefund
  const splitDiff = splitDifference(splitAmounts, moneyDue)
  const nothingLeft = lines.every((l) => l.available <= 0)
  const isAdmin = role === 'admin'
  const backCount = Object.values(qty).reduce((n, v) => n + v, 0)
  const availableCount = lines.reduce((n, l) => n + Math.max(0, l.available), 0)
  const selectAll = () => setQty(backCount === availableCount ? {} : Object.fromEntries(lines.map((l) => [l.line_index, Math.max(0, l.available)])))
  const ready = refund.lines.length > 0 && (!isExchange || newRows.length > 0)
  const collect = isExchange && settle.pay > 0.004
  const even = isExchange && moneyDue <= 0.004

  const unlockAdmin = async () => {
    if (!(await verifyAdminPassword(adminPassword))) return setError('Admin password is not correct.')
    setError('')
    setAdminUnlocked(true)
    setRestock(Object.fromEntries(lines.map((l) => [l.line_index, !l.is_manual])))
  }

  const submit = async () => {
    if (refund.lines.length === 0) return setError('Choose at least one item to return.')
    if (isExchange && newRows.length === 0) return setError('Add the new items the customer is taking.')
    if (isExchange && newRows.some((r) => r.base_price <= 0)) return setError('Every new item needs a price.')
    if (isExchange && newTotal <= 0) return setError('The new bill total must be more than zero. Reduce the discount.')
    if (moneyDue > 0.004 && method === 'split' && Math.abs(splitDiff) > 0.004) {
      return setError(splitDiff > 0 ? `Split amounts are short by ${formatCurrency(splitDiff)}` : `Split amounts exceed the amount by ${formatCurrency(-splitDiff)}`)
    }
    if (isAdmin ? !adminTick : !adminUnlocked) {
      return setError(isAdmin ? 'Tick the box to confirm as admin.' : 'This needs the admin. Enter the admin password and press Verify.')
    }

    setSaving(true)
    setError('')
    if (isExchange) {
      const parts = method === 'split' ? { ...splitAmounts } : {}
      const result = await returnService.createExchange({
        orderId: order.id,
        picks,
        newItems: newRows.map(({ key: _key, ...item }) => item),
        payMethod: settle.pay > 0 ? method : 'cash',
        paySplit: settle.pay > 0 ? parts : {},
        backMethod: settle.back > 0 ? method : 'cash',
        backSplit: settle.back > 0 ? parts : {},
        reason: reason.trim(),
        confirmedBy: isAdmin ? adminName || 'Admin' : 'Admin (password)',
        bill: {
          deliveryCharge: billCalc.delivery,
          couponDiscount: billCalc.couponDiscount,
          manualDiscountAmount: billCalc.manualDiscount,
          manualDiscountType: billState.manualType,
          manualDiscountValue: billCalc.manualNumeric,
          couponCode: billCalc.couponDiscount > 0 && billState.coupon ? billState.coupon.code : null,
          couponPercentage: billCalc.couponDiscount > 0 && billState.coupon ? billState.coupon.percentage : 0,
          totalGst: billCalc.totalGst,
          gstEnabled: billState.gstOn,
        },
      })
      setSaving(false)
      if (!result.data) return setError(result.error || 'Could not save the exchange.')
      // how the customer's UPI payment came through, kept on the new bill
      if (settle.pay > 0 && (method === 'qr' || (method === 'split' && splitAmounts.qr > 0)) && result.data.exchange_order_id) {
        await supabase.from('orders').update({ upi_channel: upiVia }).eq('id', result.data.exchange_order_id)
      }
      return onCreated(result.data)
    }
    const result = await returnService.create({
      orderId: order.id,
      picks,
      refundMethod: method,
      refundSplit: method === 'split' ? { ...splitAmounts } : {},
      reason: reason.trim(),
      confirmedBy: isAdmin ? adminName || 'Admin' : 'Admin (password)',
      adjust: {
        couponCode: refundCalc.couponDiscount > 0 && billState.coupon ? billState.coupon.code : null,
        couponDiscount: refundCalc.couponDiscount, manualDiscount: refundCalc.manualDiscount, gst: refundCalc.totalGst, delivery: refundCalc.delivery,
      },
    })
    setSaving(false)
    if (!result.data) return setError(result.error || 'Could not save the return.')
    onCreated(result.data)
  }

  // the admin confirmation sits under the items for a return, and beside the totals for an exchange
  const adminBlock = (
      <Section title={<><ShieldCheck size={13} className="text-accent-dark" /> Admin confirmation</>} tone="accent">
        {isAdmin ? (
          <label className="flex items-start gap-2 text-xs font-bold text-gray-800 cursor-pointer">
            <input type="checkbox" className="mt-0.5" checked={adminTick} onChange={(e) => setAdminTick(e.target.checked)} />
            {isExchange ? `I confirm this exchange (credit ${formatCurrency(refund.refund_total)}) as admin.` : `I confirm this refund of ${formatCurrency(finalRefund)} as admin.`}
          </label>
        ) : adminUnlocked ? (
          <p className="text-xs font-black text-emerald-700">Admin verified ✓ The admin can now choose which items go back into stock.</p>
        ) : (
          <>
            <p className="text-[11px] font-semibold text-gray-600 mb-2">A refund or exchange must be approved by the admin. Ask the admin to enter their password; the admin also decides whether the returned items go back into stock.</p>
            <div className="flex gap-2">
              <input type="password" className={fieldCls} value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void unlockAdmin() }} placeholder="Admin password" autoComplete="off" />
              <button type="button" onClick={() => void unlockAdmin()} className="h-8 shrink-0 px-4 rounded-lg bg-accent-dark text-white text-xs font-black cursor-pointer">Verify</button>
            </div>
          </>
        )}
      </Section>
  )

  return (
    <ModalFrame
      bill={bill}
      tab={mode}
      onTab={onTab}
      onClose={onClose}
      footer={
        <>
          <CancelButton onClick={onClose} />
          <PrimaryButton onClick={() => void submit()} disabled={saving || nothingLeft || refund.lines.length === 0 || (isExchange && newRows.length === 0)}>
            {isExchange ? <ArrowLeftRight size={14} /> : <Undo2 size={14} />}
            {saving ? 'Saving…' : isExchange ? 'Complete exchange' : backCount > 0 ? `Return & refund ${formatCurrency(finalRefund)}` : 'Process return'}
          </PrimaryButton>
        </>
      }
    >
      {error && <ErrorBanner text={error} />}

      <Columns
        left={<>
      <Section
        title={isExchange ? '1 · Coming back' : 'Items coming back'}
        right={!nothingLeft && (
          <button type="button" onClick={selectAll} className="text-[10px] font-black uppercase text-accent-dark hover:underline cursor-pointer">
            {backCount > 0 && backCount === availableCount ? 'Clear' : 'Select all'}
          </button>
        )}
      >
        {nothingLeft ? (
          <p className="text-sm font-bold text-gray-600">Everything on this bill has already been returned.</p>
        ) : (
          <>
            <div className="divide-y divide-black/5">
              {lines.map((l) => (
                <div key={l.line_index} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-black truncate" title={l.name}>{l.name}</p>
                    <p className="text-[11px] font-semibold text-black/50 tabular-nums">
                      {formatCurrency(l.unit_price)} × {l.ordered} sold{l.returned > 0 && ` · ${l.returned} already returned`}
                    </p>
                    {l.available > 0 && (
                      <label className={`mt-1 inline-flex items-center gap-1.5 text-[10px] font-bold ${l.is_manual || !adminUnlocked ? 'text-black/35' : 'text-black/70 cursor-pointer'}`}>
                        <input type="checkbox" className="h-3 w-3" disabled={l.is_manual || !adminUnlocked} checked={Boolean(restock[l.line_index]) && !l.is_manual}
                          onChange={(e) => setRestock({ ...restock, [l.line_index]: e.target.checked })} />
                        {l.is_manual ? 'Manual item (no stock)' : adminUnlocked ? 'Back to stock' : 'Stock: admin decides'}
                      </label>
                    )}
                  </div>
                  {l.available > 0 ? (
                    <Stepper value={qty[l.line_index] || 0} max={l.available} onChange={(v) => setQty({ ...qty, [l.line_index]: v })} />
                  ) : (
                    <span className="text-[11px] font-bold text-black/35">Fully returned</span>
                  )}
                </div>
              ))}
            </div>
            <p className="mt-1.5 text-[10px] font-semibold text-gray-500">Only the admin chooses whether returned items go back into stock. Untick “Add back to stock” for damaged items that cannot be sold again.</p>
          </>
        )}
      </Section>


      {isExchange && (
        <Section title="2 · Going out">
          <ExchangeItemsEditor rows={newRows} onChange={setNewRows} />
        </Section>
      )}

      <ReasonPicker value={reason} onChange={setReason} />
      {!isExchange && adminBlock}
        </>}
        right={<>
      {/* Coupon, discount, GST, delivery and the totals */}
      {!nothingLeft && (
        <>
          <Section title={isExchange ? 'New bill options' : 'Refund options'}>
            <ExchangeBillPanel refund={!isExchange} subtotal={isExchange ? newItemsTotal : refund.refund_total} state={billState} onChange={setBillState} phone={order.phone || ''} />
          </Section>

          <Section title={isExchange ? 'Settle difference' : 'Refund'} tone="soft">
            <div className="space-y-1">
              <SumRow label="Returned items" value={formatCurrency(refund.items_total)} />
              {refund.discount_share > 0 && <SumRow label="Less: their share of the bill discount" value={`− ${formatCurrency(refund.discount_share)}`} />}
              {refund.gst_share > 0 && <SumRow label="Add: their share of GST" value={`+ ${formatCurrency(refund.gst_share)}`} />}
              {isExchange ? (
                <>
                  <SumRow strong label="Credit from returned items" value={formatCurrency(refund.refund_total)} />
                  <SumRow label={`New items (${newRows.length})`} value={formatCurrency(newItemsTotal)} />
                  {billCalc.couponDiscount > 0 && <SumRow tone="good" label="Coupon" value={`− ${formatCurrency(billCalc.couponDiscount)}`} />}
                  {billCalc.manualDiscount > 0 && <SumRow tone="good" label="Discount" value={`− ${formatCurrency(billCalc.manualDiscount)}`} />}
                  {billCalc.totalGst > 0 && <SumRow label="GST" value={`+ ${formatCurrency(billCalc.totalGst)}`} />}
                  {billCalc.delivery > 0 && <SumRow label="Delivery" value={`+ ${formatCurrency(billCalc.delivery)}`} />}
                  <SumRow strong label="New bill total" value={formatCurrency(newTotal)} />
                </>
              ) : (
                <>
                  {refundCalc.couponDiscount > 0 && <SumRow tone="good" label="Less: coupon" value={`− ${formatCurrency(refundCalc.couponDiscount)}`} />}
                  {refundCalc.manualDiscount > 0 && <SumRow tone="good" label="Less: discount" value={`− ${formatCurrency(refundCalc.manualDiscount)}`} />}
                  {refundCalc.totalGst > 0 && <SumRow label="Add: GST" value={`+ ${formatCurrency(refundCalc.totalGst)}`} />}
                  {refundCalc.delivery > 0 && <SumRow label="Less: delivery" value={`− ${formatCurrency(refundCalc.delivery)}`} />}
                  <SumRow strong label="Refund to customer" value={formatCurrency(finalRefund)} />
                </>
              )}
              {order.delivery_charge > 0 && (
                <p className="pt-1 text-[10px] font-semibold text-amber-700">Delivery charge {formatCurrency(order.delivery_charge)} on the original bill is not refunded.</p>
              )}
            </div>
            <div className={`mt-3 rounded-xl px-3 py-3 text-center ${!ready ? 'bg-black/5 text-black/50' : even ? 'bg-emerald-50 text-emerald-800' : collect ? 'bg-amber-50 text-amber-900' : 'bg-accent/10 text-black'}`}>
              <p className="text-[10px] font-black uppercase tracking-wider">
                {!ready ? (isExchange ? 'Choose items both ways' : 'Choose items to return') : even ? 'Even exchange' : collect ? 'Collect from customer' : 'Refund to customer'}
              </p>
              <p className="text-2xl font-black tabular-nums mt-0.5">{formatCurrency(ready && !even ? moneyDue : 0)}</p>
            </div>
            <p className="mt-2 text-[10px] font-semibold text-black/50">
              Returned stock goes back to inventory when ticked{isExchange ? ', and exchange items come out of it' : ''}. The original invoice number and date stay the same.
            </p>
          </Section>
        </>
      )}

        {/* Refund method (or, in an exchange, how the difference is paid) */}
        {(!isExchange || (ready && moneyDue > 0.004)) ? (
          <Section title={!isExchange ? 'Refunded by' : settle.pay > 0 ? 'Collected by' : 'Refunded by'}>
            <PaymentPicker
              value={method} onChange={setMethod} split={splitInputs} onSplit={setSplitInputs} splitDiff={splitDiff}
              matchText="Matches the amount" shortText={(n) => `Still to cover ${formatCurrency(n)}`} overText={(n) => `Over the amount by ${formatCurrency(n)}`}
            />
          </Section>
        ) : (
          <Section title="Payment"><p className="text-xs font-semibold text-gray-600">{!ready ? 'Pick the items coming back and the items going out first.' : 'No money changes hands, so there is nothing to pay.'}</p></Section>
        )}

      {isExchange && adminBlock}
      <ReturnHistory returns={previousReturns} />
        </>}
      />

      {(!isExchange || (ready && moneyDue > 0.004)) && (method === 'qr' || (method === 'split' && splitAmounts.qr > 0)) && (
        <BelowColumns>
          {isExchange && settle.pay > 0 ? (
            <UpiCollect wide amount={method === 'qr' ? moneyDue : splitAmounts.qr} name={order.customer_name} phone={order.phone || ''} via={upiVia} onVia={setUpiVia} />
          ) : (
            <UpiRefund amount={method === 'qr' ? moneyDue : splitAmounts.qr} name={order.customer_name} phone={order.phone || ''} />
          )}
        </BelowColumns>
      )}
    </ModalFrame>
  )
}
