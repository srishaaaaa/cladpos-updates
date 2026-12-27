import React, { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
  X,
  Settings,
  Plus,
  Trash2,
  Printer,
  Sparkles,
  Info,
  CheckCircle,
  AlertCircle,
  ChevronDown,
  ScanBarcode,
  Package,
  Type,
  Minus,
  ListChecks,
} from 'lucide-react'
import {
  type BarcodeQueueItem,
  type BarcodeSettings,
  type LabelSizeConfig,
  DEFAULT_LABEL_SIZES,
  getStoredBarcodeSettings,
  getAllLabelSizes,
  subscribeCustomSizes,
  fetchRemoteCustomSizes,
  renderBarcodeSvg,
  generateBarcodeSvgString,
  generateThermalBarcodeSvg,
  thermalBarcodeWidthMm,
  getBarcodeModuleWidth,
  normalizeBarcode,
  generateItemCode,
} from '../../lib/barcode'
import { BRAND_EN } from '../../lib/brand'
import { barcodeService } from '../../services/barcodeService'
import { fetchVariantsByProduct, type ProductVariant } from '../../services/variantService'
import { useVisualViewportHeight } from '../../hooks/useVisualViewportHeight'
import { BarcodeSettingsDrawer } from './BarcodeSettingsDrawer'
import { BarcodeSheetPreviewModal } from './BarcodeSheetPreviewModal'
import { StickerFooter } from './StickerFooter'
import { useProductStore } from '../../store/store'
import { lockScroll, unlockScroll } from '../../lib/scrollLock'

interface ProductOption {
  id: number
  name: string
  price: number
  cost_price?: number
  barcode?: string
  stock_quantity?: number
  category?: string
  has_variants?: boolean
}

export interface CreateBarcodeModalProps {
  isOpen: boolean
  onClose: () => void
  products: ProductOption[]
  preselectedProductId?: number
  preselectedVariantId?: string | null
  /** opened from an item's barcode button: its existing code can be reprinted, one label per piece in stock */
  reprintStock?: boolean
  onSuccess?: () => void
}

export const CreateBarcodeModal: React.FC<CreateBarcodeModalProps> = ({
  isOpen,
  onClose,
  products,
  preselectedProductId,
  preselectedVariantId,
  reprintStock = false,
  onSuccess,
}) => {
  // Settings
  const [settings, setSettings] = useState<BarcodeSettings>(getStoredBarcodeSettings())
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false)
  const [showSheetPreviewModal, setShowSheetPreviewModal] = useState(false)

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !showSettingsDrawer && !showSheetPreviewModal) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose, showSettingsDrawer, showSheetPreviewModal])

  // Prevent background scrolling when modal is open
  useEffect(() => {
    if (isOpen) {
      lockScroll()
    } else {
      unlockScroll()
    }
    return () => {
      unlockScroll()
    }
  }, [isOpen])

  // Current Form State (Left Column)
  const [selectedProduct, setSelectedProduct] = useState<ProductOption | null>(null)
  const [productSearch, setProductSearch] = useState('')
  const [dropdownOpen, setDropdownOpen] = useState(false)

  const [variants, setVariants] = useState<ProductVariant[]>([])
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant | null>(null)

  const [itemCode, setItemCode] = useState('')
  const [noOfLabels, setNoOfLabels] = useState<string>('1')
  const [header, setHeader] = useState(BRAND_EN)
  const [line1, setLine1] = useState('')
  const [line2, setLine2] = useState('')
  const [line3, setLine3] = useState('Discount: 0%')
  const [line4, setLine4] = useState('')

  // Queue of items to generate (Bottom Table)
  const [queue, setQueue] = useState<BarcodeQueueItem[]>([])
  // lets item selection read the queue without re-running each time it changes
  const queueRef = useRef(queue)
  useEffect(() => { queueRef.current = queue }, [queue])

  // Submission & Status
  const [generating, setGenerating] = useState(false)
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [updateStock, setUpdateStock] = useState<boolean>(false)

  // Preview SVG Ref
  const previewSvgRef = useRef<SVGSVGElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  const [allSizes, setAllSizes] = useState<LabelSizeConfig[]>(getAllLabelSizes)

  // Sync custom sizes from database and subscribe
  useEffect(() => {
    if (!isOpen) return
    fetchRemoteCustomSizes().then((remote) => {
      setAllSizes([...DEFAULT_LABEL_SIZES, ...remote])
    })
    const unsubscribe = subscribeCustomSizes((updated) => {
      setAllSizes([...DEFAULT_LABEL_SIZES, ...updated])
    })
    return unsubscribe
  }, [isOpen])

  const currentSizeConfig: LabelSizeConfig =
    allSizes.find((s) => s.id === settings.selectedSizeId) || allSizes[0]

  const isSmall = currentSizeConfig.heightMm <= 25
  const isLarge = currentSizeConfig.heightMm >= 40

  const selectProductItem = useCallback(async (prod: ProductOption, targetVariantId?: string | null) => {
    setSelectedProduct(prod)
    setProductSearch(prod.name)
    setDropdownOpen(false)

    // Set default item code (product barcode or generate new code)
    const code = prod.barcode || generateItemCode()
    setItemCode(code)
    setLine1(prod.name)
    setLine2(prod.category || '')
    setLine3(settings.showDiscount ? 'Discount: 0%' : `Price: ₹${prod.price}`)
    const reprinting = reprintStock && prod.id === preselectedProductId
    setNoOfLabels(reprinting && !prod.has_variants ? String(Math.max(1, Math.floor(Number(prod.stock_quantity ?? 0)))) : '1')
    const queued = !prod.has_variants && queueRef.current.find((it) => it.productId === prod.id && !it.variantId)
    if (queued) {
      setItemCode(queued.barcodeValue)
      setHeader(queued.header)
      setLine1(queued.line1)
      setLine2(queued.line2)
      setLine3(queued.line3)
      setLine4(queued.line4)
    }

    // Fetch variants if applicable
    if (prod.has_variants) {
      try {
        const vars = await fetchVariantsByProduct(String(prod.id))
        setVariants(vars)
        if (vars.length > 0) {
          const matched = targetVariantId ? vars.find(v => v.id === targetVariantId) : vars[0]
          const chosen = matched || vars[0]
          setSelectedVariant(chosen)
          if (chosen.barcode) setItemCode(chosen.barcode)
          if (reprinting) setNoOfLabels(String(Math.max(1, Math.floor(Number(chosen.stock ?? 0)))))
          setLine2(`Size: ${chosen.variantName}`)
          if (chosen.price) {
            setLine3(settings.showDiscount ? 'Discount: 0%' : `Price: ₹${chosen.price}`)
          }
        }
      } catch (err) {
        console.error('Failed to load variants:', err)
      }
    } else {
      setVariants([])
      setSelectedVariant(null)
    }
  }, [settings.showDiscount, reprintStock, preselectedProductId])

  // Initialize with preselected product if passed
  useEffect(() => {
    if (preselectedProductId) {
      const found = products.find((p) => p.id === preselectedProductId)
      if (found) {
        void selectProductItem(found, preselectedVariantId)
      }
    }
  }, [preselectedProductId, preselectedVariantId, products, selectProductItem])

  // Handle clicking outside the dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Update live preview SVG with dynamic dimension calculations
  useEffect(() => {
    const codeToRender = (itemCode && itemCode.trim()) || '00000000'

    // Proportional preview dimensions: fit comfortably within preview box
    const previewScale = Math.min(230 / currentSizeConfig.widthMm, 150 / currentSizeConfig.heightMm)
    const previewWidth = Math.round(currentSizeConfig.widthMm * previewScale)
    const previewHeight = Math.round(currentSizeConfig.heightMm * previewScale)
    const previewBarcodeHeight = Math.max(26, Math.round(previewHeight * 0.46))
    const codeLength = codeToRender.length
    const previewBarcodeWidth = Math.max(
      0.82,
      Math.min(1.85, Math.round(((previewWidth * 0.84) / ((codeLength + 2) * 11 + 2)) * 100) / 100)
    )

    if (previewSvgRef.current) {
      renderBarcodeSvg(previewSvgRef.current, codeToRender, {
        width: previewBarcodeWidth,
        height: previewBarcodeHeight,
        fontSize: Math.max(7, Math.round(previewHeight * 0.08)),
        displayValue: false,
        margin: 0,
      })
    }
  }, [
    itemCode,
    header,
    line1,
    line2,
    line3,
    line4,
    currentSizeConfig.id,
    currentSizeConfig.widthMm,
    currentSizeConfig.heightMm,
  ])

  // Determine if currently selected item / variant already has a barcode assigned
  const assignedBarcode = selectedVariant
    ? (selectedVariant.barcode && selectedVariant.barcode.trim().length > 0 ? selectedVariant.barcode.trim() : null)
    : (selectedProduct?.has_variants ? null : (selectedProduct?.barcode && selectedProduct.barcode.trim().length > 0 ? selectedProduct.barcode.trim() : null))

  // Reprinting labels for stock already on hand is allowed for the existing code (like Black).
  const isBarcodeAlreadyAssigned = Boolean(assignedBarcode) && !(reprintStock && selectedProduct?.id === preselectedProductId)

  const handleSelectVariant = (varId: string) => {
    const v = variants.find((item) => item.id === varId)
    if (!v) return
    setSelectedVariant(v)
    if (v.barcode) setItemCode(v.barcode)
    if (reprintStock && selectedProduct?.id === preselectedProductId) setNoOfLabels(String(Math.max(1, Math.floor(Number(v.stock ?? 0)))))
    setLine2(`Size: ${v.variantName}`)
    if (v.price) {
      setLine3(settings.showDiscount ? 'Discount: 0%' : `Price: ₹${v.price}`)
    }
  }

  const handleAssignCode = () => {
    const generated = generateItemCode()
    setItemCode(generated)
  }

  const handleAddToQueue = () => {
    if (!selectedProduct) {
      setStatusMessage({ type: 'error', text: 'Please select an item first' })
      return
    }

    // Check if item already has a barcode assigned in stock management
    if (isBarcodeAlreadyAssigned) {
      setStatusMessage({
        type: 'error',
        text: `Barcode already exists for this item (${assignedBarcode}). Please check in Stock Management.`,
      })
      return
    }

    if (!itemCode.trim()) {
      setStatusMessage({ type: 'error', text: 'Item Code / Barcode is required' })
      return
    }

    const parsedLabels = parseInt(noOfLabels.trim(), 10)
    const finalLabels = !isNaN(parsedLabels) && parsedLabels > 0 ? parsedLabels : 1

    const newItem: BarcodeQueueItem = {
      id: `queue_${Date.now()}_${Math.random()}`,
      productId: selectedProduct.id,
      productName: selectedProduct.name,
      variantId: selectedVariant?.id || null,
      variantName: selectedVariant?.variantName || undefined,
      barcodeValue: normalizeBarcode(itemCode),
      price: selectedVariant?.price || selectedProduct.price,
      costPrice: selectedProduct.cost_price || 0,
      noOfLabels: finalLabels,
      header: header.trim(),
      line1: line1.trim(),
      line2: line2.trim(),
      line3: line3.trim(),
      line4: line4.trim(),
      selected: true,
    }

    // adding the same item again updates its row (and keeps its tick) instead of duplicating it
    setQueue((prev) => {
      const same = (it: BarcodeQueueItem) => it.productId === newItem.productId && (it.variantId ?? null) === (newItem.variantId ?? null)
      return prev.some(same) ? prev.map((it) => (same(it) ? { ...newItem, id: it.id, selected: it.selected } : it)) : [...prev, newItem]
    })
    setStatusMessage(null)

    // Reset some inputs for rapid entry
    setNoOfLabels('1')
  }

  const handleRemoveQueueItem = (id: string) => {
    setQueue((prev) => prev.filter((it) => it.id !== id))
  }

  const handleUpdateQueueItem = (
    id: string,
    field: keyof BarcodeQueueItem,
    value: string | number | boolean
  ) => {
    setQueue((prev) =>
      prev.map((it) => (it.id === id ? { ...it, [field]: value } : it))
    )
  }

  const handleToggleSelectAll = (checked: boolean) => {
    setQueue((prev) => prev.map((it) => ({ ...it, selected: checked })))
  }

  const totalLabelsNeeded = queue
    .filter((it) => it.selected)
    .reduce((sum, it) => sum + (it.noOfLabels || 0), 0)

  const handleGenerateAndCommitStock = async () => {
    const selectedItems = queue.filter((it) => it.selected)
    if (selectedItems.length === 0) {
      setStatusMessage({ type: 'error', text: 'Please add and select at least one item to generate barcodes' })
      return
    }

    setGenerating(true)
    setStatusMessage(null)

    try {
      // Process all queued items sequentially or in parallel
      for (const item of selectedItems) {
        await barcodeService.receiveStockWithBarcode({
          product_id: item.productId,
          variant_id: item.variantId || null,
          quantity_received: updateStock ? item.noOfLabels : 0,
          unit_cost: item.costPrice || null,
          custom_barcode: normalizeBarcode(item.barcodeValue),
          note: updateStock
            ? `Received via Barcode Generator (${item.noOfLabels} labels)`
            : `Barcode Tagging (${item.noOfLabels} labels)`,
          created_by_name: 'Admin',
        })
      }

      setStatusMessage({
        type: 'success',
        text: updateStock
          ? `Successfully generated barcodes & added stock for ${selectedItems.length} items (${totalLabelsNeeded} total units)!`
          : `Successfully generated barcodes for ${selectedItems.length} items (${totalLabelsNeeded} labels ready)!`,
      })

      // Refresh product store so changes reflect across the app
      await useProductStore.getState().fetchProducts(true)

      onSuccess?.()
      setShowSheetPreviewModal(true)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to generate barcodes'
      setStatusMessage({ type: 'error', text: msg })
    } finally {
      setGenerating(false)
    }
  }

  // Filter products for searchable dropdown
  const filteredProducts = products.filter((p) =>
    p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
    (p.barcode && p.barcode.toLowerCase().includes(productSearch.toLowerCase()))
  )

  const printQueueDirectly = () => {
    const selectedItems = queue.filter((it) => it.selected)
    if (selectedItems.length === 0) return

    const isThermal = settings.printerType === 'label'
    const isSmall = currentSizeConfig.heightMm <= 25
    const barcodeHeightPx = Math.max(16, Math.round(currentSizeConfig.heightMm * 0.32 * 3.7795))
    const barcodeFontSize = Math.max(6, Math.min(9.5, Math.round(currentSizeConfig.heightMm * 0.20 * 10) / 10))
    const barcodeAvailableWidthMm = (currentSizeConfig.widthMm - (isSmall ? 4 : 3.2)) * 0.97
    const barcodeWidths = new Map<string, number>()
    if (!isThermal) {
      for (const item of selectedItems) {
        const moduleWidth = getBarcodeModuleWidth(item.barcodeValue, barcodeAvailableWidthMm, {
          height: barcodeHeightPx,
          fontSize: barcodeFontSize,
          font: 'Arial, sans-serif',
          margin: 0,
          marginLeft: 10,
          marginRight: 10,
          textMargin: 1.5,
          displayValue: true,
        })
        if (moduleWidth === null) {
          alert(`Barcode "${item.barcodeValue}" is too dense for the selected sticker size. Choose a wider label or use a shorter barcode.`)
          return
        }
        barcodeWidths.set(item.barcodeValue, moduleWidth)
      }
    }
    const thermalBarcodes = new Map<string, string>()
    if (isThermal) {
      for (const item of selectedItems) {
        const svg = generateThermalBarcodeSvg(item.barcodeValue, thermalBarcodeWidthMm(currentSizeConfig.widthMm))
        if (!svg) {
          alert(`Barcode "${item.barcodeValue}" is too long for the selected sticker size. Choose a wider label or use a shorter barcode.`)
          return
        }
        thermalBarcodes.set(item.barcodeValue, svg)
      }
    }

    try {
      // Build printable HTML sheet for thermal / regular printer
      const iframe = document.createElement('iframe')
      iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;'
      iframe.setAttribute('aria-hidden', 'true')
      iframe.setAttribute('tabindex', '-1')
      iframe.setAttribute('data-gramm', 'false')
      iframe.setAttribute('data-gramm_editor', 'false')
      iframe.setAttribute('data-enable-grammarly', 'false')
      iframe.setAttribute('spellcheck', 'false')
      document.body.appendChild(iframe)

      const doc = iframe.contentWindow?.document
      if (!doc) {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe)
        return
      }

    const isLarge = currentSizeConfig.heightMm >= 40

    const headerFontSize = isSmall ? '7pt' : isLarge ? '10.5pt' : '8.5pt'
    const tagFontSize = isSmall ? '5.5pt' : isLarge ? '8.5pt' : '7pt'
    const priceFontSize = isSmall ? '8pt' : isLarge ? '12pt' : '9.5pt'
    const stickerPadding = isThermal
      // Roll printers can't print the outer ~1.3 mm of the roll, so keep content clear of the label edges
      ? (isSmall ? '2.4mm 2mm' : '2.4mm 2.4mm')
      : (isSmall ? '0.8mm 2mm' : '1.0mm 1.6mm')

    // Generate individual sticker cards HTML with pre-rendered SVGs
    const allStickers: string[] = []
    selectedItems.forEach((item) => {
      const count = Math.max(1, item.noOfLabels)
      const fullTitle = `${item.productName}${item.variantName ? ` (${item.variantName})` : ''}`
      const svgMarkup = isThermal ? '' : generateBarcodeSvgString(item.barcodeValue, {
        width: barcodeWidths.get(item.barcodeValue) ?? undefined,
        height: barcodeHeightPx,
        fontSize: barcodeFontSize,
        font: 'Arial, sans-serif',
        margin: 0,
        marginLeft: 10,
        marginRight: 10,
        marginBottom: 2,
        textMargin: 1.5,
        displayValue: true,
      })
      const thermalSvg = thermalBarcodes.get(item.barcodeValue) || ''
      for (let i = 0; i < count; i++) {
        allStickers.push(`
          <div class="label-sticker">
            ${settings.showCompanyName ? `<div class="header">${item.header || BRAND_EN}</div>` : ''}
            ${isThermal
              ? `<div class="barcode-box thermal" style="width:${thermalBarcodeWidthMm(currentSizeConfig.widthMm)}mm;max-width:none;margin-left:0;margin-right:0;flex-shrink:0">${thermalSvg}<div class="bc-text">${item.barcodeValue}</div></div>`
              : `<div class="barcode-box">${svgMarkup}</div>`}
            <div class="footer">
              <span class="product-name">${settings.showItemName ? fullTitle : item.line2 || ''}</span>
              ${settings.showSalePrice ? `<span class="price">₹${item.price}</span>` : ''}
            </div>
          </div>
        `)
      }
    })

    // Group stickers into rows of `labelsPerRow` so 2-up (or 3-up) roll presets place
    // labels side-by-side instead of forcing a new page after every single sticker.
    const labelsPerRow = Math.max(1, currentSizeConfig.labelsPerRow || 1)
    const gapMm = currentSizeConfig.horizontalGapMm || 0
    const rowWidthMm = currentSizeConfig.widthMm * labelsPerRow + gapMm * (labelsPerRow - 1)
    // Page = full roll width; the label row is centred so the bare liner edges stay blank
    const pageWidthMm = Math.max(rowWidthMm, currentSizeConfig.rollWidthMm || 0)
    const sideMarginMm = (pageWidthMm - rowWidthMm) / 2
    const rowGapMm = Math.max(0, Number(settings.rowGapMm) || 0)
    const offsetXMm = Number(settings.offsetXMm) || 0
    const offsetYMm = Number(settings.offsetYMm) || 0
    // Equal space above and below, so a printer that places the print 1-2 mm early or late
    // (in either print orientation) never cuts the top or bottom line. Offset Y (Settings)
    // moves the whole content down (+) or up (-) inside the label; the barcode bars absorb it.
    const thermalTopPadMm = Math.max(0.3, Math.min(5, 2.4 + offsetYMm))
    const thermalBottomPadMm = Math.max(0.3, Math.min(5, 2.4 - offsetYMm))
    const pageHeightMm = currentSizeConfig.heightMm + rowGapMm

    let bodyContent = ''
    if (isThermal) {
      let rowsHtml = ''
      // Each .label-row is one print page with exactly `labelsPerRow` labels;
      // the last row is padded with blank labels so the columns never shift.
      for (let i = 0; i < allStickers.length; i += labelsPerRow) {
        const row = allStickers.slice(i, i + labelsPerRow)
        while (row.length < labelsPerRow) row.push('<div class="label-sticker blank"></div>')
        rowsHtml += `<div class="label-row">${row.join('')}</div>`
      }
      bodyContent = rowsHtml
    } else {
      // Regular A4 printer — flat grid, no row wrappers needed (CSS grid handles columns)
      bodyContent = `<div class="a4-container">${allStickers.join('')}</div>`
    }

    doc.open()
    doc.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>CLAD Barcode Labels</title>
          <style>
            ${
              isThermal
                ? `@media print {
              @page { size: ${pageWidthMm}mm ${pageHeightMm}mm; margin: 0; }
            }`
                : `@page { size: A4 portrait; margin: 0mm !important; }`
            }
            * {
              box-sizing: border-box;
              margin: 0;
              padding: 0;
            }
            html, body {
              margin: 0 !important;
              padding: 0 !important;
              background: #fff !important;
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            ${
              isThermal
                ? `
            .label-row {
              width: ${pageWidthMm}mm;
              padding: 0 ${sideMarginMm}mm;
              height: ${pageHeightMm}mm;
              display: grid;
              grid-template-columns: repeat(${labelsPerRow}, 1fr);
              grid-template-rows: ${currentSizeConfig.heightMm}mm;
              column-gap: ${gapMm}mm;
              break-after: page;
              page-break-after: always;
              overflow: hidden;
              ${offsetXMm !== 0 ? `position: relative; left: ${offsetXMm}mm;` : ''}
            }
            .label-row:last-child {
              break-after: auto;
              page-break-after: auto;
            }
            .label-row .label-sticker {
              padding-top: ${thermalTopPadMm}mm;
              padding-bottom: ${thermalBottomPadMm}mm;
              width: auto !important;
              max-width: none !important;
              min-width: 0;
              height: ${currentSizeConfig.heightMm}mm !important;
              overflow: hidden;
            }`
                : ''
            }
            .a4-container {
              width: 210mm;
              padding: 5mm;
              display: grid;
              grid-template-columns: repeat(${labelsPerRow}, ${currentSizeConfig.widthMm}mm);
              grid-auto-rows: ${currentSizeConfig.heightMm}mm;
              column-gap: ${gapMm}mm;
              row-gap: ${currentSizeConfig.horizontalGapMm || gapMm}mm;
            }
            .a4-container .label-sticker:nth-child(${labelsPerRow}n + 1) > * {
              position: relative;
              left: 1.5mm;
            }
            .a4-container .label-sticker:nth-child(${labelsPerRow}n + 1) .barcode-box {
              overflow: visible;
            }
            .label-sticker {
              width: ${currentSizeConfig.widthMm}mm !important;
              height: ${currentSizeConfig.heightMm}mm !important;
              max-width: ${currentSizeConfig.widthMm}mm !important;
              max-height: ${currentSizeConfig.heightMm}mm !important;
              box-sizing: border-box;
              padding: ${stickerPadding};
              display: flex;
              flex-direction: column;
              justify-content: space-between;
              align-items: center;
              text-align: center;
              overflow: hidden;
              break-inside: avoid !important;
              page-break-inside: avoid !important;
              background: #fff;
              ${!isThermal ? 'border: 0.2mm dashed #bbb;' : ''}
            }
            .header {
              font-size: ${headerFontSize};
              font-weight: 900;
              letter-spacing: 0.3px;
              text-transform: uppercase;
              line-height: 1.1;
              color: #000;
              flex-shrink: 0;
            }
            .barcode-box {
              width: 100%;
              flex: 1;
              min-height: 0;
              display: flex;
              justify-content: center;
              align-items: center;
              margin: 0.4mm 0;
              overflow: hidden;
            }
            .barcode-box svg {
              display: block;
              margin: 0 auto;
              max-width: 98%;
              max-height: 100%;
              width: auto;
              height: auto;
            }
            .barcode-box.thermal { flex-direction: column; justify-content: center; width: calc(100% + 1.2mm); margin-left: -0.6mm; margin-right: -0.6mm; }
            .barcode-box svg.bc-bars { flex: 1 1 0; min-height: 0; height: auto; max-width: none; max-height: none; }
            .bc-text { font-size: 5.5pt; line-height: 1; letter-spacing: 0.2px; margin-top: 0.3mm; color: #000; font-weight: 700; flex-shrink: 0; }
            .footer {
              width: 100%;
              display: flex;
              justify-content: space-between;
              align-items: center;
              gap: 1mm;
              border-top: 0.6pt solid #000;
              padding-top: 0.5mm;
              ${isThermal ? "padding-left: 1mm; padding-right: 1mm;" : ""}
              line-height: 1;
              flex-shrink: 0;
              font-size: ${tagFontSize};
            }
            .product-name {
              flex: 1;
              min-width: 0;
              overflow: hidden;
              text-overflow: ellipsis;
              white-space: nowrap;
              text-align: left;
              font-size: ${tagFontSize};
            }
            .tag {
              font-size: ${tagFontSize};
              font-weight: 700;
              color: #000;
            }
            .price {
              font-size: ${priceFontSize};
              font-weight: 900;
              color: #000;
            }
            .header *, .product-name, .bc-text, .footer *, .price, .mrp, .retail-tag { font-weight: 900 !important; -webkit-text-stroke: 0.25pt #000; color: #000 !important; }
          </style>
        </head>
        <body data-gramm="false">
          ${bodyContent}
        </body>
      </html>
    `)
    doc.close()

    const cleanup = () => {
      try {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe)
        }
      } catch {}
    }

    setTimeout(() => {
      try {
        if (iframe.contentWindow) {
          iframe.contentWindow.onbeforeunload = null
          iframe.contentWindow.onunload = null
          iframe.contentWindow.onafterprint = cleanup
          iframe.contentWindow.focus()
          iframe.contentWindow.print()
        }
      } catch (err) {
        console.warn('[CreateBarcodeModal] Print error:', err)
      } finally {
        setTimeout(cleanup, 2500)
      }
    }, 200)
  } catch (err) {
    console.warn('[CreateBarcodeModal] Failed to execute print:', err)
  }
}

  const vvh = useVisualViewportHeight()
  const modalHeightVar = vvh ? ({ '--modal-vvh': `${vvh}px` } as React.CSSProperties) : undefined

  if (!isOpen) return null

  const overlayStyle: React.CSSProperties = {
    ...(modalHeightVar ?? {}),
    height: vvh ? `${vvh}px` : '100dvh',
  }

  return createPortal(
    <>
      <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4 overflow-hidden animate-in fade-in duration-150" style={overlayStyle}>
        <div className="absolute inset-0" onClick={onClose} />
        <div className="relative z-10 bg-white w-full max-w-6xl h-[100dvh] max-h-[100dvh] sm:h-auto sm:max-h-[94vh] rounded-none sm:rounded-2xl border-0 sm:border border-black/10 shadow-2xl overflow-hidden flex flex-col">
          {/* TOP BAR */}
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6 border-b border-black/10 bg-white shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-accent-light via-accent to-accent-dark text-black shadow-md shadow-accent/20">
                <ScanBarcode size={19} />
              </span>
              <div className="min-w-0">
                <h2 className="text-lg font-black tracking-tight text-black leading-tight">Barcode Generator</h2>
                <p className="text-[10px] font-semibold text-black/45 truncate">Design, queue and print product labels</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSettingsDrawer(true)}
                title="Barcode Settings"
                className="hidden sm:flex items-center gap-2 rounded-full border border-accent/50 bg-accent/15 pl-1.5 pr-3 py-1 text-[10px] font-black uppercase tracking-wider text-accent-dark hover:bg-accent/25 transition-colors cursor-pointer"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-accent-dark"><Printer size={12} /></span>
                {settings.printerType === 'label' ? 'Label Printer' : 'A4 Printer'}
                <span className="h-3 w-px bg-accent-dark/30" />
                {currentSizeConfig.widthMm}×{currentSizeConfig.heightMm} mm
              </button>
              <button
                type="button"
                onClick={() => setShowSettingsDrawer(true)}
                title="Barcode Settings"
                className="w-9 h-9 rounded-xl border border-black/10 bg-white hover:bg-accent/15 hover:border-accent flex items-center justify-center text-accent-dark transition-colors cursor-pointer"
              >
                <Settings size={16} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="w-9 h-9 rounded-xl border border-black/10 bg-white hover:bg-accent-dark hover:text-white flex items-center justify-center text-black transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Status Message */}
          {statusMessage && (
            <div
              className={`px-6 py-2.5 flex items-center justify-between text-xs font-medium ${
                statusMessage.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border-b border-emerald-200'
                  : 'bg-red-50 text-red-800 border-b border-red-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {statusMessage.type === 'success' ? <CheckCircle size={15} /> : <AlertCircle size={15} />}
                <span>{statusMessage.text}</span>
              </div>
              <button
                onClick={() => setStatusMessage(null)}
                className="text-gray-500 hover:text-black font-semibold cursor-pointer"
              >
                ✕
              </button>
            </div>
          )}

          {/* WORKSPACE */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-accent-soft">
            <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-0 lg:min-h-full">
              {/* LEFT: PREVIEW STUDIO */}
              <aside className="border-b lg:border-b-0 lg:border-r border-accent/25 bg-gradient-to-b from-accent/15 via-accent/5 to-white p-4 sm:p-5">
                <div className="lg:sticky lg:top-0 space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-accent-dark">Live Label</p>
                    <span className="rounded-full border border-accent/50 bg-white px-2.5 py-0.5 font-mono text-[10px] font-bold text-accent-dark">
                      {currentSizeConfig.widthMm} × {currentSizeConfig.heightMm} mm
                    </span>
                  </div>

                  <div
                    className="relative flex min-h-[230px] flex-col items-center justify-center rounded-2xl border border-accent/40 bg-white p-4"
                    style={{ backgroundImage: 'radial-gradient(rgb(var(--accent-dark-rgb)/0.18) 1px, transparent 1px)', backgroundSize: '14px 14px' }}
                  >
                    {(() => {
                      const previewScale = Math.min(230 / currentSizeConfig.widthMm, 150 / currentSizeConfig.heightMm)
                      const previewWidthPx = Math.max(140, Math.round(currentSizeConfig.widthMm * previewScale))
                      const previewHeightPx = Math.max(90, Math.round(currentSizeConfig.heightMm * previewScale))
                      const previewBarcodeHeightPx = Math.max(26, Math.round(previewHeightPx * 0.46))

                      return (
                        <div
                          className="bg-white border border-black/10 rounded-xl p-2.5 shadow-sm flex flex-col justify-between items-center text-center relative transition-all"
                          style={{
                            width: `${previewWidthPx}px`,
                            height: `${previewHeightPx}px`,
                            boxSizing: 'border-box',
                          }}
                        >
                          {/* Company / Brand */}
                          {settings.showCompanyName && (
                            <span
                              className="font-black uppercase tracking-wider text-gray-900 leading-none truncate max-w-[78%]"
                              style={{ fontSize: `${Math.max(8, Math.round(previewHeightPx * 0.085))}px` }}
                            >
                              {header || BRAND_EN}
                            </span>
                          )}

                          {/* Barcode Graphic Box (takes ~46% height) */}
                          <div
                            className="w-full flex items-center justify-center overflow-hidden my-0.5"
                            style={{ height: `${previewBarcodeHeightPx}px` }}
                          >
                            <svg ref={previewSvgRef} className="max-w-[98%] max-h-full h-auto" />
                          </div>

                          {/* Barcode number text */}
                          <span
                            className="font-mono font-bold text-gray-800 tracking-wider leading-none"
                            style={{ fontSize: `${Math.max(7.5, Math.round(previewHeightPx * 0.075))}px` }}
                          >
                            {itemCode || '00000000'}
                          </span>

                          {/* Footer: same as the printed sticker (rule, name left, price right) */}
                          <StickerFooter
                            name={
                              settings.showItemName
                                ? (selectedProduct
                                    ? `${selectedProduct.name}${selectedVariant ? ` (${selectedVariant.variantName})` : ''}`
                                    : 'Item Name')
                                : line2
                            }
                            price={settings.showSalePrice ? (selectedVariant?.price || selectedProduct?.price || 0) : null}
                            heightPx={previewHeightPx}
                          />
                        </div>
                      )
                    })()}
                    <p className="mt-3 text-center text-[10px] font-semibold text-black/45">
                      {settings.printerType === 'label'
                        ? `Thermal roll · ${(currentSizeConfig.labelsPerRow || 1) > 1 ? `${currentSizeConfig.labelsPerRow} labels per row` : '1 label per row'}`
                        : 'Regular printer · A4 sheet layout'}
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center">
                    {[
                      ['Next Item', String(Math.max(0, parseInt(noOfLabels || '0', 10) || 0))],
                      ['In Queue', String(queue.length)],
                      ['To Print', String(totalLabelsNeeded)],
                    ].map(([k, v]) => (
                      <div key={k} className="rounded-xl border border-black/10 bg-white py-2">
                        <p className="text-base font-black text-black leading-none">{v}</p>
                        <p className="mt-1 text-[8.5px] font-black uppercase tracking-wider text-accent-dark">{k}</p>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={handleAddToQueue}
                    className={`w-full py-3.5 rounded-xl border text-[11px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      isBarcodeAlreadyAssigned
                        ? 'bg-[#FEF3C7] border-[#F59E0B]/40 text-[#92400E] cursor-not-allowed'
                        : 'bg-gradient-to-r from-accent-dark via-accent to-accent-dark border-accent text-black hover:brightness-110 shadow-lg shadow-accent/30'
                    }`}
                  >
                    <Plus size={15} /> {isBarcodeAlreadyAssigned ? 'Barcode Already Exists' : 'Add to Print Queue'}
                  </button>
                </div>
              </aside>

              {/* RIGHT: FORM + QUEUE */}
              <div className="p-4 sm:p-5 space-y-4 min-w-0">
                {/* PRODUCT */}
                <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-black">
                      <Package size={14} className="text-accent-dark" /> Product
                    </h3>
                    {selectedProduct && (
                      <span className="truncate rounded-full bg-accent/15 px-2.5 py-0.5 text-[10px] font-black text-accent-dark">
                        {selectedProduct.name}
                      </span>
                    )}
                  </div>
                  {/* Duplicate Barcode Alert Warning Banner */}
                  {isBarcodeAlreadyAssigned && (
                    <div className="p-3 bg-red-50 border-2 border-red-300 rounded-xl flex items-start gap-2.5 text-xs text-red-900 font-medium animate-in fade-in duration-150">
                      <AlertCircle size={18} className="text-red-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>Barcode already exists for this item:</span>
                          <span className="font-mono bg-white px-2 py-0.5 rounded border border-red-300 text-red-950 font-semibold">
                            {assignedBarcode}
                          </span>
                        </div>
                        <p className="text-[11px] text-red-700 font-semibold mt-1">
                          Barcode already exists. Please check in Stock Management to view, print, or manage this SKU.
                        </p>
                      </div>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 first:mt-0">
                    <div className="relative" ref={dropdownRef}>
                      <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        Item Name <span className="text-red-500">*</span>
                      </label>
                      <div
                        onClick={() => setDropdownOpen(true)}
                        className="w-full h-10 px-3 rounded-xl border border-black/10 bg-white flex items-center justify-between cursor-pointer focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20"
                      >
                        <input
                          id="barcode-product-search"
                          name="productSearch"
                          type="text"
                          placeholder="Enter / Select Item Name"
                          value={productSearch}
                          onChange={(e) => {
                            setProductSearch(e.target.value)
                            setDropdownOpen(true)
                          }}
                          className="w-full text-xs font-semibold text-black bg-transparent outline-none placeholder:font-medium placeholder:text-gray-400"
                        />
                        <ChevronDown size={14} className="text-gray-400 shrink-0" />
                      </div>

                      {/* Dropdown Menu with Visual Markers */}
                      {dropdownOpen && (
                        <div className="absolute left-0 top-full mt-1 w-full sm:w-[420px] bg-white rounded-2xl border border-gray-300 shadow-2xl z-50 overflow-hidden animate-in fade-in duration-100">
                          {/* Product Items List */}
                          <div className="max-h-60 overflow-y-auto divide-y divide-gray-100">
                            {filteredProducts.length === 0 ? (
                              <div className="p-4 text-xs text-gray-400 text-center font-medium">
                                No matching products found.
                              </div>
                            ) : (
                              filteredProducts.map((p) => {
                                const hasExistingBarcode = Boolean(p.barcode && p.barcode.trim().length > 0)
                                return (
                                  <div
                                    key={p.id}
                                    onClick={() => selectProductItem(p)}
                                    className="p-2.5 hover:bg-[#FAFAFA] cursor-pointer flex items-center justify-between text-xs transition-colors"
                                  >
                                    <div className="min-w-0 pr-2">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <p className="font-medium text-gray-900 truncate">
                                          {p.name}
                                        </p>
                                        {hasExistingBarcode ? (
                                          <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-amber-100 text-amber-900 border border-amber-300">
                                            Barcode: {p.barcode}
                                          </span>
                                        ) : (
                                          <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                            No Barcode
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[10px] text-gray-400 font-mono mt-0.5">
                                        {p.category || 'General'}
                                      </p>
                                    </div>
                                    <div className="text-right shrink-0">
                                      <span className="font-semibold text-gray-900">₹{p.price}</span>
                                      <span className="block text-[10px] text-gray-500 font-semibold">
                                        Stock: {p.stock_quantity ?? 0}
                                      </span>
                                    </div>
                                  </div>
                                )
                              })
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                    <div>
                      <label htmlFor="barcode-item-code" className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        Item Code <span className="text-red-500">*</span>
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="barcode-item-code"
                          name="itemCode"
                          type="text"
                          required
                          placeholder="Enter Item Code"
                          value={itemCode}
                          onChange={(e) => setItemCode(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl border border-black/10 bg-white text-xs font-semibold text-black outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
                        />
                        <button
                          type="button"
                          onClick={handleAssignCode}
                          className="shrink-0 px-3.5 h-10 rounded-xl border border-accent bg-accent/15 text-[10px] font-black uppercase tracking-wider text-accent-dark hover:bg-accent-dark hover:border-accent-dark hover:text-white transition-colors cursor-pointer"
                        >
                          Assign Code
                        </button>
                      </div>
                    </div>
                  </div>
                  {/* If product has variants, show variant picker & Add All Variants button */}
                  {variants.length > 0 && (
                    <div className="mt-3 p-3 bg-amber-50/70 border border-amber-200 rounded-xl space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-black uppercase tracking-wider text-amber-900">
                          Select Variant / Size ({variants.length} available)
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            if (!selectedProduct) return
                            const unassignedVariants = variants.filter(
                              (v) => !v.barcode || !v.barcode.trim()
                            )

                            if (unassignedVariants.length === 0) {
                              setStatusMessage({
                                type: 'error',
                                text: `All variants for "${selectedProduct.name}" already have barcodes assigned. Please check in Stock Management.`,
                              })
                              return
                            }

                            const itemsToAdd: BarcodeQueueItem[] = unassignedVariants.map((v) => ({
                              id: `queue_${Date.now()}_${v.id}_${Math.random()}`,
                              productId: selectedProduct.id,
                              productName: selectedProduct.name,
                              variantId: v.id,
                              variantName: v.variantName,
                              barcodeValue: generateItemCode(),
                              price: v.price || selectedProduct.price,
                              costPrice: selectedProduct.cost_price || 0,
                              noOfLabels: parseInt(noOfLabels, 10) || 1,
                              header: header || BRAND_EN,
                              line1: selectedProduct.name,
                              line2: `Size: ${v.variantName}`,
                              line3: settings.showDiscount ? 'Discount: 0%' : `Price: ₹${v.price || selectedProduct.price}`,
                              line4: line4.trim(),
                              selected: true,
                            }))

                            setQueue((prev) => [...prev, ...itemsToAdd])

                            if (unassignedVariants.length < variants.length) {
                              const skipped = variants.length - unassignedVariants.length
                              setStatusMessage({
                                type: 'success',
                                text: `Added ${unassignedVariants.length} new variants to queue. Skipped ${skipped} variant(s) that already have barcodes.`,
                              })
                            } else {
                              setStatusMessage({
                                type: 'success',
                                text: `Added all ${variants.length} variants for "${selectedProduct.name}" to the queue!`,
                              })
                            }
                          }}
                          className="px-2.5 py-1 rounded-md bg-accent-dark text-white border border-accent-dark text-[10px] font-black uppercase tracking-wider hover:brightness-90 transition-all flex items-center gap-1 cursor-pointer shadow-xs"
                        >
                          <Plus size={11} /> Add Unassigned Variants ({variants.filter(v => !v.barcode?.trim()).length})
                        </button>
                      </div>
                      <select
                        value={selectedVariant?.id || ''}
                        onChange={(e) => handleSelectVariant(e.target.value)}
                        className="w-full h-9 px-3 rounded-lg border border-amber-300 bg-white text-xs font-bold text-gray-900 outline-none"
                      >
                        {variants.map((v) => {
                          const hasVarBarcode = Boolean(v.barcode && v.barcode.trim())
                          return (
                            <option key={v.id} value={v.id}>
                              {v.variantName} {hasVarBarcode ? `— [Barcode: ${v.barcode}] (Already Assigned)` : '— [No Barcode]'} — ₹{v.price} — Stock: {v.stock}
                            </option>
                          )
                        })}
                      </select>
                    </div>
                  )}
                </section>

                {/* LABEL TEXT */}
                <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
                  <h3 className="mb-3 flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-black">
                    <Type size={14} className="text-accent-dark" /> Label Text
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)] gap-3">
                    <div>
                      <label htmlFor="barcode-no-of-labels" className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        No of Labels <span className="text-red-500">*</span>
                      </label>
                      <div className="flex h-10 items-center rounded-xl border border-black/10 bg-white focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
                        <button type="button" aria-label="Fewer labels" onClick={() => setNoOfLabels(String(Math.max(1, (parseInt(noOfLabels || '0', 10) || 0) - 1)))} className="flex h-full w-9 items-center justify-center text-black/50 hover:text-accent-dark cursor-pointer"><Minus size={13} /></button>
                        <input
                          id="barcode-no-of-labels"
                          name="noOfLabels"
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          placeholder="1"
                          value={noOfLabels}
                          onChange={(e) => setNoOfLabels(e.target.value.replace(/[^0-9]/g, ''))}
                          className="w-full min-w-0 bg-transparent text-center text-sm font-black text-black outline-none"
                        />
                        <button type="button" aria-label="More labels" onClick={() => setNoOfLabels(String((parseInt(noOfLabels || '0', 10) || 0) + 1))} className="flex h-full w-9 items-center justify-center text-black/50 hover:text-accent-dark cursor-pointer"><Plus size={13} /></button>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="barcode-header" className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Header</label>
                      <input id="barcode-header" name="barcodeHeader" type="text" placeholder="Enter Header" value={header} onChange={(e) => setHeader(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-black/10 bg-white text-xs font-semibold text-black outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" />
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {([
                      ['line1', 'Line 1', line1, setLine1],
                      ['line2', 'Line 2', line2, setLine2],
                      ['line3', 'Line 3', line3, setLine3],
                      ['line4', 'Line 4', line4, setLine4],
                    ] as const).map(([id, label, value, setter]) => (
                      <div key={id}>
                        <label htmlFor={`barcode-${id}`} className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">{label}</label>
                        <input id={`barcode-${id}`} name={id} type="text" placeholder={`Enter ${label}`} value={value} onChange={(e) => setter(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-black/10 bg-white text-xs font-semibold text-black outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" />
                      </div>
                    ))}
                  </div>
                </section>

                {/* PRINT QUEUE */}
                <section className="rounded-2xl border border-black/10 bg-white shadow-sm overflow-hidden">
                  <div className="flex items-center justify-between gap-2 border-b border-black/10 px-4 py-3">
                    <h3 className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-black">
                      <ListChecks size={14} className="text-accent-dark" /> Print Queue
                      <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] text-accent-dark">{queue.length}</span>
                    </h3>
                    {queue.length > 0 && (
                      <label className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-black/60 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={queue.every((it) => it.selected)}
                          onChange={(e) => handleToggleSelectAll(e.target.checked)}
                          className="accent-accent-dark w-3.5 h-3.5 cursor-pointer"
                        />
                        Select all
                      </label>
                    )}
                  </div>

                  {queue.length === 0 ? (
                    <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
                      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-dashed border-accent/70 bg-accent/15 text-accent-dark">
                        <Sparkles size={20} />
                      </div>
                      <p className="text-xs font-black text-black">Your print queue is empty</p>
                      <p className="mt-1 text-[11px] text-black/45">Pick a product, set the label count and tap &ldquo;Add to Print Queue&rdquo;.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-black/5">
                      {queue.map((item) => (
                        <div key={item.id} className={`p-3.5 transition-colors ${item.selected ? 'bg-white' : 'bg-black/[0.02] opacity-70'}`}>
                          <div className="flex items-center gap-3">
                            <input
                              type="checkbox"
                              checked={item.selected}
                              onChange={(e) => handleUpdateQueueItem(item.id, 'selected', e.target.checked)}
                              className="accent-accent-dark w-4 h-4 shrink-0 cursor-pointer"
                            />
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-[11px] font-black text-accent-dark">
                              {item.productName.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-black text-black">{item.productName}</p>
                              <p className="truncate font-mono text-[10px] text-black/45">
                                {item.barcodeValue} {item.variantName ? `· ${item.variantName}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="hidden sm:inline text-[9px] font-black uppercase tracking-wider text-black/40">Labels</span>
                              <span className="flex w-14 h-8 items-center justify-center rounded-lg border border-accent/50 bg-accent/15 text-xs font-black text-black">
                                {item.noOfLabels}
                              </span>
                              <button type="button" onClick={() => handleRemoveQueueItem(item.id)} title="Remove from queue" aria-label={`Remove ${item.productName} from queue`}
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-black/40 hover:bg-red-50 hover:text-red-600 cursor-pointer">
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>
                          <div className="mt-2.5 grid grid-cols-2 gap-2 pl-7 sm:grid-cols-5">
                            {(['header', 'line1', 'line2', 'line3', 'line4'] as const).map((k) => (
                              <span
                                key={k}
                                title={item[k] || undefined}
                                className={`flex h-8 min-w-0 items-center rounded-lg border border-black/5 bg-black/[0.03] px-2 text-[11px] font-semibold select-none ${item[k] ? 'text-black' : 'text-black/30'}`}
                              >
                                <span className="truncate">{item[k] || (k === 'header' ? 'Header' : `Line ${k.slice(-1)}`)}</span>
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {queue.length > 0 && (
                    <div className="flex items-center justify-between border-t border-accent/30 bg-accent/15 px-4 py-2.5 text-[11px] font-bold text-accent-dark">
                      <span className="flex items-center gap-1.5"><Info size={14} /> {totalLabelsNeeded} labels needed</span>
                      <span>{queue.filter((i) => i.selected).length} of {queue.length} selected</span>
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>

          {/* MODAL FOOTER matching Screenshot 195637 */}
          <div className="px-2.5 py-2 sm:px-6 sm:py-3.5 border-t border-black/10 bg-white flex items-center justify-between shrink-0 gap-1.5 sm:gap-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]">
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1.5 sm:px-5 sm:py-2.5 rounded-xl border border-black/10 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 transition-colors cursor-pointer shrink-0"
            >
              Close
            </button>

            <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
              <label className="flex items-center gap-1 sm:gap-1.5 mr-0.5 sm:mr-2 cursor-pointer" title="Check this to automatically increase stock by the number of labels printed.">
                <input
                  type="checkbox"
                  checked={updateStock}
                  onChange={(e) => setUpdateStock(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-gray-300 text-accent-dark focus:ring-accent cursor-pointer"
                />
                <span className="text-[11px] font-medium text-gray-700 select-none hidden sm:inline">
                  Update Stock
                </span>
                <span className="text-[10px] font-medium text-gray-700 select-none sm:hidden">
                  Stock+
                </span>
              </label>

              {queue.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowSheetPreviewModal(true)}
                  className="px-2.5 py-1.5 sm:px-5 sm:py-2.5 rounded-xl border-2 border-accent-dark bg-white text-accent-dark text-[11px] font-black uppercase tracking-wider hover:bg-accent-dark/10 transition-all cursor-pointer shrink-0"
                >
                  Preview
                </button>
              )}

              <button
                type="button"
                onClick={handleGenerateAndCommitStock}
                disabled={generating || queue.filter((it) => it.selected).length === 0}
                className="px-2.5 py-1.5 sm:px-6 sm:py-2.5 rounded-xl bg-gradient-to-r from-accent-dark via-accent to-accent-dark border border-accent text-black text-[11px] font-black uppercase tracking-wider hover:brightness-110 transition-all shadow-md shadow-accent/30 flex items-center gap-1 sm:gap-2 cursor-pointer disabled:opacity-50 text-center justify-center shrink-0"
              >
                {generating ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-black/30 border-t-black rounded-full animate-spin inline-block" />
                    <span className="hidden sm:inline">Generating...</span>
                    <span className="sm:hidden">Gen...</span>
                  </>
                ) : (
                  <>
                    <Printer size={14} className="shrink-0" />
                    <span className="hidden sm:inline">Generate &amp; Print ({totalLabelsNeeded})</span>
                    <span className="sm:hidden">Print ({totalLabelsNeeded})</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Barcode Settings Drawer */}
      {showSettingsDrawer && (
        <BarcodeSettingsDrawer
          isOpen={showSettingsDrawer}
          onClose={() => setShowSettingsDrawer(false)}
          settings={settings}
          onUpdateSettings={(newSettings) => setSettings(newSettings)}
        />
      )}

      {/* Multi-Label Sheet Preview Modal */}
      {showSheetPreviewModal && (
        <BarcodeSheetPreviewModal
          isOpen={showSheetPreviewModal}
          onClose={() => setShowSheetPreviewModal(false)}
          items={queue}
          sizeConfig={currentSizeConfig}
          showCompanyName={settings.showCompanyName}
          showItemName={settings.showItemName}
          showSalePrice={settings.showSalePrice}
          onPrint={printQueueDirectly}
        />
      )}
    </>,
    document.body
  )
}
