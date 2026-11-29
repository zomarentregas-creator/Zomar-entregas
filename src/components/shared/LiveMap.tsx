// Mapa com a posição do entregador (Leaflet + OpenStreetMap). Carregado sob pedido.
import { useEffect, useRef } from 'react'

interface Props { lat: number; lng: number; label?: string }

export default function LiveMap({ lat, lng, label = 'Entregador' }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const state = useRef<{ map: import('leaflet').Map; marker: import('leaflet').Marker } | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const L = (await import('leaflet')).default
      await import('leaflet/dist/leaflet.css')
      if (cancelled || !ref.current) return
      if (!state.current) {
        const map = L.map(ref.current, { zoomControl: true, attributionControl: true }).setView([lat, lng], 15)
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
        }).addTo(map)
        const icon = L.divIcon({
          className: '',
          html: '<div style="width:22px;height:22px;border-radius:50%;background:#10b981;border:3px solid #fff;box-shadow:0 0 0 4px rgba(16,185,129,.35)"></div>',
          iconSize: [22, 22], iconAnchor: [11, 11],
        })
        const marker = L.marker([lat, lng], { icon, title: label, keyboard: false }).addTo(map)
        state.current = { map, marker }
      } else {
        state.current.marker.setLatLng([lat, lng])
        state.current.map.panTo([lat, lng], { animate: true })
      }
    })()
    return () => { cancelled = true }
  }, [lat, lng, label])

  useEffect(() => () => { state.current?.map.remove(); state.current = null }, [])

  return (
    <div
      ref={ref}
      role="img"
      aria-label={`Mapa com a posição actual do ${label.toLowerCase()}`}
      className="w-full h-64 rounded-xl overflow-hidden"
      style={{ background: '#e5e7eb' }}
    />
  )
}
