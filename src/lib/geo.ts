// Geocodificação do destino (OpenStreetMap/Nominatim, gratuito).
// Uso leve e pontual: uma consulta por entrega criada, só em Moçambique.
export interface GeoPoint { lat: number; lng: number }

export async function geocodeAddress(address: string): Promise<GeoPoint | null> {
  const q = address.trim()
  if (q.length < 4) return null
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), 6000)
  try {
    const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=mz&q=' + encodeURIComponent(q)
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    const rows = (await res.json()) as { lat: string; lon: string }[]
    const lat = Number(rows?.[0]?.lat), lng = Number(rows?.[0]?.lon)
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null
  } catch {
    return null
  } finally {
    window.clearTimeout(timer)
  }
}
