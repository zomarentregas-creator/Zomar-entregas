// Estado partilhado da instalação da PWA (banner + botão nas Definições/Perfil).
// O evento `beforeinstallprompt` dispara cedo, por isso é capturado em main.tsx (initPWAInstall).
import { useSyncExternalStore } from 'react'

interface BIPEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

interface State { prompt: BIPEvent | null; installed: boolean }

const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true)

let state: State = { prompt: null, installed: isStandalone() }
const listeners = new Set<() => void>()
const set = (s: Partial<State>) => { state = { ...state, ...s }; listeners.forEach(l => l()) }

let started = false
export function initPWAInstall() {
  if (started || typeof window === 'undefined') return
  started = true
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); set({ prompt: e as BIPEvent }) })
  window.addEventListener('appinstalled', () => set({ installed: true, prompt: null }))
}

export function detectIOS() {
  const ua = navigator.userAgent.toLowerCase()
  return /iphone|ipad|ipod/.test(ua) || (ua.includes('macintosh') && navigator.maxTouchPoints > 1)
}

/** WhatsApp/Facebook/Instagram… não deixam instalar */
export function inAppBrowser() {
  return /fban|fbav|instagram|line\/|micromessenger|tiktok|snapchat|twitter/i.test(navigator.userAgent)
}

export async function installNow(): Promise<boolean> {
  if (!state.prompt) return false
  await state.prompt.prompt()
  const { outcome } = await state.prompt.userChoice
  if (outcome === 'accepted') set({ installed: true, prompt: null })
  return outcome === 'accepted'
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export function usePWAState() {
  const s = useSyncExternalStore(subscribe, () => state, () => state)
  return { canPrompt: !!s.prompt, installed: s.installed }
}
