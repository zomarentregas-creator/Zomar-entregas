// src/App.tsx
import { Routes, Route, Navigate, Outlet } from 'react-router-dom'
import { useState, useEffect } from 'react'
import { useAuth } from './contexts/AuthContext'
import Loader from './components/Common/Loader'
import MfaGate from './components/Auth/MfaGate'
import DeliveryDetails from './components/Common/Deliverydetails'
import Login from './pages/LoginPremium'
import AuthCallback from './pages/AuthCallback'
import RoleSelection from './pages/RoleSelection/RoleSelection'
import { Download, X, Smartphone, Share } from 'lucide-react'

// ========== EMPREENDEDOR ==========
import ActiveDeliveries from './components/entrepreneur/ActiveDeliveries'
import NewDelivery from './components/entrepreneur/NewDelivery'
import DeliveryHistory from './components/entrepreneur/DeliveryHistory'
import Overview from './components/entrepreneur/OverviewPremium'
import SubscriptionPage from './pages/Subscriptionpage'

// ========== ENTREGADOR ==========
import DelivererDashboard from './components/deliverer/Delivererdashboard'
import AvailableDeliveries from './components/deliverer/AvailableDeliveries'
import MyDeliveries from './components/deliverer/MyDeliveries'
import Earnings from './components/deliverer/Earnings'
import DelivererProfile from './components/deliverer/Profile'

// ========== ADMIN ==========
import AdminDashboard from './pages/admin/AdminDashboard'
import AdminUsers from './pages/admin/AdminUsers'
import AdminDeliveries from './pages/admin/AdminDeliveries'
import AdminSettings from './pages/admin/AdminSettings'
import AdminSubscriptions from './pages/Adminsubscriptions'
import AdminWithdrawals from './pages/admin/AdminWithdrawals'
import AdminFinance from './pages/admin/AdminFinance'
import AdminVerifications from './pages/admin/AdminVerifications'
import AdminActivityLog from './pages/admin/AdminActivityLog'
import AdminBroadcast from './pages/admin/AdminBroadcast'
import AdminMural from './pages/admin/AdminMural'
import Mural from './pages/Mural'

// ========== COMPARTILHADOS ==========
import Profile from './components/shared/Profile'
import Notifications from './components/shared/Notifications'
import Settings from './components/shared/Settings'
import TrackingPage from './pages/TrackingPage'
import HelpPage from './components/shared/HelpPage'
import TermsPage from './components/shared/TermsPage'

// ========== LAYOUTS ==========
import EntrepreneurLayout from './components/layouts/EntrepreneurLayout'
import DelivererLayout from './components/layouts/DelivererLayout'

// ─── PWA: hook de instalação ─────────────────────────────────────────────────

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

function usePWAInstall() {
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [isInstalled, setIsInstalled] = useState(false)
  const [isIOS, setIsIOS] = useState(false)

  useEffect(() => {
    // Detectar iOS
    // (iPadOS 13+ apresenta-se como "Macintosh" mas tem ecrã táctil)
    const ua = navigator.userAgent.toLowerCase()
    const ios = /iphone|ipad|ipod/.test(ua) || (ua.includes('macintosh') && navigator.maxTouchPoints > 1)
    setIsIOS(ios)

    // Detectar se já está instalado como PWA (no iOS: navigator.standalone)
    if (window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true) {
      setIsInstalled(true)
      return
    }

    // Capturar evento de instalação (Chrome / Edge / Android)
    const handler = (e: Event) => {
      e.preventDefault()
      setPrompt(e as BeforeInstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  const install = async () => {
    if (!prompt) return
    await prompt.prompt()
    const { outcome } = await prompt.userChoice
    if (outcome === 'accepted') {
      setIsInstalled(true)
      setPrompt(null)
    }
  }

  return { prompt, install, isInstalled, isIOS }
}

// ─── PWA: Banner de instalação ───────────────────────────────────────────────

function PWAInstallBanner() {
  const { prompt, install, isInstalled, isIOS } = usePWAInstall()
  const [dismissed, setDismissed] = useState(() => {
    // Não mostrar se o utilizador já dispensou nas últimas 7 dias
    const ts = localStorage.getItem('pwa_dismissed')
    if (!ts) return false
    return Date.now() - Number(ts) < 7 * 24 * 60 * 60 * 1000
  })

  const [showGuide, setShowGuide] = useState(false)

  const dismiss = () => {
    localStorage.setItem('pwa_dismissed', String(Date.now()))
    setDismissed(true)
  }

  if (isInstalled || dismissed) return null

  // Navegadores embutidos (WhatsApp/Facebook/Instagram…) não deixam instalar
  const inAppBrowser = /fban|fbav|instagram|line\/|micromessenger|tiktok|snapchat|twitter/i.test(navigator.userAgent)

  const bannerStyle: React.CSSProperties = {
    position: 'fixed',
    bottom: 16,
    left: 16,
    right: 16,
    zIndex: 9999,
    background: 'linear-gradient(135deg, #059669, #10b981)',
    borderRadius: 16,
    padding: '14px 16px',
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    boxShadow: '0 8px 32px rgba(16,185,129,0.40)',
    animation: 'slideUpBanner .35s cubic-bezier(.16,1,.3,1)',
  }

  // iOS — instrução manual (não há evento automático no Safari)
  if (isIOS) return (
    <>
      <style>{`
        @keyframes slideUpBanner {
          from { opacity:0; transform:translateY(24px); }
          to   { opacity:1; transform:translateY(0);    }
        }
      `}</style>
      <div style={bannerStyle}>
        <div style={{
          width: 40, height: 40, borderRadius: 10, flexShrink: 0,
          background: 'rgba(255,255,255,0.2)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <Smartphone size={22} color="white" />
        </div>
        <div style={{ flex: 1 }}>
          <p style={{ color: 'white', fontWeight: 700, fontSize: 14, margin: 0 }}>
            Instalar ZOMAR
          </p>
          <p style={{ color: 'rgba(255,255,255,0.82)', fontSize: 12, margin: '3px 0 0', lineHeight: 1.4 }}>
            No iPhone a instalação é feita à mão, em 3 passos rápidos.
          </p>
        </div>
        <button onClick={() => setShowGuide(true)} style={{
          background: 'white', border: 'none', borderRadius: 9, padding: '8px 13px',
          fontWeight: 700, fontSize: 13, color: '#059669', cursor: 'pointer', flexShrink: 0,
        }}>
          Como instalar
        </button>
        <button onClick={dismiss} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6, flexShrink: 0 }}>
          <X size={18} color="white" />
        </button>
      </div>
      {showGuide && (
        <div onClick={() => setShowGuide(false)} style={{
          position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,0.6)',
          display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
        }}>
          <div onClick={e => e.stopPropagation()} style={{
            width: '100%', maxWidth: 480, background: '#0f1a1f', color: 'white',
            borderRadius: '20px 20px 0 0', padding: '20px 20px calc(24px + env(safe-area-inset-bottom))',
          }}>
            <p style={{ fontWeight: 800, fontSize: 17, margin: '0 0 4px' }}>Instalar o ZOMAR no iPhone</p>
            {inAppBrowser ? (
              <p style={{ fontSize: 14, lineHeight: 1.5, color: '#fbbf24', margin: '8px 0 14px' }}>
                Estás a abrir o ZOMAR dentro de outra aplicação (WhatsApp, Facebook, Instagram…), que não permite instalar.
                Toca nos três pontos ou no ícone da bússola, escolhe <strong>"Abrir no Safari"</strong> e repete os passos lá.
              </p>
            ) : (
              <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.65)', margin: '0 0 14px' }}>
                Funciona no Safari (e no Chrome do iPhone com iOS 16.4 ou mais recente).
              </p>
            )}
            <ol style={{ margin: 0, paddingLeft: 20, fontSize: 15, lineHeight: 1.9 }}>
              <li>
                Toca no botão <Share size={16} style={{ display: 'inline', verticalAlign: '-3px' }} /> <strong>Partilhar</strong>
                {' '}(em baixo no Safari, ou no topo no iPad).
              </li>
              <li>Desliza e escolhe <strong>"Adicionar ao ecrã principal"</strong>.</li>
              <li>Toca em <strong>"Adicionar"</strong>. O ZOMAR aparece no ecrã inicial como uma app.</li>
            </ol>
            <button onClick={() => setShowGuide(false)} style={{
              marginTop: 18, width: '100%', height: 46, border: 'none', borderRadius: 12,
              background: '#10b981', color: '#04120c', fontWeight: 800, fontSize: 15, cursor: 'pointer',
            }}>
              Percebi
            </button>
          </div>
        </div>
      )}
    </>
  )

  // Chrome / Edge / Android — botão de instalação automática
  if (!prompt) return null

  return (
    <>
      <style>{`
        @keyframes slideUpBanner {
          from { opacity:0; transform:translateY(24px); }
          to   { opacity:1; transform:translateY(0);    }
        }
        .pwa-install-btn:hover { background: #f0fdf4 !important; }
      `}</style>
      <div style={bannerStyle}>
        <div style={{
          width: 40, height: 40, borderRadius: 10, flexShrink: 0,
          background: 'rgba(255,255,255,0.2)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <Download size={20} color="white" />
        </div>
        <div style={{ flex: 1 }}>
          <p style={{ color: 'white', fontWeight: 700, fontSize: 14, margin: 0 }}>
            Instalar ZOMAR
          </p>
          <p style={{ color: 'rgba(255,255,255,0.80)', fontSize: 12, margin: '2px 0 0' }}>
            Adicionar ao ecrã inicial para acesso rápido
          </p>
        </div>
        <button
          className="pwa-install-btn"
          onClick={install}
          style={{
            background: 'white', border: 'none', borderRadius: 9,
            padding: '8px 15px', fontWeight: 700, fontSize: 13,
            color: '#059669', cursor: 'pointer', flexShrink: 0,
            transition: 'background .15s',
          }}
        >
          Instalar
        </button>
        <button onClick={dismiss} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 6, flexShrink: 0 }}>
          <X size={16} color="white" />
        </button>
      </div>
    </>
  )
}

// ─── Guards de Rota ───────────────────────────────────────────────────────────

const RoleGuard = () => {
  const { user, loading, isAuthenticated } = useAuth()
  if (loading) return <Loader />
  if (!isAuthenticated || !user) return <Navigate to="/login" replace />
  if (user.role === 'admin') return <Navigate to="/admin/dashboard" replace />
  if (user.role === 'entrepreneur') return <Navigate to="/entrepreneur/overview" replace />
  if (user.role === 'deliverer') return <Navigate to="/deliverer/dashboard" replace />
  return <Navigate to="/role-selection" replace />
}

type AppRole = 'entrepreneur' | 'deliverer' | 'admin'

const HOME: Record<AppRole, string> = {
  entrepreneur: '/entrepreneur/overview',
  deliverer: '/deliverer/dashboard',
  admin: '/admin/dashboard',
}

/** Só renderiza as rotas filhas se o utilizador tiver o papel certo (nada é montado antes). */
const RequireRole = ({ role }: { role: AppRole }) => {
  const { user, loading, isAuthenticated } = useAuth()
  if (loading) return <Loader />
  if (!isAuthenticated || !user) return <Navigate to="/login" replace />
  const current = user.role as AppRole | null | undefined
  if (!current) return <Navigate to="/role-selection" replace />
  if (current !== role) return <Navigate to={HOME[current] ?? '/login'} replace />
  return <MfaGate><Outlet /></MfaGate>
}

// ─── Rotas do Empreendedor ────────────────────────────────────────────────────

const EntrepreneurShell = () => (
  <EntrepreneurLayout><Outlet /></EntrepreneurLayout>
)

const DelivererShell = () => (
  <DelivererLayout><Outlet /></DelivererLayout>
)

// ─── App Principal ────────────────────────────────────────────────────────────

export default function App() {
  const { loading } = useAuth()
  if (loading) return <Loader />

  return (
    <>
      {/* Banner PWA — aparece em todos os ecrãs, sobreposto */}
      <PWAInstallBanner />

      <Routes>
        {/* Rotas públicas */}
        <Route path="/login" element={<Login />} />
        <Route path="/role-selection" element={<RoleSelection />} />
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route path="/rastreio/:code" element={<TrackingPage />} />

        {/* Redirect inteligente pela role */}
        <Route path="/dashboard" element={<RoleGuard />} />
        <Route path="/" element={<RoleGuard />} />

        {/* Área do Empreendedor */}
        <Route element={<RequireRole role="entrepreneur" />}>
          <Route path="/entrepreneur" element={<EntrepreneurShell />}>
            <Route index element={<Navigate to="overview" replace />} />
            <Route path="dashboard" element={<Navigate to="/entrepreneur/overview" replace />} />
            <Route path="overview" element={<Overview />} />
            <Route path="active-deliveries" element={<ActiveDeliveries />} />
            <Route path="new-delivery" element={<NewDelivery />} />
            <Route path="delivery-history" element={<DeliveryHistory />} />
            <Route path="subscription" element={<SubscriptionPage />} />
            <Route path="profile" element={<Profile />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="mural" element={<Mural />} />
            <Route path="settings" element={<Settings />} />
            <Route path="help" element={<HelpPage />} />
            <Route path="terms" element={<TermsPage />} />
            <Route path="delivery/:id" element={<DeliveryDetails />} />
            <Route path="*" element={<Navigate to="/entrepreneur/overview" replace />} />
          </Route>
        </Route>

        {/* Área do Entregador */}
        <Route element={<RequireRole role="deliverer" />}>
          <Route path="/deliverer" element={<DelivererShell />}>
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<DelivererDashboard />} />
            <Route path="available-deliveries" element={<AvailableDeliveries />} />
            <Route path="my-deliveries" element={<MyDeliveries />} />
            <Route path="earnings" element={<Earnings />} />
            <Route path="history" element={<DeliveryHistory />} />
            <Route path="profile" element={<DelivererProfile />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="mural" element={<Mural />} />
            <Route path="settings" element={<Settings />} />
            <Route path="help" element={<HelpPage />} />
            <Route path="terms" element={<TermsPage />} />
            <Route path="delivery/:id" element={<DeliveryDetails />} />
            <Route path="*" element={<Navigate to="/deliverer/dashboard" replace />} />
          </Route>
        </Route>

        {/* Área Admin */}
        <Route element={<RequireRole role="admin" />}>
          <Route path="/admin">
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<AdminDashboard />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="deliveries" element={<AdminDeliveries />} />
            <Route path="subscriptions" element={<AdminSubscriptions />} />
            <Route path="withdrawals" element={<AdminWithdrawals />} />
            <Route path="finance" element={<AdminFinance />} />
            <Route path="verifications" element={<AdminVerifications />} />
            <Route path="broadcast" element={<AdminBroadcast />} />
            <Route path="mural" element={<AdminMural />} />
            <Route path="activity-log" element={<AdminActivityLog />} />
            <Route path="settings" element={<AdminSettings />} />
            <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
          </Route>
        </Route>

        {/* 404 */}
        <Route
          path="*"
          element={
            <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-gray-950 via-black to-gray-900">
              <div className="text-center p-8 bg-[#121212] rounded-2xl border border-white/5 max-w-md">
                <div className="text-6xl mb-4">🔍</div>
                <h1 className="text-3xl font-bold text-white mb-2">Página não encontrada</h1>
                <p className="text-gray-400 mb-6">A página que você procura não existe.</p>
                <button
                  onClick={() => window.location.href = '/'}
                  className="px-6 py-3 bg-emerald-500 hover:bg-emerald-600 text-black rounded-xl transition-all font-bold"
                >
                  Voltar ao início
                </button>
              </div>
            </div>
          }
        />
      </Routes>
    </>
  )
}