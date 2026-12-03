import { Lock } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { ResponsiveModal } from '@/components/layout/ResponsiveModal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';

interface LoginModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

export function LoginModal({ open, onOpenChange, onSuccess }: LoginModalProps) {
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!password.trim()) {
      setError('请输入管理员密码');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await api.auth.login.$post({
        json: { password },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error || `登录失败 (${res.status})`);
        return;
      }
      setPassword('');
      toast.success('管理员登录成功');
      onOpenChange(false);
      onSuccess();
    } catch {
      setError('网络请求异常，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title="管理员登录"
      description="输入部署时配置的管理员密码以解锁全量文件管理、Pipe 控制台与 Live 协作。"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="admin-password-input">管理员密码</Label>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="admin-password-input"
              data-testid="login-password-input"
              type="password"
              autoFocus
              autoComplete="current-password"
              placeholder="请输入密码..."
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="pl-9"
            />
          </div>
          {error ? (
            <p className="text-xs font-medium text-destructive" data-testid="login-error">
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="submit" disabled={submitting} data-testid="login-submit-button">
            {submitting ? '验证中...' : '登录'}
          </Button>
        </div>
      </form>
    </ResponsiveModal>
  );
}
