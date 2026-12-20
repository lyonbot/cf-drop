import dayjs from 'dayjs';
import { t } from '@/i18n/messages/format';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val < 10 && idx > 0 ? val.toFixed(1) : Math.round(val * 10) / 10} ${units[idx]}`;
}

export function formatTime(ms: number | null | undefined): string {
  if (!ms) return '-';
  return dayjs(ms).format('YYYY-MM-DD HH:mm');
}

export function formatRelativeTime(ms: number | null | undefined): string {
  if (!ms) return '-';
  const diffMs = Date.now() - ms;
  if (diffMs < 60_000) return t('justNow');
  if (diffMs < 3_600_000) return t('minutesAgo', { n: Math.floor(diffMs / 60_000) });
  if (diffMs < 86_400_000) return t('hoursAgo', { n: Math.floor(diffMs / 3_600_000) });
  const target = dayjs(ms);
  const now = dayjs();
  if (now.startOf('day').diff(target.startOf('day'), 'day') === 1) {
    return t('yesterdayAt', { time: target.format('HH:mm') });
  }
  if (target.year() === now.year()) {
    return target.format('MM-DD HH:mm');
  }
  return target.format('YYYY-MM-DD');
}
