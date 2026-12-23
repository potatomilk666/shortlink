import type { ClickEventRecord, ShortLinkRecord } from '../types';

export interface DailyPoint {
  dayKey: string;
  label: string;
  count: number;
}

export interface BreakdownItem {
  key: string;
  label: string;
  count: number;
  percent: number;
}

export function isExpired(expiresAt: string | null): boolean {
  if (!expiresAt) return false;
  const ms = Date.parse(expiresAt);
  if (Number.isNaN(ms)) return false;
  return ms <= Date.now();
}

export function getEffectiveStatus(
  link: ShortLinkRecord
): 'active' | 'disabled' | 'expired' {
  if (!link.isActive) return 'disabled';
  if (isExpired(link.expiresAt)) return 'expired';
  return 'active';
}

export function buildLast7DaysSeries(clicks: ClickEventRecord[]): DailyPoint[] {
  const counts = new Map<string, number>();
  for (const event of clicks) {
    counts.set(event.dayKey, (counts.get(event.dayKey) || 0) + 1);
  }

  const series: DailyPoint[] = [];
  const today = new Date();
  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date(
      Date.UTC(
        today.getUTCFullYear(),
        today.getUTCMonth(),
        today.getUTCDate() - offset
      )
    );
    const dayKey = d.toISOString().slice(0, 10);
    const label = `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
    series.push({
      dayKey,
      label,
      count: counts.get(dayKey) || 0,
    });
  }
  return series;
}

const DEVICE_LABELS: Record<string, string> = {
  desktop: '桌面端',
  mobile: '移动端',
  tablet: '平板',
  bot: '脚本 / 爬虫',
};

export function buildDeviceBreakdown(
  clicks: ClickEventRecord[]
): BreakdownItem[] {
  if (clicks.length === 0) return [];
  const counts = new Map<string, number>();
  for (const event of clicks) {
    const key = event.deviceType || 'desktop';
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => ({
      key,
      label: DEVICE_LABELS[key] || key,
      count,
      percent: Math.round((count / clicks.length) * 100),
    }));
}

export function buildReferrerBreakdown(
  clicks: ClickEventRecord[],
  limit = 5
): BreakdownItem[] {
  if (clicks.length === 0) return [];
  const counts = new Map<string, number>();
  for (const event of clicks) {
    const key = event.referrerHost || 'direct';
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key, count]) => ({
      key,
      label: key === 'direct' ? '直接访问' : key,
      count,
      percent: Math.round((count / clicks.length) * 100),
    }));
}

export function formatShortDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatExpiryLabel(expiresAt: string | null): string {
  if (!expiresAt) return '长期有效';
  if (isExpired(expiresAt)) return `已于 ${formatShortDateTime(expiresAt)} 过期`;
  return `有效期至 ${formatShortDateTime(expiresAt)}`;
}
