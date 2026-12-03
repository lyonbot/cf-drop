import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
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
import { AdminDashboard } from '@/pages/AdminDashboard';
import { AdminDropsPage } from '@/pages/AdminDropsPage';
import { AdminPipesPage } from '@/pages/AdminPipesPage';
import { AdminSettingsPage } from '@/pages/AdminSettingsPage';
import { PipePage } from '@/pages/PipePage';
import { PlaceholderModulePage } from '@/pages/PlaceholderModulePage';
import { WelcomePage } from '@/pages/WelcomePage';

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
      <AppShell
        authenticated={authenticated}
        onOpenLogin={() => setLoginOpen(true)}
        onLogout={handleLogout}
      >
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

          <Route path="/pipe/:id">
            {(params) => <PipePage pipeId={params.id} config={config} />}
          </Route>

          <Route path="/admin/live">
            {authenticated ? (
              <PlaceholderModulePage
                title="Live 实时协作"
                description="管理 Markdown / tldraw / draw.io 协同编辑会话"
                phase="Phase 4"
              />
            ) : (
              <WelcomePage
                config={config}
                pendingShare={pendingShare}
                onClearShare={handleClearShare}
                onOpenLogin={() => setLoginOpen(true)}
              />
            )}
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
      </AppShell>

      <LoginModal
        open={loginOpen}
        onOpenChange={setLoginOpen}
        onSuccess={handleLoginSuccess}
      />
    </>
  );
}
