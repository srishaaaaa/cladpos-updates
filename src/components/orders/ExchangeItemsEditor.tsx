import { AddItemCard, ItemRows } from './modalKit'
import React,{ useEffect, useMemo, useState } from 'react'
import { useProductStore, useVariantStore } from '../../store/store'
import { buildStructuredOrderItem, calculateLineTotal, type StructuredOrderItem } from '../../lib/retail'

export type ExchangeRow = StructuredOrderItem & { key: string }

const num = (v: string): number => (v.trim() === '' ? 0 : Number(v) || 0)
const toProductId = (v: unknown): string | null => (/^\d+$/.test(String(v ?? '').trim()) ? String(v).trim() : null)

/** The new items the customer takes in an exchange: search the catalogue or add a manual item. */
export const ExchangeItemsEditor: React.FC<{
  rows: ExchangeRow[]
  onChange: (rows: ExchangeRow[]) => void
}> = ({ rows, onChange }) => {
  const { products, fetchProducts } = useProductStore()
  const { variantsMap, fetchVariants } = useVariantStore()
  const [search, setSearch] = useState('')
  const [manual, setManual] = useState({ name: '', qty: '1', price: '' })

  useEffect(() => {
    void fetchProducts()
    void fetchVariants()
  }, [fetchProducts, fetchVariants])

  const withTotal = (r: ExchangeRow): ExchangeRow => ({ ...r, line_total: calculateLineTotal(r.quantity, r.unit_type, r.base_quantity, r.base_price) })

  const addRow = (item: StructuredOrderItem) => {
    const same = rows.find((r) => (item.variant_id ? r.variant_id === item.variant_id : !r.is_manual && r.product_id === item.product_id && r.name === item.name))
    if (same) onChange(rows.map((r) => (r.key === same.key ? withTotal({ ...r, quantity: r.quantity + 1 }) : r)))
    else onChange([...rows, { ...item, key: `x${Date.now()}${rows.length}` }])
    setSearch('')
  }

  const update = (key: string, patch: Partial<Pick<ExchangeRow, 'quantity' | 'base_price' | 'name'>>) =>
    onChange(rows.map((r) => (r.key === key ? withTotal({ ...r, ...patch }) : r)))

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
              productId: toProductId(p.id), variantId: v.id, variantName: v.variantName, name: label, quantity: 1,
              unit: v.sizeLabel || 'piece', unitType: 'unit', baseQuantity: 1, basePrice: v.price, imageUrl: v.imageUrl || p.image || null, category: p.category,
            })),
          })
        }
      } else if (p.name.toLowerCase().includes(q) || (p.barcode || '').toLowerCase().includes(q)) {
        out.push({
          id: String(p.id), label: p.name, price: p.offerPrice || p.price, stock: p.stockQuantity,
          add: () => addRow(buildStructuredOrderItem({
            productId: toProductId(p.id), name: p.name, quantity: 1, unit: p.unitLabel || 'piece', unitType: 'unit', baseQuantity: 1,
            basePrice: p.offerPrice || p.price, imageUrl: p.image || null, category: p.category,
          })),
        })
      }
      if (out.length >= 8) break
    }
    return out
    // addRow reads the latest rows through the closure created on each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, products, variantsMap, rows])

  const addManual = () => {
    const price = num(manual.price)
    if (!manual.name.trim() || price <= 0) return
    addRow(buildStructuredOrderItem({
      productId: null, name: manual.name.trim(), quantity: Math.max(1, Math.round(num(manual.qty) || 1)), unit: 'piece', unitType: 'unit',
      baseQuantity: 1, basePrice: price, source: 'manual', isManual: true, category: 'Unregistered',
    }))
    setManual({ name: '', qty: '1', price: '' })
  }

  return (
    <div className="space-y-2.5">
      <AddItemCard
        title="Add new item" search={search} onSearch={setSearch} results={results}
        manual={manual} onManual={setManual} onAddManual={addManual}
      />
      {rows.length > 0 && (
        <ItemRows
          rows={rows}
          onName={(key, name) => update(key, { name })}
          onQty={(key, n) => update(key, { quantity: Math.max(1, Math.round(n)) })}
          onPrice={(key, n) => update(key, { base_price: Math.max(0, n) })}
          onRemove={(key) => onChange(rows.filter((x) => x.key !== key))}
        />
      )}
    </div>
  )
}
