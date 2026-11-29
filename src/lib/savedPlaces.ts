import { supabase } from './supabase'

export interface SavedPlace {
  id: string; label: string; address: string; zone: string
  contact_name: string | null; contact_phone: string | null
}

export async function fetchPlaces(): Promise<SavedPlace[]> {
  const { data } = await supabase.from('saved_places')
    .select('id, label, address, zone, contact_name, contact_phone')
    .order('created_at', { ascending: false }).limit(20)
  return (data ?? []) as SavedPlace[]
}

export async function savePlace(p: Omit<SavedPlace, 'id'>): Promise<string | null> {
  const { error } = await supabase.from('saved_places').insert({
    label: p.label.trim(), address: p.address.trim(), zone: p.zone,
    contact_name: p.contact_name?.trim() || null, contact_phone: p.contact_phone?.trim() || null,
  })
  return error ? error.message : null
}

export async function deletePlace(id: string): Promise<void> {
  await supabase.from('saved_places').delete().eq('id', id)
}

/** Dados de uma entrega anterior, para preencher uma nova ("Repetir entrega"). */
export interface RepeatDraft {
  item_type: string; origin_address: string; destination_address: string
  origin_zone: string | null; destination_zone: string | null
  weight_kg: number | null; is_sensitive: boolean; item_category: string | null
  estimated_value: number | null; notes: string | null
}
