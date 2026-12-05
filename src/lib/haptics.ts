// Vibração (feedback tátil) em acções importantes. Usa navigator.vibrate:
// funciona em Android (Chrome); o Safari do iPhone não o suporta e simplesmente não vibra.
// O utilizador pode desligar em Definições; respeita "Reduzir animações".
const KEY = 'zomar-haptics'

export const hapticsSupported = () =>
  typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'

export function hapticsEnabled(): boolean {
  try { return localStorage.getItem(KEY) !== 'off' } catch { return true }
}

export function setHapticsEnabled(on: boolean) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* ignora */ }
  if (on) vibrate(20)
}

function vibrate(p: number | number[]) {
  if (!hapticsSupported() || !hapticsEnabled()) return
  if (typeof document !== 'undefined' && document.documentElement.dataset.a11yMotion === 'reduce') return
  try { navigator.vibrate(p) } catch { /* ignora */ }
}

export const haptic = {
  /** toque leve: confirmar um botão */
  tap: () => vibrate(12),
  /** acção concluída com sucesso (entrega aceite, recolhida, concluída, criada) */
  success: () => vibrate([18, 50, 28]),
  /** algo precisa de atenção (código errado, erro, já aceite por outro) */
  error: () => vibrate([60, 40, 60, 40, 60]),
  /** chegou algo novo (nova entrega, mudança de estado) */
  alert: () => vibrate([30, 60, 30]),
}
