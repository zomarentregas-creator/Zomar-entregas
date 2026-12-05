// Botão "Instalar app" sempre disponível (Definições e Perfil).
// Android/Chrome: instala com um toque. iPhone/iPad: abre o guia de 3 passos.
import { useState } from 'react'
import { Download, Share, Smartphone } from 'lucide-react'
import { detectIOS, inAppBrowser, installNow, usePWAState } from '../../lib/pwaInstall'

// Guia curto: no iOS a página não consegue abrir 'Adicionar ao ecrã principal' (só o menu do Safari tem essa opção).
export function IOSInstallGuide({ onClose }: { onClose: () => void }) {
  const inApp = inAppBrowser()
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 480, background: '#0f1a1f', color: 'white', borderRadius: '20px 20px 0 0', padding: '20px 20px calc(24px + env(safe-area-inset-bottom))' }}>
        {inApp ? (
          <>
            <p style={{ fontWeight: 800, fontSize: 17, margin: '0 0 8px' }}>Abre no Safari</p>
            <p style={{ fontSize: 15, lineHeight: 1.5, margin: 0, color: 'rgba(255,255,255,0.85)' }}>
              Esta aplicação não deixa instalar. Toca nos três pontos ou na bússola e escolhe <strong>"Abrir no Safari"</strong>.
            </p>
          </>
        ) : (
          <>
            <p style={{ fontWeight: 800, fontSize: 17, margin: '0 0 12px' }}>Instalar o ZOMAR em 2 toques</p>
            {[
              <>Toca no ícone <Share size={16} style={{ display: 'inline', verticalAlign: '-3px' }} /> <strong>Partilhar</strong> do Safari (junto ao endereço ou em baixo).</>,
              <>Escolhe <strong>"Adicionar ao ecrã principal"</strong> e depois <strong>"Adicionar"</strong>.</>,
            ].map((t, i) => (
              <div key={i} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', marginBottom: 10, fontSize: 15, lineHeight: 1.45 }}>
                <span style={{ flexShrink: 0, width: 26, height: 26, borderRadius: 13, background: 'rgba(16,185,129,0.2)', color: '#34d399', fontWeight: 800, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</span>
                <span>{t}</span>
              </div>
            ))}
          </>
        )}
        <button onClick={onClose} style={{ marginTop: 18, width: '100%', height: 46, border: 'none', borderRadius: 12, background: '#10b981', color: '#04120c', fontWeight: 800, fontSize: 15, cursor: 'pointer' }}>
          Percebi
        </button>
      </div>
    </div>
  )
}

export default function InstallAppButton({ dark = true, className = '' }: { dark?: boolean; className?: string }) {
  const { canPrompt, installed } = usePWAState()
  const [guide, setGuide] = useState(false)
  const [hint, setHint] = useState(false)
  const ios = detectIOS()

  if (installed) {
    return <p className={`text-sm ${dark ? 'text-emerald-400' : 'text-emerald-700'} ${className}`}>✓ A app ZOMAR já está instalada neste telemóvel.</p>
  }

  const click = async () => {
    if (ios) return setGuide(true)
    if (canPrompt) { await installNow(); return }
    setHint(true) // navegador sem instalação automática (ex.: Firefox, ou já recusada)
  }

  return (
    <div className={className}>
      <button type="button" onClick={click}
        className={`w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-bold text-sm ${dark ? 'bg-emerald-500 text-black hover:bg-emerald-400' : 'bg-emerald-600 text-white hover:bg-emerald-700'}`}>
        {ios ? <Smartphone size={16} /> : <Download size={16} />} Instalar app ZOMAR
      </button>
      {hint && (
        <p className={`text-xs mt-2 leading-relaxed ${dark ? 'text-gray-400' : 'text-gray-600'}`}>
          Abre o menu do navegador (⋮) e escolhe <strong>"Instalar app"</strong> ou <strong>"Adicionar ao ecrã inicial"</strong>.
        </p>
      )}
      {guide && <IOSInstallGuide onClose={() => setGuide(false)} />}
    </div>
  )
}

/** Versão compacta para o menu lateral. Esconde-se se a app já estiver instalada. */
export function InstallMenuItem({ dark = true }: { dark?: boolean }) {
  const { canPrompt, installed } = usePWAState()
  const [guide, setGuide] = useState(false)
  const [hint, setHint] = useState(false)
  const ios = detectIOS()
  if (installed) return null
  const click = async () => {
    if (ios) return setGuide(true)
    if (canPrompt) { await installNow(); return }
    setHint(h => !h)
  }
  return (
    <>
      <button type="button" onClick={click}
        className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-colors ${dark ? 'text-emerald-400 hover:bg-emerald-500/10' : 'text-emerald-700 hover:bg-emerald-50'}`}>
        {ios ? <Smartphone size={13} /> : <Download size={13} />}<span>Instalar app</span>
      </button>
      {hint && (
        <p className={`px-3 pb-1 text-[11px] leading-snug ${dark ? 'text-gray-400' : 'text-gray-600'}`}>
          Menu do navegador (⋮) → <strong>"Instalar app"</strong> ou <strong>"Adicionar ao ecrã inicial"</strong>.
        </p>
      )}
      {guide && <IOSInstallGuide onClose={() => setGuide(false)} />}
    </>
  )
}
