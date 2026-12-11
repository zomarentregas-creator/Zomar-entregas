// "Estou online": o entregador liga o botão e a app envia a posição (arredondada no
// servidor) de 60 em 60 s. Só funciona com a app aberta; ao fim de 3 min sem sinal o
// servidor deixa de o contar como online. Nada disto é uma partilha de trajeto.
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

export type PresenceState = 'offline' | 'locating' | 'online' | 'denied' | 'unsupported' | 'error'
const BEAT_MS = 60_000
const keyFor = (uid: string) => `zomar-online:${uid}`

export function usePresence(userId: string | undefined) {
  const [state, setState] = useState<PresenceState>('offline')
  const want = useRef(false)
  const busy = useRef(false)

  const beat = useCallback(async () => {
    if (!userId || !want.current || busy.current) return
    if (!('geolocation' in navigator)) { setState('unsupported'); want.current = false; return }
    busy.current = true
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, maximumAge: 30_000, timeout: 15_000 }))
      if (!want.current) return
      const { data, error } = await supabase.rpc('set_my_presence', {
        p_online: true, p_lat: pos.coords.latitude, p_lng: pos.coords.longitude,
      })
      if (error || data?.success === false) { setState('error'); return }
      setState('online')
    } catch (e) {
      const code = (e as GeolocationPositionError)?.code
      if (code === 1) { want.current = false; setState('denied'); try { localStorage.removeItem(keyFor(userId)) } catch { /* ignora */ } }
      else setState(s => (s === 'online' ? s : 'error'))
    } finally { busy.current = false }
  }, [userId])

  // Retoma se estava online da última vez (precisa de a permissão de localização continuar dada)
  useEffect(() => {
    if (!userId) return
    let saved = false
    try { saved = localStorage.getItem(keyFor(userId)) === '1' } catch { /* ignora */ }
    if (saved) { want.current = true; setState('locating'); void beat() }
    const t = window.setInterval(() => { if (want.current && document.visibilityState === 'visible') void beat() }, BEAT_MS)
    const onVis = () => { if (want.current && document.visibilityState === 'visible') void beat() }
    document.addEventListener('visibilitychange', onVis)
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', onVis) }
  }, [userId, beat])

  const toggle = useCallback(async () => {
    if (!userId) return
    if (want.current) {
      want.current = false
      try { localStorage.removeItem(keyFor(userId)) } catch { /* ignora */ }
      setState('offline')
      await supabase.rpc('set_my_presence', { p_online: false })
    } else {
      want.current = true
      try { localStorage.setItem(keyFor(userId), '1') } catch { /* ignora */ }
      setState('locating')
      await beat()
    }
  }, [userId, beat])

  return { state, online: state === 'online', toggle }
}
