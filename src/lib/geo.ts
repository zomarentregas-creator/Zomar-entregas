// Geocodificação do destino (OpenStreetMap/Nominatim, gratuito).
// Uso leve e pontual: uma consulta por entrega criada, só em Moçambique.
export interface GeoPoint { lat: number; lng: number }

export async function geocodeAddress(address: string): Promise<GeoPoint | null> {
  const q = address.trim()
  if (q.length < 4) return null
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), 6000)
  try {
    const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=mz&addressdetails=1&q=' + encodeURIComponent(q)
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    const rows = (await res.json()) as { lat: string; lon: string; address?: { country_code?: string } }[]
    // nunca aceitar um local de outro país (ex.: mesmo nome no Malawi)
    if (rows?.[0]?.address?.country_code && rows[0].address.country_code.toLowerCase() !== 'mz') return null
    const lat = Number(rows?.[0]?.lat), lng = Number(rows?.[0]?.lon)
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null
  } catch {
    return null
  } finally {
    window.clearTimeout(timer)
  }
}

/** Link de direcções no Google Maps. Com coordenadas é exacto; só com texto, força "Moçambique"
 *  para o Google não escolher um local homónimo noutro país (ex.: Namitete no Malawi). */
export function mapsDirectionsUrl(pt: GeoPoint | null, address: string): string {
  let dest: string
  if (pt) dest = `${pt.lat},${pt.lng}`
  else {
    const a = address.trim()
    dest = /mo[cç]ambique/i.test(a) ? a : `${a}, Moçambique`
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=driving`
}
