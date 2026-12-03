import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Route, Switch, useLocation } from 'wouter';
import { toast } from 'sonner';
import { LoginModal } from '@/components/auth/LoginModal';
import { AppShell } from '@/components/layout/AppShell';
import { api } from '@/lib/api';
import {
  clearPendingShare,
  readPendingShare,
  type PendingSharePayload,
} from '@/lib/share-store';
import { WelcomePage } from '@/pages/WelcomePage';

const AdminDashboard = lazy(() =>
  import('@/pages/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const AdminDropsPage = lazy(() =>
  import('@/pages/AdminDropsPage').then((m) => ({ default: m.AdminDropsPage }))
);
const AdminPipesPage = lazy(() =>
  import('@/pages/AdminPipesPage').then((m) => ({ default: m.AdminPipesPage }))
);
const AdminLivePage = lazy(() =>
  import('@/pages/AdminLivePage').then((m) => ({ default: m.AdminLivePage }))
);
const AdminSettingsPage = lazy(() =>
  import('@/pages/AdminSettingsPage').then((m) => ({ default: m.AdminSettingsPage }))
);
const PipePage = lazy(() =>
  import('@/pages/PipePage').then((m) => ({ default: m.PipePage }))
);
const LivePage = lazy(() =>
  import('@/pages/LivePage').then((m) => ({ default: m.LivePage }))
);

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-[240px] items-center justify-center text-sm text-muted-foreground">
      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
      加载模块中...
    </div>
  );
}

export function App() {
  const queryClient = useQueryClient();
  const [location, navigate] = useLocation();
  const [loginOpen, setLoginOpen] = useState(false);
  const [pendingShare, setPendingShare] = useState<PendingSharePayload | null>(null);

  const configQuery = useQuery({
    queryKey: ['public', 'config'],
    queryFn: async () => {
      const res = await api.public.config.$get();
      if (!res.ok) throw new Error('Failed to fetch public config');
      return res.json();
    },
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('share') === '1') {
      readPendingShare()
        .then((payload) => {
          if (payload) {
            setPendingShare(payload);
            toast.info('已读取来自系统的分享内容');
          }
        })
        .catch(() => {});
      params.delete('share');
      const nextUrl =
        window.location.pathname + (params.toString() ? `?${params.toString()}` : '');
      window.history.replaceState({}, '', nextUrl);
    }
  }, [location]);

  const config = configQuery.data ?? {
    authenticated: false,
    anonUpload: { enabled: false, canSubmit: false },
    anonPipe: { enabled: false, canCreate: false },
  };
  const authenticated = config.authenticated;

  async function handleLogout() {
    await api.auth.logout.$post();
    await queryClient.invalidateQueries({ queryKey: ['public', 'config'] });
    queryClient.removeQueries({ queryKey: ['admin'] });
    toast.success('已退出管理员登录');
    navigate('/');
  }

  async function handleLoginSuccess() {
    await queryClient.invalidateQueries({ queryKey: ['public', 'config'] });
    await queryClient.invalidateQueries({ queryKey: ['live'] });
    if (location === '/') {
      navigate('/admin');
    }
  }

  async function handleClearShare() {
    await clearPendingShare();
    setPendingShare(null);
  }

  return (
    <>
      <Switch>
        {/* Dedicated Full-Viewport Live Workspace outside AppShell */}
        <Route path="/live/:liveId">
          {(params) => (
            <Suspense
              fallback={
                <div className="flex h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  正在加载协作空间...
                </div>
              }
            >
              <LivePage liveId={params.liveId} onOpenLogin={() => setLoginOpen(true)} />
            </Suspense>
          )}
        </Route>

        <Route>
          <AppShell
            authenticated={authenticated}
            onOpenLogin={() => setLoginOpen(true)}
            onLogout={handleLogout}
          >
            <Suspense fallback={<RouteLoadingFallback />}>
              <Switch>
                <Route path="/">
                  {authenticated ? (
                    <AdminDashboard pendingShare={pendingShare} onClearShare={handleClearShare} />
                  ) : (
                    <WelcomePage
                      config={config}
                      pendingShare={pendingShare}
                      onClearShare={handleClearShare}
                      onOpenLogin={() => setLoginOpen(true)}
                    />
                  )}
                </Route>

                <Route path="/admin">
                  {authenticated ? (
                    <AdminDashboard pendingShare={pendingShare} onClearShare={handleClearShare} />
                  ) : (
                    <WelcomePage
                      config={config}
                      pendingShare={pendingShare}
                      onClearShare={handleClearShare}
                      onOpenLogin={() => setLoginOpen(true)}
                    />
                  )}
                </Route>

                <Route path="/admin/drops">
                  {authenticated ? (
                    <AdminDropsPage />
                  ) : (
                    <WelcomePage
                      config={config}
                      pendingShare={pendingShare}
                      onClearShare={handleClearShare}
                      onOpenLogin={() => setLoginOpen(true)}
                    />
                  )}
                </Route>

                <Route path="/admin/pipes">
                  {authenticated ? (
                    <AdminPipesPage />
                  ) : (
                    <WelcomePage
                      config={config}
                      pendingShare={pendingShare}
                      onClearShare={handleClearShare}
                      onOpenLogin={() => setLoginOpen(true)}
                    />
                  )}
                </Route>

                <Route path="/admin/live">
                  {authenticated ? (
                    <AdminLivePage />
                  ) : (
                    <WelcomePage
                      config={config}
                      pendingShare={pendingShare}
                      onClearShare={handleClearShare}
                      onOpenLogin={() => setLoginOpen(true)}
                    />
                  )}
                </Route>

                <Route path="/pipe/:id">
                  {(params) => <PipePage pipeId={params.id} config={config} />}
                </Route>

                <Route path="/admin/settings">
                  {authenticated ? (
                    <AdminSettingsPage />
                  ) : (
                    <WelcomePage
                      config={config}
                      pendingShare={pendingShare}
                      onClearShare={handleClearShare}
                      onOpenLogin={() => setLoginOpen(true)}
                    />
                  )}
                </Route>

                <Route>
                  <WelcomePage
                    config={config}
                    pendingShare={pendingShare}
                    onClearShare={handleClearShare}
                    onOpenLogin={() => setLoginOpen(true)}
                  />
                </Route>
              </Switch>
            </Suspense>
          </AppShell>
        </Route>
      </Switch>

      <LoginModal
        open={loginOpen}
        onOpenChange={setLoginOpen}
        onSuccess={handleLoginSuccess}
      />
    </>
  );
}
