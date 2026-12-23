import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  onSnapshot,
  query,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  Activity,
  BarChart3,
  Check,
  Copy,
  ExternalLink,
  Link2,
  LogIn,
  LogOut,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  OperationType,
  auth,
  db,
  getStandaloneBrowserUrl,
  handleFirestoreError,
  isEmbeddedWebview,
  normalizeLocalhostOrRedirect,
  signInWithGooglePopup,
  signOutAccount,
} from './firebase';
import type {
  ClickEventRecord,
  ExpiryOption,
  LinkStatusFilter,
  ShortLinkRecord,
} from './types';
import {
  buildDeviceBreakdown,
  buildLast7DaysSeries,
  buildReferrerBreakdown,
  formatExpiryLabel,
  formatShortDateTime,
  getEffectiveStatus,
} from './utils/analytics';
import { TrendChart } from './components/TrendChart';
import { LinkDetailModal } from './components/LinkDetailModal';

const CODE_PATTERN = /^[a-zA-Z0-9_-]{3,24}$/;

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBanner, setAuthBanner] = useState<string | null>(null);
  const [showOpenBrowserLink, setShowOpenBrowserLink] = useState(false);

  const [links, setLinks] = useState<ShortLinkRecord[]>([]);
  const [clicks, setClicks] = useState<ClickEventRecord[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  // 创建短链表单状态
  const [targetUrl, setTargetUrl] = useState('');
  const [customCode, setCustomCode] = useState('');
  const [title, setTitle] = useState('');
  const [expiryOption, setExpiryOption] = useState<ExpiryOption>('never');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [recentCreated, setRecentCreated] = useState<{
    code: string;
    shortUrl: string;
  } | null>(null);

  // 列表筛选与交互状态
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<LinkStatusFilter>('all');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [confirmDeleteCode, setConfirmDeleteCode] = useState<string | null>(
    null
  );
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [selectedCode, setSelectedCode] = useState<string | null>(null);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : '';

  useEffect(() => {
    normalizeLocalhostOrRedirect();
    if (isEmbeddedWebview()) {
      setShowOpenBrowserLink(true);
    }

    let unsubLinks: Unsubscribe | null = null;
    let unsubClicks: Unsubscribe | null = null;

    const unsubAuth = onAuthStateChanged(auth, (currentUser) => {
      unsubLinks?.();
      unsubClicks?.();
      unsubLinks = null;
      unsubClicks = null;

      setUser(currentUser);
      setAuthReady(true);
      setDataError(null);

      if (!currentUser) {
        setLinks([]);
        setClicks([]);
        setLoadingData(false);
        return;
      }

      setAuthBanner(null);
      setLoadingData(true);

      const linksQuery = query(
        collection(db, 'links'),
        where('ownerId', '==', currentUser.uid)
      );
      unsubLinks = onSnapshot(
        linksQuery,
        (snap) => {
          const items: ShortLinkRecord[] = snap.docs
            .map((doc) => doc.data() as ShortLinkRecord)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          setLinks(items);
          setLoadingData(false);
        },
        (err) => {
          setLoadingData(false);
          setDataError('读取短链列表失败，请刷新页面或重新登录。');
          try {
            handleFirestoreError(err, OperationType.LIST, 'links');
          } catch {
            // Structured error already logged by handleFirestoreError
          }
        }
      );

      const clicksQuery = query(
        collection(db, 'clicks'),
        where('ownerId', '==', currentUser.uid)
      );
      unsubClicks = onSnapshot(
        clicksQuery,
        (snap) => {
          const items: ClickEventRecord[] = snap.docs.map((doc) => ({
            id: doc.id,
            ...(doc.data() as Omit<ClickEventRecord, 'id'>),
          }));
          setClicks(items);
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.LIST, 'clicks');
          } catch {
            // Structured error already logged by handleFirestoreError
          }
        }
      );
    });

    return () => {
      unsubAuth();
      unsubLinks?.();
      unsubClicks?.();
    };
  }, []);

  const handleSignIn = async (): Promise<User | null> => {
    setAuthBanner(null);
    const result = await signInWithGooglePopup();
    if (result.errorMessage) {
      setAuthBanner(result.errorMessage);
    }
    if (result.needsExternalBrowser) {
      setShowOpenBrowserLink(true);
    }
    return result.user;
  };

  const handleSignOut = async () => {
    setSelectedCode(null);
    setRecentCreated(null);
    await signOutAccount();
  };

  const callAuthedApi = async (
    targetUser: User,
    url: string,
    init: RequestInit
  ) => {
    const idToken = await targetUser.getIdToken();
    const res = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        ...(init.headers || {}),
      },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error || `请求失败（HTTP ${res.status}）`);
    }
    return body;
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setRecentCreated(null);

    const trimmedUrl = targetUrl.trim();
    if (!trimmedUrl) {
      setFormError('请输入需要缩短的目标网址。');
      return;
    }
    try {
      const parsed = new URL(trimmedUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setFormError('仅支持以 http:// 或 https:// 开头的网页链接。');
        return;
      }
    } catch {
      setFormError('网址格式不正确，请包含 https:// 前缀。');
      return;
    }

    const trimmedAlias = customCode.trim();
    if (trimmedAlias && !CODE_PATTERN.test(trimmedAlias)) {
      setFormError('自定义短码仅支持 3~24 位字母、数字、下划线或连字符。');
      return;
    }

    let activeUser = auth.currentUser;
    if (!activeUser) {
      activeUser = await handleSignIn();
      if (!activeUser) return;
    }

    setCreating(true);
    try {
      const data = await callAuthedApi(activeUser, '/api/links', {
        method: 'POST',
        body: JSON.stringify({
          targetUrl: trimmedUrl,
          customCode: trimmedAlias || undefined,
          title: title.trim(),
          expiryOption,
        }),
      });
      setTargetUrl('');
      setCustomCode('');
      setTitle('');
      setExpiryOption('never');
      setRecentCreated({
        code: data.link.code,
        shortUrl: `${origin}/r/${data.link.code}`,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '创建短链失败');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (link: ShortLinkRecord) => {
    const activeUser = auth.currentUser;
    if (!activeUser) return;
    setBusyCode(link.code);
    try {
      await callAuthedApi(activeUser, `/api/links/${encodeURIComponent(link.code)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !link.isActive }),
      });
    } catch (err) {
      setDataError(err instanceof Error ? err.message : '更新状态失败');
    } finally {
      setBusyCode(null);
    }
  };

  const handleSaveEdit = async (
    code: string,
    payload: { title: string; targetUrl: string; expiryOption?: ExpiryOption }
  ) => {
    const activeUser = auth.currentUser;
    if (!activeUser) throw new Error('请先登录后再保存修改');
    await callAuthedApi(activeUser, `/api/links/${encodeURIComponent(code)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  };

  const handleDelete = async (code: string) => {
    const activeUser = auth.currentUser;
    if (!activeUser) return;
    setBusyCode(code);
    try {
      await callAuthedApi(activeUser, `/api/links/${encodeURIComponent(code)}`, {
        method: 'DELETE',
      });
      if (selectedCode === code) setSelectedCode(null);
      setConfirmDeleteCode(null);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : '删除短链失败');
    } finally {
      setBusyCode(null);
    }
  };

  const copyShortUrl = async (code: string) => {
    const fullUrl = `${origin}/r/${code}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedCode(code);
      setTimeout(() => {
        setCopiedCode((prev) => (prev === code ? null : prev));
      }, 1800);
    } catch {
      setCopiedCode(null);
    }
  };

  const dailySeries = useMemo(() => buildLast7DaysSeries(clicks), [clicks]);
  const deviceBreakdown = useMemo(() => buildDeviceBreakdown(clicks), [clicks]);
  const referrerBreakdown = useMemo(
    () => buildReferrerBreakdown(clicks, 5),
    [clicks]
  );

  const metrics = useMemo(() => {
    const activeCount = links.filter(
      (l) => getEffectiveStatus(l) === 'active'
    ).length;
    const totalClicks = links.reduce((sum, l) => sum + (l.clickCount || 0), 0);
    const last7Clicks = dailySeries.reduce((sum, p) => sum + p.count, 0);
    return {
      totalLinks: links.length,
      activeCount,
      totalClicks,
      last7Clicks,
    };
  }, [links, dailySeries]);

  const filteredLinks = useMemo(() => {
    const kw = searchTerm.trim().toLowerCase();
    return links.filter((link) => {
      const status = getEffectiveStatus(link);
      if (statusFilter !== 'all' && status !== statusFilter) return false;
      if (!kw) return true;
      return (
        link.code.toLowerCase().includes(kw) ||
        link.title.toLowerCase().includes(kw) ||
        link.targetUrl.toLowerCase().includes(kw)
      );
    });
  }, [links, searchTerm, statusFilter]);

  const selectedLink = useMemo(
    () => links.find((l) => l.code === selectedCode) || null,
    [links, selectedCode]
  );

  const standaloneUrl =
    typeof window !== 'undefined' ? getStandaloneBrowserUrl() : '/';

  return (
    <div className="app-shell">
      <header className="top-nav">
        <div className="top-nav-inner">
          <div className="brand-group">
            <span className="brand-mark" aria-hidden="true">
              <Link2 size={17} />
            </span>
            <div>
              <span className="brand-name">ShortLink</span>
              <span className="brand-sub">短链生成与访问统计</span>
            </div>
          </div>

          <div className="nav-actions">
            {!authReady ? (
              <span className="muted-sm">正在检查登录状态...</span>
            ) : user ? (
              <div className="user-pill">
                <span className="user-avatar" aria-hidden="true">
                  {(user.displayName || user.email || 'U').slice(0, 1).toUpperCase()}
                </span>
                <span className="user-name">
                  {user.displayName || user.email}
                </span>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={handleSignOut}
                >
                  <LogOut size={14} />
                  <span>退出</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={handleSignIn}
              >
                <LogIn size={14} />
                <span>Sign in with Google</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="page-container">
        {(authBanner || showOpenBrowserLink) && !user && (
          <div className="notice-banner" role="alert">
            <span>
              {authBanner ||
                '如果在内嵌预览窗口中无法弹出 Google 登录框，请在新浏览器标签页中打开本页面进行登录。'}
            </span>
            <a
              href={standaloneUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="banner-link"
            >
              Open in Browser to Sign In
              <ExternalLink size={13} />
            </a>
          </div>
        )}

        {dataError && (
          <div className="alert-error" role="alert">
            {dataError}
          </div>
        )}

        {/* 创建短链工作区 */}
        <section className="card create-card">
          <div className="card-header">
            <div>
              <h1 className="page-title">创建短链接</h1>
              <p className="page-desc">
                将冗长网址转为简洁短链，支持自定义短码、有效期控制与实时访问统计。
              </p>
            </div>
          </div>

          <form className="create-form" onSubmit={handleCreateSubmit}>
            <label className="field">
              <span className="field-label">目标长链接 *</span>
              <input
                type="url"
                required
                maxLength={2048}
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                placeholder="https://github.com/potatomilk666"
              />
            </label>

            <div className="form-grid-three">
              <label className="field">
                <span className="field-label">自定义短码（可选）</span>
                <div className="input-prefix-wrap">
                  <span className="input-prefix">/r/</span>
                  <input
                    type="text"
                    maxLength={24}
                    value={customCode}
                    onChange={(e) => setCustomCode(e.target.value)}
                    placeholder="留空自动生成"
                  />
                </div>
              </label>

              <label className="field">
                <span className="field-label">标题备注（可选）</span>
                <input
                  type="text"
                  maxLength={80}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="例如：简历作品集入口"
                />
              </label>

              <label className="field">
                <span className="field-label">有效期</span>
                <select
                  value={expiryOption}
                  onChange={(e) =>
                    setExpiryOption(e.target.value as ExpiryOption)
                  }
                >
                  <option value="never">长期有效</option>
                  <option value="24h">24 小时后过期</option>
                  <option value="7d">7 天后过期</option>
                  <option value="30d">30 天后过期</option>
                </select>
              </label>
            </div>

            {formError && (
              <div className="alert-error" role="alert">
                {formError}
              </div>
            )}

            <div className="create-footer">
              <span className="helper-note">
                {user
                  ? '短链创建后即刻生效，每次跳转都会自动计入实时统计。'
                  : '提交时将自动引导你通过 Google 账号登录，以安全保存和管理你的专属短链。'}
              </span>
              <button
                type="submit"
                className="btn-primary"
                disabled={creating}
              >
                <Plus size={16} />
                <span>{creating ? '正在生成...' : '生成短链'}</span>
              </button>
            </div>
          </form>

          {recentCreated && (
            <div className="created-callout">
              <div className="created-info">
                <span className="created-badge">已生成</span>
                <code className="mono-code">{recentCreated.shortUrl}</code>
              </div>
              <div className="created-actions">
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => copyShortUrl(recentCreated.code)}
                >
                  {copiedCode === recentCreated.code ? (
                    <Check size={14} />
                  ) : (
                    <Copy size={14} />
                  )}
                  <span>
                    {copiedCode === recentCreated.code ? '已复制' : '复制短链'}
                  </span>
                </button>
                <a
                  href={recentCreated.shortUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-ghost btn-sm"
                >
                  <ExternalLink size={14} />
                  <span>测试跳转</span>
                </a>
              </div>
            </div>
          )}
        </section>

        {/* 数据概览 KPI */}
        <section className="kpi-grid" aria-label="数据概览">
          <div className="kpi-card">
            <div className="kpi-head">
              <span>总短链数</span>
              <Link2 size={16} className="kpi-icon" />
            </div>
            <strong className="kpi-value tabular">{metrics.totalLinks}</strong>
          </div>
          <div className="kpi-card">
            <div className="kpi-head">
              <span>启用中</span>
              <Activity size={16} className="kpi-icon" />
            </div>
            <strong className="kpi-value tabular">{metrics.activeCount}</strong>
          </div>
          <div className="kpi-card">
            <div className="kpi-head">
              <span>累计总点击</span>
              <MousePointerClick size={16} className="kpi-icon" />
            </div>
            <strong className="kpi-value tabular">{metrics.totalClicks}</strong>
          </div>
          <div className="kpi-card">
            <div className="kpi-head">
              <span>近 7 日点击</span>
              <BarChart3 size={16} className="kpi-icon" />
            </div>
            <strong className="kpi-value tabular">{metrics.last7Clicks}</strong>
          </div>
        </section>

        {/* 访问趋势与维度分析 */}
        {user && (
          <section className="analytics-grid">
            <div className="card">
              <div className="section-head">
                <h2 className="section-title">近 7 日访问趋势</h2>
                <span className="muted-sm">按日统计</span>
              </div>
              <TrendChart points={dailySeries} />
            </div>

            <div className="card analytics-side">
              <div>
                <div className="section-head">
                  <h2 className="section-title">设备与来源分布</h2>
                  <span className="muted-sm">全部短链</span>
                </div>
                {deviceBreakdown.length === 0 ? (
                  <p className="muted-empty">
                    访问任意一条你创建的短链后，这里会实时展示设备类型与来源统计。
                  </p>
                ) : (
                  <div className="side-breakdowns">
                    <div>
                      <h3 className="mini-heading">设备类型</h3>
                      <ul className="breakdown-list">
                        {deviceBreakdown.map((item) => (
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
                    </div>

                    <div>
                      <h3 className="mini-heading">主要来源</h3>
                      <ul className="breakdown-list">
                        {referrerBreakdown.map((item) => (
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
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* 我的短链列表 */}
        <section className="card list-card">
          <div className="list-toolbar">
            <div className="toolbar-left">
              <h2 className="section-title">短链管理</h2>
              {user && (
                <div className="filter-tabs" role="tablist" aria-label="状态筛选">
                  {(
                    [
                      ['all', '全部'],
                      ['active', '启用中'],
                      ['disabled', '已停用'],
                      ['expired', '已过期'],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="tab"
                      aria-selected={statusFilter === value}
                      className={
                        statusFilter === value
                          ? 'filter-tab filter-tab-active'
                          : 'filter-tab'
                      }
                      onClick={() => setStatusFilter(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {user && (
              <div className="search-box">
                <Search size={15} className="search-icon" />
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="搜索短码、标题或原链接..."
                  aria-label="搜索短链"
                />
              </div>
            )}
          </div>

          {!user ? (
            <div className="empty-state">
              <p className="empty-title">登录后查看与管理你的短链</p>
              <p className="empty-desc">
                你可以直接填写上方表单生成第一条短链，或先点击登录同步你的历史链接与实时点击统计。
              </p>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleSignIn}
              >
                <LogIn size={15} />
                <span>Sign in with Google</span>
              </button>
            </div>
          ) : loadingData ? (
            <div className="empty-state">
              <p className="empty-desc">正在加载你的短链列表...</p>
            </div>
          ) : filteredLinks.length === 0 ? (
            <div className="empty-state">
              <p className="empty-title">
                {links.length === 0 ? '还没有创建短链' : '没有匹配的短链记录'}
              </p>
              <p className="empty-desc">
                {links.length === 0
                  ? '在上方输入任意网址，立刻生成你的第一条短链接并测试跳转。'
                  : '试试清空搜索关键词或切换状态筛选标签。'}
              </p>
            </div>
          ) : (
            <div className="link-list">
              {filteredLinks.map((link) => {
                const status = getEffectiveStatus(link);
                const shortUrl = `${origin}/r/${link.code}`;
                const isBusy = busyCode === link.code;

                return (
                  <article key={link.code} className="link-row">
                    <div className="link-main">
                      <div className="link-top-line">
                        <button
                          type="button"
                          className="link-short-btn"
                          onClick={() => setSelectedCode(link.code)}
                        >
                          <code className="mono-code">/r/{link.code}</code>
                        </button>
                        <span className={`status-pill status-${status}`}>
                          {status === 'active'
                            ? '启用中'
                            : status === 'disabled'
                              ? '已停用'
                              : '已过期'}
                        </span>
                        {link.title && (
                          <span className="link-title-text">{link.title}</span>
                        )}
                      </div>

                      <p className="link-target truncate" title={link.targetUrl}>
                        {link.targetUrl}
                      </p>

                      <div className="link-meta-line">
                        <span>创建于 {formatShortDateTime(link.createdAt)}</span>
                        <span>·</span>
                        <span>{formatExpiryLabel(link.expiresAt)}</span>
                        {link.lastClickedAt && (
                          <>
                            <span>·</span>
                            <span>
                              最近访问 {formatShortDateTime(link.lastClickedAt)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="link-right">
                      <div className="click-counter">
                        <strong className="tabular">{link.clickCount}</strong>
                        <span>次点击</span>
                      </div>

                      <div className="row-actions">
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => copyShortUrl(link.code)}
                          title="复制短链接"
                        >
                          {copiedCode === link.code ? (
                            <Check size={14} />
                          ) : (
                            <Copy size={14} />
                          )}
                          <span>
                            {copiedCode === link.code ? '已复制' : '复制'}
                          </span>
                        </button>

                        <a
                          href={shortUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-ghost btn-sm"
                          title="打开测试跳转"
                        >
                          <ExternalLink size={14} />
                        </a>

                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => setSelectedCode(link.code)}
                          title="查看统计与编辑"
                        >
                          <BarChart3 size={14} />
                          <span>详情</span>
                        </button>

                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          disabled={isBusy}
                          onClick={() => handleToggleActive(link)}
                          title={link.isActive ? '停用短链' : '恢复启用'}
                        >
                          {link.isActive ? (
                            <Pause size={14} />
                          ) : (
                            <Play size={14} />
                          )}
                        </button>

                        {confirmDeleteCode === link.code ? (
                          <button
                            type="button"
                            className="btn-danger btn-sm"
                            disabled={isBusy}
                            onClick={() => handleDelete(link.code)}
                          >
                            确认删除
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn-ghost btn-sm btn-danger-hover"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteCode(link.code)}
                            title="删除短链"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {selectedLink && (
        <LinkDetailModal
          link={selectedLink}
          clicks={clicks}
          shortUrl={`${origin}/r/${selectedLink.code}`}
          onClose={() => setSelectedCode(null)}
          onSaveEdit={handleSaveEdit}
        />
      )}
    </div>
  );
}

export default App;
