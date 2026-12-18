'use client';

import { InstallMenuItem } from '../shared/InstallAppButton';
import React, { useState, useEffect } from 'react';
import { useNotifications } from '../../hooks/useNotifications';
import { useDismiss } from '../../hooks/useDismiss';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import {
  Truck, Home, DollarSign, Package, Bell,
  User, Settings, HelpCircle, History,
  LogOut, Menu, X, ChevronDown, ChevronRight,
  Sun, Moon, Wallet, Megaphone,
} from 'lucide-react';
import SupportButton from '../shared/SupportButton';
import '../../styles/zomar-a11y.css'
import PreferencesSync from '../shared/PreferencesSync'
import OnboardingGuide, { openGuide } from '../shared/OnboardingGuide';
import PushPrompt from '../shared/PushPrompt';
import { useShareLocation } from '../../hooks/useShareLocation';
import { usePresence } from '../../hooks/usePresence';
import OnlineToggle from '../deliverer/OnlineToggle';
import '../../styles/zomar-motion.css';
import '../../styles/zomar-nav.css'
import '../../styles/zomar-theme.css'
import Aurora from '../Common/Aurora';
import { useUnseenUpdates } from '../../lib/changelog';

interface DelivererLayoutProps { children: React.ReactNode }

const DelivererLayout: React.FC<DelivererLayoutProps> = ({ children }) => {
  const { user, signOut } = useAuth();
  const hasNews = useUnseenUpdates('deliverer');
  const navigate  = useNavigate();
  const location  = useLocation();
  const share = useShareLocation(user?.id, true);
  const presence = usePresence(user?.id);
  const [sidebarOpen,       setSidebarOpen]       = useState(false);
  const [userMenuOpen,      setUserMenuOpen]       = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() =>
    localStorage.getItem('deliverer_theme') !== 'light'
  );
  useEffect(() => {
    const h = (e: StorageEvent) => {
      if (e.key === 'deliverer_theme') setIsDarkMode(e.newValue !== 'light');
    };
    window.addEventListener('storage', h);
    return () => window.removeEventListener('storage', h);
  }, []);
  useEffect(() => { document.documentElement.dataset.zmTheme = isDarkMode ? 'dark' : 'light' }, [isDarkMode]);
  const toggleTheme = () => {
    setIsDarkMode(p => {
      const n = !p;
      localStorage.setItem('deliverer_theme', n ? 'dark' : 'light');
      localStorage.setItem('zomar-theme-mode', n ? 'dark' : 'light');
      return n;
    });
  };

  useEffect(() => {
    const open = () => setSidebarOpen(true);
    window.addEventListener('zomar:open-menu', open);
    return () => window.removeEventListener('zomar:open-menu', open);
  }, []);

  useEffect(() => {
    const h = () => { if (window.innerWidth >= 1024) setSidebarOpen(false); };
    window.addEventListener('resize', h);
    return () => window.removeEventListener('resize', h);
  }, []);

  const styles = `
    .zomar-scrollbar::-webkit-scrollbar{width:5px}
    .zomar-scrollbar::-webkit-scrollbar-track{background:transparent}
    .zomar-scrollbar::-webkit-scrollbar-thumb{background:linear-gradient(180deg,#10b981,#059669);border-radius:10px}
    [data-tip]{position:relative}
    [data-tip]::after{
      content:attr(data-tip);position:absolute;left:calc(100% + 10px);top:50%;
      transform:translateY(-50%);background:#1a1a1a;color:#e5e5e5;font-size:11px;
      font-weight:600;padding:5px 10px;border-radius:7px;white-space:nowrap;
      pointer-events:none;border:1px solid rgba(255,255,255,.1);z-index:9999;
      opacity:0;visibility:hidden;transition:opacity .15s,visibility .15s;
      box-shadow:0 4px 12px rgba(0,0,0,.5);
    }
    [data-tip]::before{
      content:'';position:absolute;left:calc(100% + 5px);top:50%;
      transform:translateY(-50%);border:5px solid transparent;border-right-color:#1a1a1a;
      opacity:0;visibility:hidden;transition:opacity .15s,visibility .15s;z-index:9999;
    }
    [data-tip]:hover::after,[data-tip]:hover::before{opacity:1;visibility:visible}
    .scrollbar-hide::-webkit-scrollbar{display:none}
    .scrollbar-hide{-ms-overflow-style:none;scrollbar-width:none}
  `;

  const menuItems = [
    { path: '/deliverer/dashboard',            icon: <Home size={17}/>,       label: 'Dashboard',       tip: 'Visão geral' },
    { path: '/deliverer/available-deliveries', icon: <Package size={17}/>,    label: 'Disponíveis',     tip: 'Aceitar entregas' },
    { path: '/deliverer/my-deliveries',        icon: <Truck size={17}/>,      label: 'Minhas Entregas', tip: 'Entregas em curso' },
    { path: '/deliverer/earnings',             icon: <DollarSign size={17}/>, label: 'Ganhos',          tip: 'Histórico de ganhos' },
    { path: '/deliverer/history',              icon: <History size={17}/>,    label: 'Histórico',       tip: 'Entregas concluídas' },
  ];

  const accountItems = [
    { path: '/deliverer/profile',       icon: <User size={17}/>,       label: 'Perfil',        tip: 'Informações pessoais' },
    { path: '/deliverer/mural',          icon: <Megaphone size={17}/>,  label: 'Comunidade',    tip: 'Novidades e feedback' },
    { path: '/deliverer/notifications', icon: <Bell size={17}/>,       label: 'Notificações',  tip: 'Todas as notificações' },
    { path: '/deliverer/settings',      icon: <Settings size={17}/>,   label: 'Configurações', tip: 'Preferências da conta' },
    { path: '/deliverer/help',          icon: <HelpCircle size={17}/>, label: 'Ajuda',         tip: 'Centro de ajuda' },
  ];

  const isHome = location.pathname === '/deliverer/dashboard' || location.pathname === '/deliverer';
  const bottomTabs = [
    { label: 'Início',      icon: Home,    to: '/deliverer/dashboard',
      match: ['/deliverer/dashboard'] },
    { label: 'Disponíveis', icon: Package, to: '/deliverer/available-deliveries',
      match: ['/deliverer/available-deliveries'] },
    { label: 'Entregas',    icon: Truck,   to: '/deliverer/my-deliveries',
      match: ['/deliverer/my-deliveries', '/deliverer/history', '/deliverer/delivery/'] },
    { label: 'Ganhos',      icon: Wallet,  to: '/deliverer/earnings',
      match: ['/deliverer/earnings'] },
    { label: 'Perfil',      icon: User,    to: '/deliverer/profile',
      match: ['/deliverer/profile', '/deliverer/settings', '/deliverer/notifications', '/deliverer/mural', '/deliverer/help', '/deliverer/terms'] },
  ];
  const activeTabIdx = bottomTabs.findIndex(t => t.match.some(m => location.pathname.startsWith(m)));

  const handleLogout = async () => {
    try {
      await signOut();
      localStorage.clear();
      sessionStorage.clear();
      navigate('/login', { replace: true });
    } catch {
      window.location.href = '/login';
    }
  };

  const getCurrentPageTitle = () =>
    [...menuItems, ...accountItems].find(i => location.pathname === i.path)?.label ?? 'Dashboard';

  const { notifications, unreadCount, markAsRead } = useNotifications(user?.id);
  useDismiss(notificationsOpen, () => setNotificationsOpen(false), 'notif');
  useDismiss(userMenuOpen, () => setUserMenuOpen(false), 'user');
  useEffect(() => { setNotificationsOpen(false); setUserMenuOpen(false); }, [location.pathname]);
  const dk = (d: string, l: string) => isDarkMode ? d : l;

  const NavLink = ({ item }: { item: typeof menuItems[0] }) => {
    const active = location.pathname === item.path;
    return (
      <Link to={item.path} onClick={() => setSidebarOpen(false)} data-tip={item.tip}
        className={`relative flex items-center justify-between px-3 py-3 rounded-lg border transition-all duration-150 group text-sm font-medium ${
          active
            ? dk('bg-emerald-500/10 text-emerald-400 border-emerald-500/30', 'bg-emerald-100 text-emerald-700 border-emerald-200')
            : dk('border-transparent text-gray-400 hover:text-white hover:bg-white/5 hover:border-white/8 hover:translate-x-0.5', 'border-transparent text-gray-600 hover:text-gray-900 hover:bg-gray-100 hover:border-gray-200 hover:translate-x-0.5')
        }`}>
        {active && <span className="zn-nav-mark" aria-hidden="true"/>}
        <div className="flex items-center gap-2.5">
          <span className={`transition-transform duration-150 ${active ? 'scale-110' : 'group-hover:scale-105'}`}>{item.icon}</span>
          <span>{item.label}</span>
          {hasNews && item.path.endsWith('/mural') && (
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-500 text-black">Novo</span>
          )}
        </div>
        {active && <ChevronRight size={11} className="opacity-40"/>}
      </Link>
    );
  };

  return (
    <div className={`min-h-dvh isolate transition-colors duration-300 ${dk('zt zm-dark bg-[#0a0f14] text-white', 'bg-gray-50 text-gray-900')}`}>
      <a href="#main-content" className="zm-skip">Saltar para o conteúdo</a>
      <PreferencesSync role="deliverer" />
      {isDarkMode && <Aurora />}
      <style>{styles}</style>

      {sidebarOpen && (
        <div className="zn-fade fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden" onClick={() => setSidebarOpen(false)}/>
      )}

      {/* ══ SIDEBAR ══ */}
      <aside className={`fixed left-0 top-0 h-full w-60 flex flex-col z-50 transform transition-transform duration-300 ${
        dk('bg-[#0f0f0f] border-r border-white/5', 'bg-white border-r border-gray-200')
      } ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}>

        <div className={`p-4 flex items-center justify-between border-b ${dk('border-white/5', 'border-gray-100')}`}>
          <div className="flex items-center gap-2.5">
            <div className={`p-2 rounded-xl text-white ${dk('bg-gradient-to-br from-emerald-500 to-emerald-600 shadow-[0_0_14px_rgba(16,185,129,.4)]', 'bg-gradient-to-br from-emerald-400 to-emerald-500 shadow-md')}`}>
              <Truck size={17}/>
            </div>
            <div>
              <h1 className={`text-base font-black italic ${dk('text-white', 'text-gray-900')}`}>ZOMAR</h1>
              <p className={`text-[11px] font-bold uppercase tracking-widest ${dk('text-emerald-500', 'text-emerald-600')}`}>Entregador</p>
            </div>
          </div>
          <button onClick={() => setSidebarOpen(false)} className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-white/5" aria-label="Fechar menu">
            <X size={15} className={dk('text-gray-400', 'text-gray-500')}/>
          </button>
        </div>

        <div className="flex-1 px-2.5 py-3 overflow-y-auto zomar-scrollbar space-y-4">
          <div>
            <p className={`text-[11px] font-bold uppercase tracking-widest px-2 mb-1.5 ${dk('text-gray-600', 'text-gray-400')}`}>Menu</p>
            <nav className="space-y-0.5 zm-stagger">{menuItems.map(item => <NavLink key={item.path} item={item}/>)}</nav>
          </div>
          <div>
            <p className={`text-[11px] font-bold uppercase tracking-widest px-2 mb-1.5 ${dk('text-gray-600', 'text-gray-400')}`}>Conta</p>
            <nav className="space-y-0.5 zm-stagger">{accountItems.map(item => <NavLink key={item.path} item={item}/>)}</nav>
          </div>
        </div>

        <div className={`p-2.5 border-t space-y-1 ${dk('border-white/5', 'border-gray-100')}`}>
          <div className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl ${dk('bg-white/4 border border-white/6', 'bg-gray-50 border border-gray-200')}`}>
            <div className={`w-7 h-7 rounded-full flex-shrink-0 flex items-center justify-center text-xs font-black ${dk('bg-gradient-to-br from-emerald-500 to-emerald-600 text-white', 'bg-gradient-to-br from-emerald-400 to-emerald-500 text-white')}`}>
              {(user?.full_name || user?.email || 'E').charAt(0).toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <p className={`text-xs font-bold truncate ${dk('text-white', 'text-gray-900')}`}>{user?.full_name?.split(' ')[0] || 'Utilizador'}</p>
              <p className={`text-[11px] ${dk('text-emerald-400', 'text-emerald-600')}`}>Entregador</p>
            </div>
          </div>
          <InstallMenuItem dark={isDarkMode} />
          <button onClick={toggleTheme}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${dk('text-gray-400 hover:text-white hover:bg-white/5', 'text-gray-600 hover:text-gray-900 hover:bg-gray-100')}`}>
            {isDarkMode ? <><Sun size={13}/><span>Modo Claro</span></> : <><Moon size={13}/><span>Modo Escuro</span></>}
          </button>
          <button onClick={handleLogout}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${dk('text-red-400 hover:bg-red-500/10', 'text-red-600 hover:bg-red-50')}`}>
            <LogOut size={13}/><span>Sair</span>
          </button>
        </div>
      </aside>

      {/* ══ MAIN ══ */}
      <div className="lg:pl-60">

        <header className={`sticky top-0 z-40 backdrop-blur-xl border-b pt-[env(safe-area-inset-top)] ${isHome ? 'hidden lg:block ' : ''}${dk('bg-black/50 border-white/5', 'bg-white/95 border-gray-200')}`}>
          <div className="px-3 sm:px-6 lg:px-8 py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button onClick={() => setSidebarOpen(true)} className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-white/5 flex-shrink-0" aria-label={hasNews ? 'Abrir menu (há novidades na app)' : 'Abrir menu'}>
                <span className="relative">
                  <Menu size={17} className={dk('text-gray-300', 'text-gray-700')}/>
                  {hasNews && <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true"/>}
                </span>
              </button>
              <h2 key={getCurrentPageTitle()} className={`zn-title text-sm font-bold truncate ${dk('text-white', 'text-gray-900')}`}>{getCurrentPageTitle()}</h2>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
              <OnlineToggle state={presence.state} onToggle={presence.toggle} dark={isDarkMode} className="hidden sm:inline-flex" />

              {/* Bell */}
              <div className="relative" data-dd="notif">
                <button data-tip="Notificações" onClick={() => setNotificationsOpen(p => !p)}
                  aria-label="Notificações" className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg border relative transition-colors ${dk('border-white/10 bg-white/5 hover:bg-white/10', 'border-gray-200 bg-gray-50 hover:bg-gray-100')}`}>
                  <Bell size={15} className={dk('text-gray-300', 'text-gray-600')}/>
                  {unreadCount > 0 && (
                    <span className="zn-badge absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-orange-500 text-white text-[11px] font-black flex items-center justify-center">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                {notificationsOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setNotificationsOpen(false)}/>
                    <div
                      className={`zn-menu absolute right-0 mt-2 rounded-xl shadow-2xl border z-50 overflow-hidden ${dk('bg-[#111]/95 border-white/10 backdrop-blur-sm', 'bg-white border-gray-200')}`}
                      style={{ width: 'min(304px, calc(100vw - 24px))' }}>
                      <div className={`p-3 border-b flex items-center justify-between ${dk('border-white/5', 'border-gray-100')}`}>
                        <h3 className={`font-bold text-sm ${dk('text-white', 'text-gray-900')}`}>Notificações</h3>
                        {unreadCount > 0 && <span className="text-[11px] bg-orange-500/20 text-orange-400 px-2 py-0.5 rounded-full font-bold">{unreadCount} novas</span>}
                      </div>
                      <div className="max-h-64 overflow-y-auto">
                        {notifications.length === 0
                          ? <div className="p-8 text-center"><Bell size={24} className={`mx-auto mb-2 ${dk('text-gray-600', 'text-gray-300')}`}/><p className={`text-sm ${dk('text-gray-400', 'text-gray-600')}`}>Sem notificações</p></div>
                          : notifications.slice(0, 5).map(n => (
                            <div key={n.id}
                              onClick={() => { markAsRead(n.id); setNotificationsOpen(false); navigate('/deliverer/notifications'); }}
                              className={`px-4 py-3 border-b cursor-pointer transition-colors ${dk('border-white/5 hover:bg-white/5', 'border-gray-100 hover:bg-gray-50')} ${!n.read ? dk('bg-orange-500/5', 'bg-orange-50/50') : ''}`}>
                              <div className="flex items-start gap-2">
                                {!n.read && <span className="w-1.5 h-1.5 rounded-full bg-orange-400 flex-shrink-0 mt-1.5"/>}
                                <div className="flex-1 min-w-0">
                                  <p className={`text-xs font-semibold truncate ${dk('text-white', 'text-gray-900')}`}>{n.title}</p>
                                  <p className={`text-[11px] mt-0.5 truncate ${dk('text-gray-400', 'text-gray-500')}`}>{n.message}</p>
                                </div>
                              </div>
                            </div>
                          ))
                        }
                      </div>
                      <div className={`p-2.5 border-t ${dk('border-white/5', 'border-gray-100')}`}>
                        <button onClick={() => { navigate('/deliverer/notifications'); setNotificationsOpen(false); }}
                          className={`w-full text-center text-xs font-medium py-1.5 rounded-lg transition-colors ${dk('text-emerald-400 hover:bg-white/5', 'text-emerald-600 hover:bg-gray-50')}`}>
                          Ver todas →
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* User */}
              <div className="relative" data-dd="user">
                <button data-tip="Menu do utilizador" onClick={() => setUserMenuOpen(p => !p)}
                  className={`flex items-center gap-1.5 sm:gap-2 p-1.5 min-h-[44px] rounded-lg border transition-all ${
                    userMenuOpen ? 'border-emerald-500/50 bg-emerald-500/10'
                    : dk('border-white/10 bg-white/5 hover:border-emerald-500/30', 'border-gray-200 bg-gray-50 hover:border-emerald-300')
                  }`}>
                  <div className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs ${dk('bg-gradient-to-br from-emerald-500 to-emerald-600 text-white', 'bg-gradient-to-br from-emerald-400 to-emerald-600 text-white')}`}>
                    {(user?.full_name || user?.email || 'E').charAt(0).toUpperCase()}
                  </div>
                  <div className="hidden md:block text-left">
                    <p className={`text-xs font-bold leading-tight ${dk('text-white', 'text-gray-900')}`}>{(user?.full_name || user?.email || 'Utilizador').split(' ')[0]}</p>
                    <p className={`text-[11px] ${dk('text-emerald-400', 'text-emerald-600')}`}>Entregador</p>
                  </div>
                  <ChevronDown size={12} className={`hidden md:block transition-transform ${userMenuOpen ? 'rotate-180' : ''} ${dk('text-gray-400', 'text-gray-500')}`}/>
                </button>

                {userMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setUserMenuOpen(false)}/>
                    <div className={`zn-menu absolute right-0 mt-2 w-48 rounded-xl shadow-2xl border z-40 py-1 overflow-hidden ${dk('bg-[#111]/95 border-white/10 backdrop-blur-sm', 'bg-white border-gray-200')}`}>
                      {[
                        { to: '/deliverer/profile',  icon: <User size={13}/>,     label: 'Meu Perfil' },
                        { to: '/deliverer/settings', icon: <Settings size={13}/>, label: 'Configurações' },
                      ].map(i => (
                        <Link key={i.to} to={i.to} onClick={() => setUserMenuOpen(false)}
                          className={`flex items-center gap-2.5 px-3 py-2 text-xs transition-colors ${dk('text-gray-300 hover:bg-white/5', 'text-gray-700 hover:bg-gray-100')}`}>
                          {i.icon}<span>{i.label}</span>
                        </Link>
                      ))}
                      <div className={`my-1 border-t ${dk('border-white/5', 'border-gray-100')}`}/>
                      <button onClick={() => { setUserMenuOpen(false); handleLogout(); }}
                        className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium transition-colors ${dk('text-red-400 hover:bg-red-500/10', 'text-red-600 hover:bg-red-50')}`}>
                        <LogOut size={13}/><span>Sair</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className={`outline-none px-4 sm:px-6 lg:p-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-6 ${isHome ? 'pt-[calc(1rem+env(safe-area-inset-top))] lg:pt-6' : 'pt-4'}`}><PushPrompt isDarkMode={isDarkMode}/>{isHome && <OnlineToggle state={presence.state} onToggle={presence.toggle} dark={isDarkMode} className="sm:hidden mb-3" />}{children}</main>

        <footer className={`hidden lg:block px-4 sm:px-6 py-4 border-t text-xs ${dk('border-white/5 bg-black/20', 'border-gray-200')}`}>
          <div className="flex flex-col sm:flex-row justify-between items-center gap-2">
            <p className={dk('text-gray-500', 'text-gray-600')}>© {new Date().getFullYear()} ZOMAR • Entregador</p>
            <div className="flex items-center gap-4">
              {[
                { label: 'Guia rápido', action: openGuide },
                { label: 'Ajuda',   action: () => navigate('/deliverer/help') },
                { label: 'Termos',  action: () => navigate('/deliverer/terms') },
              ].map(b => (
                <button key={b.label} onClick={b.action}
                  className={`transition-colors ${dk('text-gray-400 hover:text-white', 'text-gray-600 hover:text-gray-900')}`}>
                  {b.label}
                </button>
              ))}
              <a href="https://wa.me/258842589799" target="_blank" rel="noopener noreferrer"
                className={`transition-colors ${dk('text-gray-400 hover:text-white', 'text-gray-600 hover:text-gray-900')}`}>
                Suporte
              </a>
            </div>
          </div>
        </footer>
      </div>

      {/* ══ BOTTOM NAV (mobile) ══ */}
      <nav aria-label="Navegação principal"
        className={`lg:hidden fixed bottom-0 inset-x-0 z-30 border-t backdrop-blur-xl pb-[env(safe-area-inset-bottom)] ${dk('bg-[#0a0f12]/95 border-white/[0.07]', 'bg-white/95 border-gray-200')}`}>
        <div className="relative grid grid-cols-5 max-w-lg mx-auto">
          {activeTabIdx >= 0 && (
            <span aria-hidden="true" className="zn-tab-glow" style={{ width: `${100 / bottomTabs.length}%`, transform: `translateX(${activeTabIdx * 100}%)`, transition: 'transform .5s cubic-bezier(.22,1,.36,1)' }}/>
          )}
          <span aria-hidden="true" className="zn-tab-indicator pointer-events-none absolute top-0 left-0 flex justify-center" style={{ width: `${100 / bottomTabs.length}%`, transform: `translateX(${Math.max(activeTabIdx, 0) * 100}%)`, opacity: activeTabIdx < 0 ? 0 : 1 }}>
            <span className="block h-[2px] w-8 rounded-full bg-gradient-to-r from-emerald-400 to-teal-300 shadow-[0_0_12px_rgba(16,185,129,.8)]"/>
          </span>
          {bottomTabs.map(({ label, icon: Icon, to, match }) => {
            const active = match.some(m => location.pathname.startsWith(m));
            return (
              <Link key={to} to={to} aria-current={active ? 'page' : undefined}
                className={`relative zm-press flex flex-col items-center justify-center gap-1 pt-2.5 pb-2 text-[11px] font-semibold transition-colors ${
                  active ? 'text-emerald-500' : dk('text-gray-400 active:text-white', 'text-gray-500 active:text-gray-900')
                }`}>
                <Icon size={21} strokeWidth={active ? 2.4 : 2} className={active ? 'zn-tab-pop' : ''}/>
                <span className="truncate max-w-full px-0.5">{label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {share.count > 0 && share.state !== 'idle' && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed left-3 bottom-24 md:bottom-4 z-40 max-w-[calc(100vw-6rem)] rounded-full px-3 py-1.5 text-xs font-semibold shadow-lg border flex items-center gap-2 ${
            share.state === 'sharing'
              ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30 backdrop-blur'
              : 'bg-amber-500/15 text-amber-400 border-amber-500/30 backdrop-blur'
          }`}
        >
          <span className={`inline-block w-2 h-2 rounded-full ${share.state === 'sharing' ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} aria-hidden />
          {share.state === 'sharing' && 'A partilhar a sua localização em tempo real com o cliente'}
          {share.state === 'denied' && 'Localização bloqueada: active-a no navegador para o cliente ver o trajeto'}
          {share.state === 'unsupported' && 'Este dispositivo não permite partilhar a localização'}
        </div>
      )}

      <OnboardingGuide role="deliverer" isDarkMode={isDarkMode}/>
      <SupportButton isDarkMode={isDarkMode} raiseOnMobile quickQuestions={['Como aceitar uma entrega?','Como receber os meus ganhos?','Problemas com uma entrega']}/>
    </div>
  );
};

export default DelivererLayout;