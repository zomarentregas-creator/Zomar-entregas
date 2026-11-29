import { useEffect, useRef } from 'react'

/**
 * Fecha um menu/painel quando o utilizador clica ou toca fora dele (ou prime Esc).
 * O elemento do menu (botão + painel) deve ter data-dd="<name>".
 */
export function useDismiss(active: boolean, onClose: () => void, name: string) {
  const cb = useRef(onClose)
  cb.current = onClose

  useEffect(() => {
    if (!active) return
    const onDown = (e: Event) => {
      const t = e.target as Element | null
      if (t && typeof t.closest === 'function' && t.closest(`[data-dd="${name}"]`)) return
      cb.current()
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') cb.current() }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [active, name])
}
