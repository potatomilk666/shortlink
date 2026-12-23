export type ExpiryOption = 'never' | '24h' | '7d' | '30d';

export interface ShortLinkRecord {
  code: string;
  targetUrl: string;
  title: string;
  ownerId: string;
  isActive: boolean;
  clickCount: number;
  createdAt: string;
  expiresAt: string | null;
  lastClickedAt: string | null;
}

export interface ClickEventRecord {
  id: string;
  code: string;
  ownerId: string;
  clickedAt: string;
  dayKey: string;
  deviceType: 'desktop' | 'mobile' | 'tablet' | 'bot' | string;
  referrerHost: string;
}

export type LinkStatusFilter = 'all' | 'active' | 'disabled' | 'expired';
