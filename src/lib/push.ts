import { supabase } from './supabase'

// Chave pública VAPID (a privada fica só no servidor)
const VAPID_PUBLIC = 'BAUcqtBMghtc6-V8imnhSoYV-cXre5TylYN9Rm2ljuBrS4r_egGbfF0L8ybsDWHjnLgN93OncgbPKKE76eSm0Jw'

export function pushSupported(): boolean {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

/** iPhone/iPad só permitem alertas com a app instalada no ecrã principal. */
export function needsIosInstall(): boolean {
  const ua = navigator.userAgent
  const ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Mac') && 'ontouchend' in document)
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true
  return ios && !standalone
}

export function pushPermission(): NotificationPermission | 'unsupported' {
  return pushSupported() ? Notification.permission : 'unsupported'
}

function urlBase64ToUint8Array(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)))
}

function toB64(buf: ArrayBuffer | null) {
  if (!buf) return ''
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Subscreve este dispositivo (a permissão já tem de estar concedida) e guarda no servidor. */
export async function ensurePushSubscription(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false
  try {
    const reg = await navigator.serviceWorker.ready
    let sub = await reg.pushManager.getSubscription()
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC),
      })
    }
    const { error } = await supabase.rpc('save_push_subscription', {
      p_endpoint: sub.endpoint,
      p_p256dh: toB64(sub.getKey('p256dh')),
      p_auth: toB64(sub.getKey('auth')),
      p_user_agent: navigator.userAgent,
    })
    return !error
  } catch {
    return false
  }
}

/** Pede permissão (tem de vir de um toque do utilizador) e activa os alertas. */
export async function enablePush(): Promise<'granted' | 'denied' | 'default' | 'unsupported' | 'error'> {
  if (!pushSupported()) return 'unsupported'
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') return perm
  return (await ensurePushSubscription()) ? 'granted' : 'error'
}

export async function disablePush(): Promise<void> {
  if (!pushSupported()) return
  try {
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
    if (sub) {
      await supabase.rpc('remove_push_subscription', { p_endpoint: sub.endpoint })
      await sub.unsubscribe()
    }
  } catch { /* sem subscrição */ }
}
