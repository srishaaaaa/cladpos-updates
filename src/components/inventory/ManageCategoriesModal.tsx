import { useEffect, useState } from 'react'
import { Loader2, Pencil, Plus, Tag, Trash2, X } from 'lucide-react'
import { inventoryService, type CategoryRecord } from '../../services/inventoryService'
import { useProductStore } from '../../store/store'

interface Props {
  onClose: () => void
  /** called after any change, so the screen behind can reload */
  onChanged?: () => void
}

const isHidden = (c: CategoryRecord) => c.name_en.trim().toLowerCase() === 'unregistered'

/** Create, rename or delete product categories (Mr.Black's "Manage Categories" popup). */
export function ManageCategoriesModal({ onClose, onChanged }: Props) {
  const [categories, setCategories] = useState<CategoryRecord[]>([])
  const [newName, setNewName] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editName, setEditName] = useState('')
  const [saving, setSaving] = useState(false)
  const fetchProducts = useProductStore((s) => s.fetchProducts)

  const refresh = async () => {
    try {
      setCategories((await inventoryService.fetchCategories()).filter((c) => !isHidden(c)))
    } catch (err) {
      console.error('Failed to refresh categories:', err)
    }
  }
  useEffect(() => { void refresh() }, [])

  const changed = async () => {
    await refresh()
    onChanged?.()
  }

  const add = async () => {
    const name = newName.trim()
    if (!name) { alert('Please enter a category name.'); return }
    if (categories.some((c) => c.name_en.toLowerCase() === name.toLowerCase())) { alert('That category already exists.'); return }
    setSaving(true)
    try {
      await inventoryService.createCategory({ name_en: name, sort_order: categories.length })
      setNewName('')
      await changed()
    } catch (err) {
      console.error('Failed to add category:', err)
      alert(err instanceof Error && err.message ? err.message : 'Could not add the category. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const saveEdit = async () => {
    if (editingId === null) return
    const name = editName.trim()
    if (!name) { alert('Category name cannot be empty.'); return }
    if (categories.some((c) => c.id !== editingId && c.name_en.toLowerCase() === name.toLowerCase())) { alert('That category already exists.'); return }
    setSaving(true)
    try {
      await inventoryService.updateCategory(editingId, { name_en: name })
      setEditingId(null)
      setEditName('')
      // renaming also updates products, so reload both lists
      await Promise.all([changed(), fetchProducts(true)])
    } catch (err) {
      console.error('Failed to rename category:', err)
      alert(err instanceof Error && err.message ? err.message : 'Could not rename the category. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const remove = async (cat: CategoryRecord) => {
    if (!window.confirm(`Delete category "${cat.name_en}"? Products already using it keep their category name.`)) return
    try {
      await inventoryService.deleteCategory(cat.id)
      await changed()
    } catch (err) {
      console.error('Failed to delete category:', err)
      alert('Could not delete the category. Please try again.')
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[110] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-[0_20px_60px_rgba(0,0,0,0.3)] border border-black/10 w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
        <div className="flex items-center justify-between p-5 border-b border-black/10">
          <div className="flex items-center gap-2">
            <Tag className="w-5 h-5 text-accent" />
            <div>
              <h3 className="text-base font-black text-black tracking-tight">Manage Categories</h3>
              <p className="text-[10px] font-semibold text-black/50">Create, rename or delete product categories</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close"
            className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-accent-dark hover:border-accent-dark hover:text-white transition-colors cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="block text-[10px] font-bold text-gray-600 uppercase tracking-widest mb-1.5">New Category</label>
              <input
                type="text"
                placeholder="e.g., Shirts, Trousers, Fabrics"
                className="w-full bg-white border border-gray-200 hover:border-gray-300 focus:border-accent rounded-lg px-3.5 py-2.5 text-sm font-semibold text-black focus:outline-none transition-colors shadow-xs"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void add() }}
              />
            </div>
            <button type="button" onClick={() => void add()} disabled={saving}
              className="py-2.5 px-4 bg-accent-dark hover:brightness-90 text-white rounded-lg font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Add
            </button>
          </div>

          <div className="border border-black/10 rounded-lg divide-y divide-black/5 max-h-[320px] overflow-y-auto">
            {categories.length === 0 ? (
              <div className="p-6 text-center text-xs font-semibold text-black/50">No categories yet. Add your first one above.</div>
            ) : (
              categories.map((cat) => (
                <div key={cat.id} className="flex items-center justify-between gap-2 p-2.5">
                  {editingId === cat.id ? (
                    <>
                      <input
                        type="text"
                        className="flex-1 min-w-0 bg-white border border-black/15 focus:border-accent rounded-lg px-3 py-1.5 text-sm font-semibold text-black focus:outline-none"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') void saveEdit() }}
                        autoFocus
                      />
                      <button type="button" onClick={() => void saveEdit()} disabled={saving}
                        className="text-[10px] font-bold text-white bg-[#16A34A] hover:bg-[#15803D] px-2.5 py-1.5 rounded uppercase tracking-wider transition-colors cursor-pointer">Save</button>
                      <button type="button" onClick={() => { setEditingId(null); setEditName('') }}
                        className="text-[10px] font-bold text-black/70 hover:text-black bg-black/5 hover:bg-black/10 px-2.5 py-1.5 rounded uppercase tracking-wider transition-colors cursor-pointer">Cancel</button>
                    </>
                  ) : (
                    <>
                      <span className="flex-1 text-sm font-bold text-black truncate">{cat.name_en}</span>
                      <button type="button" onClick={() => { setEditingId(cat.id); setEditName(cat.name_en) }}
                        className="text-[10px] font-bold text-accent-dark hover:text-white hover:bg-accent-dark border border-accent/30 px-2.5 py-1.5 rounded uppercase tracking-wider transition-colors cursor-pointer inline-flex items-center gap-1">
                        <Pencil className="w-3 h-3" /> Edit
                      </button>
                      <button type="button" onClick={() => void remove(cat)}
                        className="text-[10px] font-bold text-[#DC2626] hover:text-white hover:bg-[#DC2626] border border-[#DC2626]/30 px-2.5 py-1.5 rounded uppercase tracking-wider transition-colors cursor-pointer inline-flex items-center gap-1">
                        <Trash2 className="w-3 h-3" /> Delete
                      </button>
                    </>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
