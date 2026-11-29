import { supabase } from './supabase'

const MAX_SIDE = 1280
const QUALITY  = 0.72

/** Reduz a foto para ~1280px JPEG (poupa dados móveis; fica bem abaixo dos 3 MB). */
export async function compressImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale  = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const w = Math.round(bitmap.width * scale)
  const h = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Não foi possível processar a foto.')
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close?.()
  const blob: Blob | null = await new Promise(res => canvas.toBlob(res, 'image/jpeg', QUALITY))
  if (!blob) throw new Error('Não foi possível processar a foto.')
  return blob
}

/** Envia a foto de prova e regista-a. Devolve null se correu bem, ou a mensagem de erro. */
export async function uploadDeliveryProof(deliveryId: string, file: File): Promise<string | null> {
  try {
    const blob = await compressImage(file)
    const path = `${deliveryId}/${crypto.randomUUID()}.jpg`
    const { error: upErr } = await supabase.storage
      .from('delivery-proofs')
      .upload(path, blob, { contentType: 'image/jpeg', upsert: false })
    if (upErr) return upErr.message
    const { data, error } = await supabase.rpc('add_delivery_proof', {
      p_delivery_id: deliveryId,
      p_path: path,
    })
    if (error) return error.message
    if (!data?.success) return data?.error || 'Não foi possível registar a foto.'
    return null
  } catch (e: any) {
    return e?.message || 'Erro ao enviar a foto.'
  }
}

/** URLs temporárias (1 h) das fotos de prova de uma entrega. */
export async function getDeliveryProofUrls(deliveryId: string): Promise<string[]> {
  const { data: rows } = await supabase
    .from('delivery_proofs')
    .select('path')
    .eq('delivery_id', deliveryId)
    .order('created_at', { ascending: true })
  if (!rows?.length) return []
  const urls: string[] = []
  for (const r of rows) {
    const { data } = await supabase.storage.from('delivery-proofs').createSignedUrl(r.path, 3600)
    if (data?.signedUrl) urls.push(data.signedUrl)
  }
  return urls
}
