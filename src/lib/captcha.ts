// CAPTCHA (Cloudflare Turnstile) para operações de autenticação.
// O widget é invisível; só aparece, numa janela centrada, se o Cloudflare
// exigir interacção. A chave do site é pública (a secreta fica no Supabase).
const SITE_KEY: string =
  (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || '0x4AAAAAAGYBmQELM-G8TyVz'

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
const TIMEOUT_MS = 30_000

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string
  remove: (id: string) => void
}
declare global { interface Window { turnstile?: TurnstileApi } }

let scriptPromise: Promise<TurnstileApi> | null = null

function loadScript(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (scriptPromise) return scriptPromise
  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = SCRIPT_SRC
    s.async = true
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile')))
    s.onerror = () => { scriptPromise = null; reject(new Error('turnstile')) }
    document.head.appendChild(s)
  })
  return scriptPromise
}

/**
 * Devolve um token de CAPTCHA, ou undefined se não foi possível obtê-lo
 * (rede bloqueada, extensão a bloquear o script…). Nesse caso o servidor
 * decide: se o CAPTCHA estiver activo, o pedido é recusado com mensagem clara.
 */
export async function getCaptchaToken(): Promise<string | undefined> {
  if (!SITE_KEY) return undefined
  let api: TurnstileApi
  try { api = await loadScript() } catch { return undefined }

  return new Promise<string | undefined>(resolve => {
    const overlay = document.createElement('div')
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('aria-label', 'Verificação de segurança')
    overlay.style.cssText =
      'position:fixed;inset:0;display:none;align-items:center;justify-content:center;' +
      'background:rgba(0,0,0,.55);z-index:2147483647'
    const box = document.createElement('div')
    overlay.appendChild(box)
    document.body.appendChild(overlay)

    let widgetId: string | undefined
    let done = false
    const finish = (token?: string) => {
      if (done) return
      done = true
      window.clearTimeout(timer)
      try { if (widgetId) api.remove(widgetId) } catch { /* ignora */ }
      overlay.remove()
      resolve(token)
    }
    const timer = window.setTimeout(() => finish(undefined), TIMEOUT_MS)

    try {
      widgetId = api.render(box, {
        sitekey: SITE_KEY,
        appearance: 'interaction-only',
        callback: (token: string) => finish(token),
        'error-callback': () => finish(undefined),
        'timeout-callback': () => finish(undefined),
        'before-interactive-callback': () => { overlay.style.display = 'flex' },
        'after-interactive-callback': () => { overlay.style.display = 'none' },
      })
    } catch { finish(undefined) }
  })
}

/** Opções prontas para passar ao Supabase Auth. */
export async function captchaOptions(): Promise<{ captchaToken?: string }> {
  const captchaToken = await getCaptchaToken()
  return captchaToken ? { captchaToken } : {}
}
