import { supabase } from './supabase'

export interface Zone { id: string; name: string }

export async function fetchZones(): Promise<Zone[]> {
  const { data } = await supabase.from('delivery_zones').select('id, name').eq('active', true).order('sort')
  return (data ?? []) as Zone[]
}

/** Extra de distância entre zonas (cálculo no servidor). Devolve erro legível se fora da área. */
export async function fetchZoneFee(origin: string, dest: string): Promise<{ fee: number | null; error: string | null }> {
  const { data, error } = await supabase.rpc('zone_distance_fee', { p_origin: origin, p_dest: dest })
  if (error) return { fee: null, error: error.message }
  return { fee: Number(data), error: null }
}

export function zoneName(zones: Zone[], id?: string | null): string {
  const z = zones.find(x => x.id === id)
  return z ? z.name.split(' (')[0] : ''
}
