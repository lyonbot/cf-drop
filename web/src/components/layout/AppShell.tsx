import {
  Activity,
  ChevronLeft,
  ChevronRight,
  FolderKanban,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Moon,
  Radio,
  Settings,
  Sun,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
}

const ADMIN_NAV: NavItem[] = [
  { href: '/admin', label: '概览与投递', icon: LayoutDashboard },
  { href: '/admin/drops', label: '文件与笔记', icon: FolderKanban },
  { href: '/admin/pipes', label: 'HTTP Pipes', icon: Radio },
  { href: '/admin/live', label: 'Live 协作', icon: Activity },
  { href: '/admin/settings', label: '系统配置', icon: Settings },
];

interface AppShellProps {
  children: ReactNode;
  authenticated: boolean;
  onOpenLogin: () => void;
  onLogout: () => void;
}

function isNavActive(href: string, location: string): boolean {
  if (href === '/admin') {
    return location === '/admin' || location === '/';
  }
  if (href === '/admin/pipes') {
    return location.startsWith('/admin/pipes') || location.startsWith('/pipe/');
  }
  return location.startsWith(href);
}

export function AppShell({ children, authenticated, onOpenLogin, onLogout }: AppShellProps) {
  const [location] = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { resolvedTheme, toggleTheme } = useTheme();

  if (!authenticated) {
    const isWideAnonRoute = location.startsWith('/pipe/');
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col">
        <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur-md">
          <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
            <Link
              href="/"
              className="flex items-center gap-2 rounded-lg font-semibold tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <img src="/icon.svg" alt="cf-drop" className="h-6 w-6 rounded-md" />
              <span className="text-sm">cf-drop</span>
            </Link>

            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={toggleTheme}
                aria-label="切换主题"
                title={resolvedTheme === 'dark' ? '切换浅色模式' : '切换深色模式'}
              >
                {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onOpenLogin}
                data-testid="welcome-login-button"
                className="hidden md:inline-flex gap-1.5 text-muted-foreground hover:text-foreground"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>管理</span>
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onOpenLogin}
                data-testid="mobile-login-button"
                aria-label="管理员登录"
                className="md:hidden gap-1 px-2 text-muted-foreground hover:text-foreground"
              >
                <Lock className="h-3.5 w-3.5" />
                <span className="text-xs">管理</span>
              </Button>
            </div>
          </div>
        </header>

        <main className="flex-1 min-w-0">
          <div
            className={cn(
              'mx-auto w-full px-4 py-5 sm:px-6',
              isWideAnonRoute ? 'max-w-6xl' : 'max-w-4xl'
            )}
          >
            {children}
          </div>
        </main>
      </div>
    );
  }

  const currentNav = ADMIN_NAV.find((item) => isNavActive(item.href, location));
  const isFullWidthRoute = location.startsWith('/admin/drops');

  const navContent = (isCompact = false, onNavigate?: () => void) => (
    <div className="flex h-full flex-col justify-between">
      <div className="space-y-4">
        <div className={cn('flex items-center gap-2.5 px-2 pt-1', isCompact && 'justify-center px-0')}>
          <Link
            href="/admin"
            onClick={onNavigate}
            className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img src="/icon.svg" alt="cf-drop" className="h-8 w-8 shrink-0 rounded-lg border bg-background p-1" />
            {!isCompact ? <span className="text-sm font-semibold tracking-tight">cf-drop</span> : null}
          </Link>
        </div>

        <Separator />

        <nav className="space-y-1">
          {ADMIN_NAV.map((item) => {
            const Icon = item.icon;
            const active = isNavActive(item.href, location);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                  isCompact && 'justify-center px-2'
                )}
                title={isCompact ? item.label : undefined}
                aria-label={isCompact ? item.label : undefined}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!isCompact ? <span>{item.label}</span> : null}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="space-y-2 pt-4">
        <Separator />
        <div className={cn('flex items-center gap-2 pt-1', isCompact ? 'flex-col' : 'justify-between')}>
          <Button
            type="button"
            variant="ghost"
            size={isCompact ? 'icon' : 'sm'}
            onClick={toggleTheme}
            aria-label="切换主题"
            title={resolvedTheme === 'dark' ? '浅色模式' : '深色模式'}
            className={cn(!isCompact && 'flex-1 justify-start gap-2')}
          >
            {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            {!isCompact ? <span>{resolvedTheme === 'dark' ? '浅色' : '深色'}</span> : null}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size={isCompact ? 'icon' : 'sm'}
            onClick={() => {
              onNavigate?.();
              onLogout();
            }}
            aria-label="退出登录"
            title="退出登录"
            data-testid="logout-button"
            className={cn('text-muted-foreground hover:text-destructive', !isCompact && 'gap-1.5')}
          >
            <LogOut className="h-4 w-4" />
            {!isCompact ? <span>登出</span> : null}
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col md:flex-row">
      {/* Desktop Sticky Collapsible Sidebar (>= md) */}
      <aside
        data-testid="desktop-sidebar"
        className={cn(
          'hidden md:flex md:sticky md:top-0 md:h-dvh flex-col shrink-0 border-r bg-sidebar text-sidebar-foreground transition-all duration-200 p-3 relative',
          collapsed ? 'w-[68px]' : 'w-56'
        )}
      >
        {navContent(collapsed)}
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
          title={collapsed ? '展开侧边栏' : '收起侧边栏'}
          className="absolute -right-3 top-6 z-10 flex h-6 w-6 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-xs hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
        </button>
      </aside>

      {/* Mobile Top Bar + Sheet Drawer (< md) */}
      <header
        data-testid="mobile-topbar"
        className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/95 px-4 backdrop-blur md:hidden"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="打开导航菜单"
                data-testid="mobile-menu-trigger"
              >
                <Menu className="h-4 w-4" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 p-0 gap-0" data-testid="mobile-sheet-nav">
              <SheetHeader className="sr-only">
                <SheetTitle>导航菜单</SheetTitle>
              </SheetHeader>
              <div className="flex h-full flex-col p-4">
                {navContent(false, () => setMobileOpen(false))}
              </div>
            </SheetContent>
          </Sheet>
          <Link
            href="/admin"
            className="flex items-center gap-2 font-semibold truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
          >
            <img src="/icon.svg" alt="cf-drop" className="h-6 w-6 shrink-0 rounded" />
            <span className="text-sm truncate">{currentNav?.label ?? 'cf-drop'}</span>
          </Link>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button type="button" variant="ghost" size="icon" onClick={toggleTheme} aria-label="切换主题">
            {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onLogout}
            data-testid="mobile-logout-button"
          >
            登出
          </Button>
        </div>
      </header>

      <main className="flex-1 min-w-0">
        <div
          className={cn(
            isFullWidthRoute
              ? 'w-full px-3 py-3 sm:px-4'
              : 'mx-auto w-full max-w-6xl px-4 py-5 sm:px-6 lg:px-8'
          )}
        >
          {children}
        </div>
      </main>
    </div>
  );
}
