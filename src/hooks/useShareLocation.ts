// O entregador partilha a posição desde que aceita a entrega (ida à recolha) até concluir.
// Só partilha com a app aberta (limitação dos navegadores); mantém o ecrã
// ligado com Wake Lock quando disponível. Nada é guardado depois de concluir.
import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

export type ShareState = 'idle' | 'sharing' | 'denied' | 'unsupported'

const SEND_EVERY_MS = 6_000

export function useShareLocation(userId: string | undefined, enabled: boolean) {
  const [state, setState] = useState<ShareState>('idle')
  const [ids, setIds] = useState<string[]>([])
  const idsRef = useRef<string[]>([])
  idsRef.current = ids

  // entregas em curso do entregador (inicial + em tempo real)
  useEffect(() => {
    if (!enabled || !userId) { setIds([]); return }
    let cancelled = false
    const load = async () => {
      const { data } = await supabase.from('deliveries').select('id')
        .eq('deliverer_id', userId).in('current_status', ['accepted', 'in_progress'])
      if (!cancelled) setIds((data ?? []).map(r => r.id as string))
    }
    void load()
    const ch = supabase.channel(`share-loc-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries', filter: `deliverer_id=eq.${userId}` }, () => { void load() })
      .subscribe()
    const t = window.setInterval(() => { void load() }, 60_000)
    return () => { cancelled = true; window.clearInterval(t); void supabase.removeChannel(ch) }
  }, [userId, enabled])

  // posição + Wake Lock enquanto houver entregas em curso
  useEffect(() => {
    if (ids.length === 0) { setState('idle'); return }
    if (!('geolocation' in navigator)) { setState('unsupported'); return }

    let last = 0
    let wake: { release: () => Promise<void> } | null = null
    const acquire = async () => {
      try {
        const wl = (navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock
        if (wl && document.visibilityState === 'visible') wake = await wl.request('screen')
      } catch { /* sem Wake Lock: segue sem ele */ }
    }
    void acquire()
    const onVis = () => { if (document.visibilityState === 'visible') void acquire() }
    document.addEventListener('visibilitychange', onVis)

    const watch = navigator.geolocation.watchPosition(
      pos => {
        setState('sharing')
        const now = Date.now()
        if (now - last < SEND_EVERY_MS) return
        last = now
        const { latitude, longitude, accuracy, heading, speed } = pos.coords
        for (const id of idsRef.current) {
          void supabase.rpc('update_delivery_location', {
            p_delivery_id: id, p_lat: latitude, p_lng: longitude,
            p_accuracy: Number.isFinite(accuracy) ? accuracy : null,
            p_heading: heading != null && Number.isFinite(heading) ? heading : null,
            p_speed: speed != null && Number.isFinite(speed) ? speed : null,
          })
        }
      },
      err => { if (err.code === err.PERMISSION_DENIED) setState('denied') },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
    )
    return () => {
      navigator.geolocation.clearWatch(watch)
      document.removeEventListener('visibilitychange', onVis)
      void wake?.release().catch(() => {})
    }
  }, [ids])

  return { state, count: ids.length }
}
