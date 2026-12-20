import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Lock, RefreshCw } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, Route, Switch, useLocation } from 'wouter';
import { toast } from 'sonner';
import { LoginModal } from '@/components/auth/LoginModal';
import { AppShell } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { tc } from '@/i18n/messages/common';
import { t } from '@/i18n/messages/shell';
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

const SharePreviewPage = lazy(() =>
  import('@/pages/SharePreviewPage').then((m) => ({ default: m.SharePreviewPage }))
);

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-[240px] items-center justify-center text-sm text-muted-foreground">
      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
      {tc('loading')}
    </div>
  );
}

function AdminAuthPrompt({ onOpenLogin }: { onOpenLogin: () => void }) {
  return (
    <div className="mx-auto max-w-md py-12">
      <Card className="py-6 text-center">
        <CardHeader className="items-center pb-2">
          <div className="mb-1 flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Lock className="h-5 w-5" />
          </div>
          <CardTitle className="text-lg">{t('adminLoginRequired')}</CardTitle>
          <CardDescription>{t('adminLoginRequiredDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center gap-2 pt-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/">{t('backHome')}</Link>
          </Button>
          <Button size="sm" onClick={onOpenLogin}>
            {t('adminLogin')}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

function NotFoundView({ authenticated }: { authenticated: boolean }) {
  return (
    <div className="mx-auto max-w-md py-14 text-center space-y-4">
      <p className="font-mono text-4xl font-bold text-muted-foreground">404</p>
      <p className="text-sm text-muted-foreground">{t('pageNotFound')}</p>
      <Button asChild variant="outline" size="sm">
        <Link href={authenticated ? '/admin' : '/'}>
          {authenticated ? t('backToConsole') : t('backHome')}
        </Link>
      </Button>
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
            toast.info(t('sharedContentLoaded'));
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
    toast.success(t('loggedOut'));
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
                  {t('loadingLiveWorkspace')}
                </div>
              }
            >
              <LivePage liveId={params.liveId} onOpenLogin={() => setLoginOpen(true)} />
            </Suspense>
          )}
        </Route>

        {/* Diagram share pages: Worker injects <meta name="share-kind"> (src/routes/drop.ts) */}
        <Route path="/f/*">
          {() => {
            const kind = document.querySelector('meta[name="share-kind"]')?.getAttribute('content');
            if (kind !== 'excalidraw' && kind !== 'drawio') return null;
            return (
              <Suspense fallback={<RouteLoadingFallback />}>
                <SharePreviewPage
                  kind={kind}
                  fileName={decodeURIComponent(
                    document.querySelector('meta[name="share-name"]')?.getAttribute('content') ?? ''
                  )}
                />
              </Suspense>
            );
          }}
        </Route>

        <Route>
          {configQuery.isPending ? (
            <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              {tc('loading')}
            </div>
          ) : configQuery.isError ? (
            <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background px-4 text-center">
              <p className="text-sm text-muted-foreground">{t('configLoadFailed')}</p>
              <Button variant="outline" size="sm" onClick={() => configQuery.refetch()} className="gap-1.5">
                <RefreshCw className="h-3.5 w-3.5" />
                {tc('retry')}
              </Button>
            </div>
          ) : (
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
                      <AdminAuthPrompt onOpenLogin={() => setLoginOpen(true)} />
                    )}
                  </Route>

                  <Route path="/admin/drops/*?">
                    {authenticated ? (
                      <AdminDropsPage />
                    ) : (
                      <AdminAuthPrompt onOpenLogin={() => setLoginOpen(true)} />
                    )}
                  </Route>

                  <Route path="/admin/pipes">
                    {authenticated ? (
                      <AdminPipesPage />
                    ) : (
                      <AdminAuthPrompt onOpenLogin={() => setLoginOpen(true)} />
                    )}
                  </Route>

                  <Route path="/admin/live">
                    {authenticated ? (
                      <AdminLivePage />
                    ) : (
                      <AdminAuthPrompt onOpenLogin={() => setLoginOpen(true)} />
                    )}
                  </Route>

                  <Route path="/pipe/:id">
                    {(params) => (
                      <PipePage
                        pipeId={params.id}
                        config={config}
                        configLoading={configQuery.isPending}
                        onOpenLogin={() => setLoginOpen(true)}
                      />
                    )}
                  </Route>

                  <Route path="/admin/settings">
                    {authenticated ? (
                      <AdminSettingsPage />
                    ) : (
                      <AdminAuthPrompt onOpenLogin={() => setLoginOpen(true)} />
                    )}
                  </Route>

                  <Route>
                    <NotFoundView authenticated={authenticated} />
                  </Route>
                </Switch>
              </Suspense>
            </AppShell>
          )}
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
