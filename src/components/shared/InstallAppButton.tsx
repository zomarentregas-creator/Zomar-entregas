// Botão "Instalar app" sempre disponível (Definições e Perfil).
// Android/Chrome: instala com um toque. iPhone/iPad: abre o guia de 3 passos.
import { useState } from 'react'
import { Download, Share, Smartphone } from 'lucide-react'
import { detectIOS, inAppBrowser, installNow, usePWAState } from '../../lib/pwaInstall'

export function IOSInstallGuide({ onClose }: { onClose: () => void }) {
  const inApp = inAppBrowser()
  // Safari do iPhone: abre diretamente a folha de partilha (que já tem "Adicionar ao ecrã principal")
  const canShare = typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function'
  const openShare = async () => {
    try { await (navigator as any).share({ title: 'ZOMAR Entregas', url: window.location.origin }) } catch { /* cancelado */ }
  }
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 480, background: '#0f1a1f', color: 'white', borderRadius: '20px 20px 0 0', padding: '20px 20px calc(24px + env(safe-area-inset-bottom))' }}>
        <p style={{ fontWeight: 800, fontSize: 17, margin: '0 0 4px' }}>Instalar o ZOMAR no iPhone</p>
        {inApp ? (
          <p style={{ fontSize: 14, lineHeight: 1.5, color: '#fbbf24', margin: '8px 0 14px' }}>
            Estás a abrir o ZOMAR dentro de outra aplicação (WhatsApp, Facebook, Instagram…), que não permite instalar.
            Toca nos três pontos ou no ícone da bússola, escolhe <strong>"Abrir no Safari"</strong> e repete os passos lá.
          </p>
        ) : (
          <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.65)', margin: '0 0 14px' }}>
            Funciona no Safari (e no Chrome do iPhone com iOS 16.4 ou mais recente).
          </p>
        )}
        {!inApp && canShare && (
          <button onClick={openShare} style={{ marginBottom: 14, width: '100%', height: 48, border: 'none', borderRadius: 12, background: '#10b981', color: '#04120c', fontWeight: 800, fontSize: 15, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <Share size={18} /> Abrir o menu Partilhar
          </button>
        )}
        {[
          canShare && !inApp
            ? <>Toca no botão verde acima (ou no <Share size={15} style={{ display: 'inline', verticalAlign: '-3px' }} /> em baixo).</>
            : <>Toca no botão <Share size={15} style={{ display: 'inline', verticalAlign: '-3px' }} /> <strong>Partilhar</strong> (em baixo no Safari, ou no topo no iPad).</>,
          <>Desliza para cima e toca em <strong>"Adicionar ao ecrã principal"</strong>.</>,
          <>Toca em <strong>"Adicionar"</strong> (canto superior direito). Pronto, o ZOMAR fica no ecrã inicial.</>,
        ].map((t, i) => (
          <div key={i} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', marginBottom: 12, fontSize: 15, lineHeight: 1.45 }}>
            <span style={{ flexShrink: 0, width: 26, height: 26, borderRadius: 13, background: 'rgba(16,185,129,0.2)', color: '#34d399', fontWeight: 800, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</span>
            <span>{t}</span>
          </div>
        ))}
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
