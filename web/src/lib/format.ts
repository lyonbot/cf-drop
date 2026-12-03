import dayjs from 'dayjs';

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
