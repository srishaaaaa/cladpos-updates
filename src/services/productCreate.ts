import { supabase } from '../lib/supabase'
import { normalizeBarcode } from '../lib/barcode'
import { saveShowInBilling, saveVariantAlert } from './inventoryExtras'

export interface NewProductVariant {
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
