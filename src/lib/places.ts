// Pesquisa de locais reais em Moçambique (OpenStreetMap): sugestões ao escrever (Photon)
// e "usar a minha localização" (Nominatim reverse). Gratuito; dados do interior podem ser limitados.
import type { GeoPoint } from './geo'

export interface PlaceSuggestion { label: string; sub: string; lat: number; lng: number }

const MZ_BBOX = '30.2,-26.9,41.0,-10.4'          // oeste,sul,leste,norte
const BIAS = { lat: -25.9692, lon: 32.5732 }       // Maputo (favorece resultados próximos)

interface PhotonFeature {
  geometry: { coordinates: [number, number] }
  properties: { name?: string; street?: string; housenumber?: string; district?: string; suburb?: string; city?: string; county?: string; state?: string; countrycode?: string; osm_value?: string }
}

export async function searchPlaces(query: string, signal?: AbortSignal): Promise<PlaceSuggestion[]> {
  const q = query.trim()
  if (q.length < 3) return []
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=12&bbox=${MZ_BBOX}&lat=${BIAS.lat}&lon=${BIAS.lon}`
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } })
  if (!res.ok) return []
  const json = (await res.json()) as { features?: PhotonFeature[] }
  const seen = new Set<string>()
  const out: PlaceSuggestion[] = []
  for (const f of json.features ?? []) {
    const p = f.properties
    // só Moçambique: a caixa geográfica inclui partes do Malawi, Zimbabué, etc., por isso o país tem de ser confirmado
    if (p.countrycode?.toUpperCase() !== 'MZ') continue
    const [lng, lat] = f.geometry.coordinates
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue
    const street = [p.street, p.housenumber].filter(Boolean).join(' ')
    const label = p.name || street || p.suburb || p.city || ''
    if (!label) continue
    const sub = [p.name && street ? street : '', p.suburb || p.district, p.city || p.county, p.state].filter(Boolean).join(', ')
    const key = `${label}|${sub}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ label, sub, lat, lng })
  }
  return out.slice(0, 6)
}

/** Posição actual do dispositivo (alta precisão). */
export function currentPosition(): Promise<GeoPoint & { accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('Este dispositivo não permite obter a localização.'))
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      e => reject(new Error(e.code === e.PERMISSION_DENIED
        ? 'Localização bloqueada: permite o acesso à localização no navegador.'
        : 'Não foi possível obter a localização. Tenta de novo ao ar livre.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    )
  })
}

export class OutsideMozambique extends Error {
  constructor() { super('Esta localização está fora de Moçambique. A ZOMAR só faz entregas em Moçambique.') }
}

/** Converte coordenadas num endereço legível (Nominatim reverse). Lança OutsideMozambique se o ponto for de outro país. */
export async function reverseGeocode(pt: GeoPoint): Promise<string> {
  const ctrl = new AbortController()
  const t = window.setTimeout(() => ctrl.abort(), 7000)
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&lat=${pt.lat}&lon=${pt.lng}`, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) return ''
    const j = (await res.json()) as { address?: Record<string, string>; display_name?: string }
    const a = j.address ?? {}
    if (a.country_code && a.country_code.toLowerCase() !== 'mz') throw new OutsideMozambique()
    const street = [a.road, a.house_number].filter(Boolean).join(' ')
    const area = a.suburb || a.neighbourhood || a.quarter || a.village || a.town || a.city
    const parts = [street, area, a.city || a.town || a.state].filter(Boolean)
    return [...new Set(parts)].join(', ') || (j.display_name ?? '').split(',').slice(0, 3).join(',').trim()
  } catch (e) { if (e instanceof OutsideMozambique) throw e; return '' } finally { window.clearTimeout(t) }
}
