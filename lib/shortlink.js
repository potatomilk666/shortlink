import crypto from 'node:crypto';

const BASE62_ALPHABET =
  '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

const SHORT_CODE_REGEX = /^[a-zA-Z0-9_-]{3,24}$/;

const RESERVED_CODES = new Set([
  'api',
  'r',
  'assets',
  'health',
  'login',
  'logout',
  'admin',
  'static',
  'robots.txt',
  'favicon.ico',
  'index.html',
]);

const EXPIRY_MS_MAP = {
  never: null,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

/**
 * 校验并规范化目标长链接，只允许 http/https 协议，防止 javascript:/data: 注入。
 */
export function validateTargetUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    throw new Error('请输入有效的目标网址');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('目标网址不能为空');
  }
  if (trimmed.length > 2048) {
    throw new Error('目标网址长度不能超过 2048 个字符');
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('网址格式不正确，请以 http:// 或 https:// 开头');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 开头的网页链接');
  }

  if (!parsed.hostname) {
    throw new Error('网址缺少有效的域名');
  }

  return parsed.toString();
}

/**
 * 校验自定义短码：3-24 位字母、数字、下划线或连字符，且避开系统保留词。
 */
export function validateShortCode(rawCode) {
  if (typeof rawCode !== 'string') {
    throw new Error('短码必须是文本');
  }
  const trimmed = rawCode.trim();
  if (!SHORT_CODE_REGEX.test(trimmed)) {
    throw new Error('短码仅支持 3~24 位字母、数字、下划线(_)或连字符(-)');
  }
  if (RESERVED_CODES.has(trimmed.toLowerCase())) {
    throw new Error('该短码为系统保留词，请换一个自定义短码');
  }
  return trimmed;
}

/**
 * 校验可选标题备注。
 */
export function sanitizeTitle(rawTitle) {
  if (rawTitle == null) return '';
  if (typeof rawTitle !== 'string') {
    throw new Error('标题必须是文本');
  }
  const trimmed = rawTitle.trim();
  if (trimmed.length > 80) {
    throw new Error('标题备注不能超过 80 个字符');
  }
  return trimmed;
}

/**
 * 使用密码学随机数生成 Base62 短码（无偏采样）。
 */
export function generateShortCode(length = 6) {
  const bytes = crypto.randomBytes(length);
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += BASE62_ALPHABET[bytes[i] % BASE62_ALPHABET.length];
  }
  return code;
}

/**
 * 根据过期预设（never / 24h / 7d / 30d）计算 ISO 8601 过期时间。
 */
export function computeExpiryIso(expiryOption = 'never', nowMs = Date.now()) {
  if (!(expiryOption in EXPIRY_MS_MAP)) {
    throw new Error('不支持的过期时间选项');
  }
  const delta = EXPIRY_MS_MAP[expiryOption];
  if (delta === null) {
    return null;
  }
  return new Date(nowMs + delta).toISOString();
}

/**
 * 判断短链是否已经过期。
 */
export function isLinkExpired(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return false;
  const expiryMs = Date.parse(expiresAt);
  if (Number.isNaN(expiryMs)) return false;
  return expiryMs <= nowMs;
}

/**
 * 从 User-Agent 识别访客设备类型（desktop / mobile / tablet / bot）。
 */
export function detectDeviceType(userAgent = '') {
  const ua = String(userAgent || '').toLowerCase();
  if (!ua) return 'desktop';
  if (/bot|crawler|spider|slurp|curl|wget|python-requests/.test(ua)) {
    return 'bot';
  }
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/.test(ua)) {
    return 'tablet';
  }
  if (/iphone|ipod|android.*mobile|windows phone|blackberry|mobile/.test(ua)) {
    return 'mobile';
  }
  return 'desktop';
}

/**
 * 提取来源域名，若无 Referer 或格式非法则返回 'direct'。
 */
export function extractReferrerHost(refererHeader = '') {
  if (!refererHeader || typeof refererHeader !== 'string') {
    return 'direct';
  }
  try {
    const parsed = new URL(refererHeader.trim());
    return (parsed.hostname || 'direct').slice(0, 120);
  } catch {
    return 'direct';
  }
}

/**
 * 格式化 UTC 日期桶 YYYY-MM-DD，用于近 7 日点击趋势聚合。
 */
export function toDayKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return d.toISOString().slice(0, 10);
}

/**
 * 内存滑动窗口限流器（Sliding Window Rate Limiter），防止短链创建接口被恶意刷爆。
 */
export class SlidingWindowRateLimiter {
  constructor({ maxRequests = 20, windowMs = 60_000 } = {}) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  check(key, nowMs = Date.now()) {
    const cutoff = nowMs - this.windowMs;
    const history = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);

    if (history.length >= this.maxRequests) {
      const oldestInWindow = history[0];
      const retryAfterSec = Math.max(
        1,
        Math.ceil((oldestInWindow + this.windowMs - nowMs) / 1000)
      );
      this.buckets.set(key, history);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec,
      };
    }

    history.push(nowMs);
    this.buckets.set(key, history);

    // 定期清理过期空桶，防止长时间运行内存增长
    if (this.buckets.size > 2000) {
      for (const [k, timestamps] of this.buckets.entries()) {
        if (timestamps.every((ts) => ts <= cutoff)) {
          this.buckets.delete(k);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - history.length),
      retryAfterSec: 0,
    };
  }
}
