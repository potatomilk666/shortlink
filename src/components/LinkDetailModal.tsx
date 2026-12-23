import { useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Save,
  X,
} from 'lucide-react';
import type {
  ClickEventRecord,
  ExpiryOption,
  ShortLinkRecord,
} from '../types';
import {
  buildDeviceBreakdown,
  buildLast7DaysSeries,
  buildReferrerBreakdown,
  formatExpiryLabel,
  formatShortDateTime,
} from '../utils/analytics';
import { TrendChart } from './TrendChart';

interface LinkDetailModalProps {
  link: ShortLinkRecord;
  clicks: ClickEventRecord[];
  shortUrl: string;
  onClose: () => void;
  onSaveEdit: (
    code: string,
    payload: { title: string; targetUrl: string; expiryOption?: ExpiryOption }
  ) => Promise<void>;
}

export function LinkDetailModal({
  link,
  clicks,
  shortUrl,
  onClose,
  onSaveEdit,
}: LinkDetailModalProps) {
  const [title, setTitle] = useState(link.title);
  const [targetUrl, setTargetUrl] = useState(link.targetUrl);
  const [expiryOption, setExpiryOption] = useState<'' | ExpiryOption>('');
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copied, setCopied] = useState(false);

  const linkClicks = clicks
    .filter((c) => c.code === link.code)
    .sort((a, b) => b.clickedAt.localeCompare(a.clickedAt));

  const dailySeries = buildLast7DaysSeries(linkClicks);
  const devices = buildDeviceBreakdown(linkClicks);
  const referrers = buildReferrerBreakdown(linkClicks, 5);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shortUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setEditError(null);
    setSavedNotice(false);
    setSaving(true);
    try {
      const payload: {
        title: string;
        targetUrl: string;
        expiryOption?: ExpiryOption;
      } = { title, targetUrl };
      if (expiryOption) {
        payload.expiryOption = expiryOption;
      }
      await onSaveEdit(link.code, payload);
      setExpiryOption('');
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2200);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : '保存修改失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-modal-title"
      onClick={onClose}
    >
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 id="detail-modal-title" className="modal-title">
              {link.title || `短链 /r/${link.code}`}
            </h2>
            <div className="modal-short-row">
              <code className="mono-code">{shortUrl}</code>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={handleCopy}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                <span>{copied ? '已复制' : '复制'}</span>
              </button>
              <a
                href={shortUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-ghost btn-sm"
              >
                <ExternalLink size={14} />
                <span>测试跳转</span>
              </a>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭详情"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="detail-meta-strip">
            <div>
              <span className="meta-label">累计点击</span>
              <strong className="meta-value tabular">{link.clickCount}</strong>
            </div>
            <div>
              <span className="meta-label">创建时间</span>
              <strong className="meta-value">
                {formatShortDateTime(link.createdAt)}
              </strong>
            </div>
            <div>
              <span className="meta-label">最近访问</span>
              <strong className="meta-value">
                {formatShortDateTime(link.lastClickedAt)}
              </strong>
            </div>
            <div>
              <span className="meta-label">有效期</span>
              <strong className="meta-value">
                {formatExpiryLabel(link.expiresAt)}
              </strong>
            </div>
          </div>

          <section className="detail-section">
            <h3 className="section-subtitle">近 7 日访问趋势</h3>
            <TrendChart points={dailySeries} height={150} />
          </section>

          <div className="detail-two-col">
            <section className="detail-section">
              <h3 className="section-subtitle">设备分布</h3>
              {devices.length === 0 ? (
                <p className="muted-empty">暂无访问记录，点击上方「测试跳转」即可实时统计。</p>
              ) : (
                <ul className="breakdown-list">
                  {devices.map((item) => (
                    <li key={item.key} className="breakdown-item">
                      <div className="breakdown-row">
                        <span>{item.label}</span>
                        <span className="tabular muted">
                          {item.count} ({item.percent}%)
                        </span>
                      </div>
                      <div className="breakdown-track">
                        <div
                          className="breakdown-fill"
                          style={{ width: `${item.percent}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="detail-section">
              <h3 className="section-subtitle">访问来源</h3>
              {referrers.length === 0 ? (
                <p className="muted-empty">暂无来源数据。</p>
              ) : (
                <ul className="breakdown-list">
                  {referrers.map((item) => (
                    <li key={item.key} className="breakdown-item">
                      <div className="breakdown-row">
                        <span className="truncate">{item.label}</span>
                        <span className="tabular muted">
                          {item.count} ({item.percent}%)
                        </span>
                      </div>
                      <div className="breakdown-track">
                        <div
                          className="breakdown-fill breakdown-fill-soft"
                          style={{ width: `${item.percent}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="detail-section">
            <h3 className="section-subtitle">编辑短链信息</h3>
            <form className="edit-form" onSubmit={handleSubmit}>
              <div className="form-grid-two">
                <label className="field">
                  <span className="field-label">标题备注</span>
                  <input
                    type="text"
                    maxLength={80}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="例如：个人简历 GitHub 入口"
                  />
                </label>
                <label className="field">
                  <span className="field-label">重置有效期（可选）</span>
                  <select
                    value={expiryOption}
                    onChange={(e) =>
                      setExpiryOption(e.target.value as '' | ExpiryOption)
                    }
                  >
                    <option value="">保持当前设置不变</option>
                    <option value="never">改为长期有效</option>
                    <option value="24h">从现在起 24 小时</option>
                    <option value="7d">从现在起 7 天</option>
                    <option value="30d">从现在起 30 天</option>
                  </select>
                </label>
              </div>
              <label className="field">
                <span className="field-label">目标网址</span>
                <input
                  type="url"
                  required
                  maxLength={2048}
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                  placeholder="https://example.com"
                />
              </label>

              {editError && (
                <div className="alert-error" role="alert">
                  {editError}
                </div>
              )}

              <div className="edit-actions">
                {savedNotice && (
                  <span className="saved-pill">
                    <Check size={14} /> 已保存更新
                  </span>
                )}
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={saving}
                >
                  <Save size={15} />
                  <span>{saving ? '保存中...' : '保存修改'}</span>
                </button>
              </div>
            </form>
          </section>

          {linkClicks.length > 0 && (
            <section className="detail-section">
              <h3 className="section-subtitle">最近访问日志（最多 8 条）</h3>
              <div className="recent-log-table">
                {linkClicks.slice(0, 8).map((ev) => (
                  <div key={ev.id} className="recent-log-row">
                    <span className="tabular muted">
                      {formatShortDateTime(ev.clickedAt)}
                    </span>
                    <span className="chip-neutral">{ev.deviceType}</span>
                    <span className="truncate muted">
                      {ev.referrerHost === 'direct'
                        ? '直接访问'
                        : ev.referrerHost}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
