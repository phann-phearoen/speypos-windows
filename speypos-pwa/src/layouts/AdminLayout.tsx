import { useEffect } from 'react';
import { useNavigate, Outlet } from 'react-router-dom';
import { LogOut, Users, Coffee, FolderTree, ArrowLeft, Settings2, ClipboardList, Cog, Store, Layers, Ruler, AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/Logo';
import { useAuth } from '@/contexts/AuthContext';
import { NavLink } from '@/components/NavLink';
import { useTranslation } from '@/lib/i18n';
import { useReload, type ReloadReason } from '@/contexts/ReloadContext';

const RELOAD_REASON_LABEL_KEYS: Record<ReloadReason, string> = {
  telegram: 'admin.settings.telegramReporting',
  cloudSync: 'admin.settings.cloudSync',
  localization: 'admin.store.localization',
};

export default function AdminLayout() {
  const navigate = useNavigate();
  const { isAuthenticated, isAdmin, staff, logout } = useAuth();
  const { t } = useTranslation();
  const { pendingReasons, status: reloadStatus, reload } = useReload();
  const isReloading = reloadStatus === 'sending' || reloadStatus === 'waiting' || reloadStatus === 'success';

  const tabs = [
    ...(isAdmin ? [{ id: 'staff', label: t('admin.tab.staff'), icon: <Users className="w-5 h-5" /> }] : []),
    { id: 'menu-items', label: t('admin.tab.menuItems'), icon: <Coffee className="w-5 h-5" /> },
    { id: 'categories', label: t('admin.tab.categories'), icon: <FolderTree className="w-5 h-5" /> },
    { id: 'customizations', label: t('admin.tab.customizations'), icon: <Settings2 className="w-5 h-5" /> },
    { id: 'toppings', label: t('admin.tab.toppings'), icon: <Layers className="w-5 h-5" /> },
    { id: 'cup-sizes', label: t('admin.tab.cupSizes'), icon: <Ruler className="w-5 h-5" /> },
    { id: 'order-history', label: t('admin.tab.orderHistory'), icon: <ClipboardList className="w-5 h-5" /> },
    { id: 'store', label: t('admin.tab.store'), icon: <Store className="w-5 h-5" /> },
    { id: 'settings', label: t('admin.tab.settings'), icon: <Cog className="w-5 h-5" /> },
  ];

  // Protect route: any authenticated staff may enter, page-level access is enforced per tab.
  useEffect(() => {
    if (!isAuthenticated) {
      navigate('/admin/login', { replace: true });
    }
  }, [isAuthenticated, navigate]);

  if (!isAuthenticated) {
    return null;
  }

  const handleLogout = () => {
    logout();
    navigate('/', { replace: true });
  };

  return (
    <div className="h-full bg-background flex flex-col">
      {/* Header */}
      <header className="h-14 bg-pos-header text-pos-header-foreground border-b border-border flex items-center justify-between px-4 shrink-0">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => navigate('/pos/shift')}
            className="text-pos-header-foreground hover:bg-pos-header-foreground/10"
          >
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <Logo variant="compact" size="md" inverted />
          <span className="text-pos-header-foreground/70 text-sm">|</span>
          <span className="font-semibold text-lg tracking-tight text-pos-header-foreground">{t('admin.dashboard')}</span>
        </div>

        <div className="flex items-center gap-4">
          <span className="text-sm text-pos-header-foreground/80">
            {t('admin.welcome')} <span className="font-medium">{staff?.name}</span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleLogout}
            className="text-pos-header-foreground hover:bg-pos-header-foreground/10 gap-2"
          >
            <LogOut className="w-4 h-4" />
            {t('admin.logout')}
          </Button>
        </div>
      </header>

      <div className="flex-1 flex min-h-0">
        {/* Sidebar */}
        <aside className="w-56 bg-card border-r border-border shrink-0 flex flex-col">
          <nav className="p-3 space-y-1 flex-1 min-h-0 overflow-y-auto">
            {tabs.map((tab) => (
              <NavLink
                key={tab.id}
                to={`/admin/${tab.id}`}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-left transition-colors text-foreground hover:bg-muted"
                activeClassName="bg-primary text-primary-foreground hover:bg-primary"
              >
                {tab.icon}
                <span className="font-medium">{tab.label}</span>
              </NavLink>
            ))}
          </nav>

          {(pendingReasons.length > 0 || reloadStatus === 'error') && (
            <div className="p-3 border-t border-border shrink-0 space-y-2" role="status">
              <div className="flex items-start gap-2 text-sm text-warning-subtle-foreground bg-warning-subtle border border-warning/50 rounded-lg p-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p>{reloadStatus === 'error' ? t('admin.store.restartTimeoutDesc') : t('admin.settings.rebootRequired')}</p>
                  {pendingReasons.length > 0 && (
                    <ul className="mt-1 list-disc pl-4 text-xs">
                      {pendingReasons.map((reason) => (
                        <li key={reason}>{t(RELOAD_REASON_LABEL_KEYS[reason])}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
              <Button
                onClick={reloadStatus === 'error' ? () => window.location.reload() : reload}
                disabled={isReloading}
                className="w-full gap-2 bg-warning text-warning-foreground hover:bg-warning/90"
              >
                {isReloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                {reloadStatus === 'sending'
                  ? t('admin.store.sendingRestart')
                  : reloadStatus === 'waiting'
                  ? t('admin.store.waitingReconnect')
                  : reloadStatus === 'error'
                  ? t('admin.store.reloadManually')
                  : t('admin.settings.reload')}
              </Button>
            </div>
          )}
        </aside>

        {/* Main Content */}
        <main className="flex-1 min-w-0 p-6 overflow-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
