import { supabase } from './supabase'

const PRODUCT_IMAGE_BUCKET = 'product-images'

const sanitizeFileName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9.\-_]/g, '-')
    .replace(/-+/g, '-')

export const uploadProductImage = async (file: File) => {
  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg'
  const safeName = sanitizeFileName(file.name.replace(/\.[^/.]+$/, ''))
  const filePath = `products/${Date.now()}-${safeName}.${ext}`

  const { error: uploadError } = await supabase.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .upload(filePath, file, { upsert: false })

  if (uploadError) {
    throw uploadError
  }

  const { data } = supabase.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .getPublicUrl(filePath)

  return data.publicUrl
}

/** Uploads a membership card picture and returns its public link (sent in the WhatsApp message). */
export const uploadMemberCardImage = async (blob: Blob, memberNo: string): Promise<string> => {
  const filePath = `member-cards/${sanitizeFileName(memberNo || 'member')}-${Date.now()}.png`
  const { error } = await supabase.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .upload(filePath, blob, { upsert: false, contentType: 'image/png' })
  if (error) throw error
  return supabase.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(filePath).data.publicUrl
}

export const uploadCouponImage = async (file: File): Promise<string> => {
  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg'
  const safeName = sanitizeFileName(file.name.replace(/\.[^/.]+$/, ''))
  const filePath = `coupons/${Date.now()}-${safeName}.${ext}`

  const { error: uploadError } = await supabase.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .upload(filePath, file, { upsert: false, contentType: file.type || undefined })
  if (uploadError) throw uploadError

  return supabase.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(filePath).data.publicUrl
}
