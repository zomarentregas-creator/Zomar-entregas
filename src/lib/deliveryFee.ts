import { supabase } from './supabase'
import { compressImage } from './deliveryProof'

export interface DeliveryPricing {
  base_fee: number
  base_kg: number
  extra_per_kg: number
  sensitive_fee: number
  max_kg: number
  deliverer_share: number
}

// Valores por omissão (iguais aos da base de dados) — usados enquanto carrega
export const DEFAULT_PRICING: DeliveryPricing = {
  base_fee: 150, base_kg: 4, extra_per_kg: 30, sensitive_fee: 30, max_kg: 20, deliverer_share: 0.8,
}

export const ITEM_CATEGORIES: { value: string; label: string }[] = [
  { value: 'roupa',      label: 'Roupa' },
  { value: 'calcado',    label: 'Calçado' },
  { value: 'eletronico', label: 'Eletrónico' },
  { value: 'acessorios', label: 'Acessórios' },
  { value: 'documentos', label: 'Documentos' },
  { value: 'outro',      label: 'Outro' },
]

export const categoryLabel = (v?: string | null) =>
  ITEM_CATEGORIES.find(c => c.value === v)?.label ?? null

/** Mesma fórmula do servidor (só para pré-visualização; o servidor é quem decide). */
export function computeFee(p: DeliveryPricing, weight: number, sensitive: boolean): number {
  return p.base_fee + p.extra_per_kg * Math.ceil(Math.max(0, weight - p.base_kg)) + (sensitive ? p.sensitive_fee : 0)
}

export async function fetchPricing(): Promise<DeliveryPricing> {
  const { data } = await supabase
    .from('delivery_pricing')
    .select('base_fee, base_kg, extra_per_kg, sensitive_fee, max_kg, deliverer_share')
    .maybeSingle()
  if (!data) return DEFAULT_PRICING
  return {
    base_fee: Number(data.base_fee), base_kg: Number(data.base_kg),
    extra_per_kg: Number(data.extra_per_kg), sensitive_fee: Number(data.sensitive_fee),
    max_kg: Number(data.max_kg), deliverer_share: Number(data.deliverer_share),
  }
}

/** Ganho do entregador: valor guardado (entregas novas) ou 80% do valor declarado (antigas). */
export function delivererEarning(d: { deliverer_earning?: number | string | null; estimated_value?: number | string | null; wait_fee?: number | string | null }): number {
  const wait = Number(d.wait_fee || 0)
  if (d.deliverer_earning != null) return Number(d.deliverer_earning) + wait
  return Math.round(Number(d.estimated_value || 0) * 0.8 * 100) / 100 + wait
}

/** Envia a foto do produto e regista-a. Devolve null se correu bem, ou a mensagem de erro. */
export async function uploadItemPhoto(deliveryId: string, file: File): Promise<string | null> {
  try {
    const blob = await compressImage(file)
    const path = `${deliveryId}/${crypto.randomUUID()}.jpg`
    const { error: upErr } = await supabase.storage
      .from('delivery-items')
      .upload(path, blob, { contentType: 'image/jpeg', upsert: false })
    if (upErr) return upErr.message
    const { data, error } = await supabase.rpc('add_delivery_item_photo', {
      p_delivery_id: deliveryId, p_path: path,
    })
    if (error) return error.message
    if (!data?.success) return data?.error || 'Não foi possível registar a foto.'
    return null
  } catch (e: any) {
    return e?.message || 'Erro ao enviar a foto.'
  }
}

/** URLs temporárias (1 h) das fotos dos produtos de várias entregas, de uma só vez. */
export async function getItemPhotoUrls(deliveryIds: string[]): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  if (!deliveryIds.length) return out
  const { data: rows } = await supabase
    .from('delivery_item_photos')
    .select('delivery_id, path')
    .in('delivery_id', deliveryIds)
    .order('created_at', { ascending: true })
  if (!rows?.length) return out
  const { data: signed } = await supabase.storage
    .from('delivery-items')
    .createSignedUrls(rows.map(r => r.path), 3600)
  const byPath = new Map<string, string>()
  signed?.forEach(s => { if (s.path && s.signedUrl) byPath.set(s.path, s.signedUrl) })
  for (const r of rows) {
    const u = byPath.get(r.path)
    if (u) (out[r.delivery_id] ||= []).push(u)
  }
  return out
}
