import { supabase } from '../lib/supabase'
import { normalizeBarcode } from '../lib/barcode'
import { saveShowInBilling, saveVariantAlert } from './inventoryExtras'

export interface NewProductVariant {
  /** set for a size that already exists (editing) */
  id?: string
  name: string
  price: number
  /** null = no cost recorded */
  cost: number | null
  stock: number
  /** null = use the product's limit */
  alert: number | null
  barcode?: string
}

export interface NewProductInput {
  name: string
  nameTa?: string
  categoryId: number | null
  categoryName: string
  description?: string
  price: number
  cost: number | null
  stock: number
  alert: number | null
  barcode?: string
  showInBilling: boolean
  /** empty = a product without variants */
  variants: NewProductVariant[]
}

export interface NewProductResult {
  id: number
  name: string
  /** false when the database does not have the "show in billing" / size-alert columns yet */
  extrasSaved: boolean
  /** sizes that could not be saved */
  failedVariants: string[]
}

/** Creates a product with its sizes, opening stock movements and barcode entries. */
export async function createProduct(input: NewProductInput): Promise<NewProductResult> {
  const hasVariants = input.variants.length > 0
  const totalStock = hasVariants ? input.variants.reduce((s, v) => s + v.stock, 0) : input.stock
  const barcode = !hasVariants && input.barcode?.trim() ? normalizeBarcode(input.barcode) : null

  const { data: prod, error } = await supabase
    .from('products')
    .insert({
      name: input.name,
      name_ta: input.nameTa?.trim() || '',
      category: input.categoryName,
      category_id: input.categoryId,
      price: input.price,
      offer_price: input.price,
      purchase_price: input.cost,
      low_stock_alert: input.alert,
      barcode,
      description: input.description?.trim() || '',
      has_variants: hasVariants,
      stock_quantity: totalStock,
      stock: totalStock,
      is_active: true,
    })
    .select('id, name')
    .single()
  if (error || !prod) throw error || new Error('Failed to create product')

  let extrasSaved = true
  const failedVariants: string[] = []

  if (!hasVariants) {
    if (barcode) {
      await supabase.from('barcode_registry').upsert(
        { barcode_value: barcode, entity_type: 'product', product_id: prod.id, variant_id: null, is_active: true },
        { onConflict: 'barcode_value' },
      )
    }
    if (input.stock > 0) {
      await supabase.from('inventory_movements').insert({
        product_id: prod.id, variant_id: null, movement_type: 'RESTOCK', quantity_delta: input.stock,
        quantity_before: 0, quantity_after: input.stock, unit_cost: input.cost || null,
        reference_type: 'PRODUCT_CREATION', note: 'Initial received stock on product creation', created_by_name: 'Admin',
      })
    }
  }

  for (const v of input.variants) {
    const vBarcode = v.barcode?.trim() ? normalizeBarcode(v.barcode) : null
    const { data: created, error: vErr } = await supabase
      .from('product_variants')
      .insert({
        product_id: prod.id, variant_name: v.name, size_label: v.name, price: v.price,
        purchase_price: v.cost, stock: v.stock, barcode: vBarcode, is_active: true,
      })
      .select('id')
      .single()
    if (vErr || !created) { failedVariants.push(v.name); continue }

    if (vBarcode) {
      await supabase.from('barcode_registry').upsert(
        { barcode_value: vBarcode, entity_type: 'variant', product_id: prod.id, variant_id: created.id, is_active: true },
        { onConflict: 'barcode_value' },
      )
    }
    if (v.stock > 0) {
      await supabase.from('inventory_movements').insert({
        product_id: prod.id, variant_id: created.id, movement_type: 'RESTOCK', quantity_delta: v.stock,
        quantity_before: 0, quantity_after: v.stock, unit_cost: v.cost || null,
        reference_type: 'PRODUCT_CREATION', note: `Initial stock for variant ${v.name}`, created_by_name: 'Admin',
      })
    }
    if (!(await saveVariantAlert(created.id, v.alert)) && v.alert !== null) extrasSaved = false
  }

  if (!(await saveShowInBilling(prod.id, input.showInBilling)) && !input.showInBilling) extrasSaved = false

  return { id: prod.id, name: prod.name, extrasSaved, failedVariants }
}

/** Saves changes to a product. Barcodes and the Tamil name are left as they are. */
export async function updateProduct(productId: number, input: NewProductInput): Promise<NewProductResult> {
  const hasVariants = input.variants.length > 0
  const totalStock = hasVariants ? input.variants.reduce((s, v) => s + v.stock, 0) : input.stock
  let extrasSaved = true
  const failedVariants: string[] = []

  const move = async (variantId: string | null, before: number, after: number, cost: number | null, note: string) => {
    if (after === before) return
    await supabase.from('inventory_movements').insert({
      product_id: productId, variant_id: variantId, movement_type: after > before ? 'RESTOCK' : 'CORRECTION',
      quantity_delta: after - before, quantity_before: before, quantity_after: after, unit_cost: cost || null,
      reference_type: 'PRODUCT_UPDATE', note, created_by_name: 'Admin',
    })
  }

  const { data: current } = await supabase.from('products').select('stock_quantity, stock').eq('id', productId).single()
  const prevStock = current ? Number(current.stock_quantity ?? current.stock ?? 0) : 0

  const { error } = await supabase
    .from('products')
    .update({
      name: input.name,
      category: input.categoryName,
      category_id: input.categoryId,
      price: input.price,
      offer_price: input.price,
      purchase_price: input.cost,
      low_stock_alert: input.alert,
      description: input.description?.trim() || '',
      has_variants: hasVariants,
      stock_quantity: totalStock,
      stock: totalStock,
      ...(hasVariants ? { barcode: null } : {}),
    })
    .eq('id', productId)
  if (error) throw error

  const { data: existing } = await supabase.from('product_variants').select('id, stock').eq('product_id', productId).eq('is_active', true)
  const kept = new Set(input.variants.map((v) => v.id).filter(Boolean) as string[])

  if (!hasVariants) {
    await move(null, prevStock, input.stock, input.cost, 'Stock updated in product editor')
  }

  // sizes taken out of the form are switched off, keeping their sales history
  for (const old of existing || []) {
    if (kept.has(String(old.id))) continue
    await supabase.from('product_variants').update({ is_active: false }).eq('id', old.id)
    await move(String(old.id), Number(old.stock) || 0, 0, null, 'Variant removed in product editor')
  }

  for (const v of input.variants) {
    if (v.id) {
      const before = Number((existing || []).find((o) => String(o.id) === v.id)?.stock) || 0
      const { error: vErr } = await supabase
        .from('product_variants')
        .update({ variant_name: v.name, size_label: v.name, price: v.price, purchase_price: v.cost, stock: v.stock })
        .eq('id', v.id)
      if (vErr) { failedVariants.push(v.name); continue }
      await move(v.id, before, v.stock, v.cost, `Stock updated for variant ${v.name}`)
      if (!(await saveVariantAlert(v.id, v.alert)) && v.alert !== null) extrasSaved = false
    } else {
      const { data: created, error: vErr } = await supabase
        .from('product_variants')
        .insert({ product_id: productId, variant_name: v.name, size_label: v.name, price: v.price, purchase_price: v.cost, stock: v.stock, is_active: true })
        .select('id')
        .single()
      if (vErr || !created) { failedVariants.push(v.name); continue }
      await move(created.id, 0, v.stock, v.cost, `Added variant ${v.name} with stock`)
      if (!(await saveVariantAlert(created.id, v.alert)) && v.alert !== null) extrasSaved = false
    }
  }

  if (!(await saveShowInBilling(productId, input.showInBilling)) && !input.showInBilling) extrasSaved = false
  return { id: productId, name: input.name, extrasSaved, failedVariants }
}
