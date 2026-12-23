import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import {
  SlidingWindowRateLimiter,
  computeExpiryIso,
  detectDeviceType,
  extractReferrerHost,
  generateShortCode,
  isLinkExpired,
  sanitizeTitle,
  toDayKey,
  validateShortCode,
  validateTargetUrl,
} from './lib/shortlink.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfig = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8')
);

const adminApp =
  getApps().length > 0
    ? getApps()[0]
    : initializeApp({ projectId: firebaseConfig.projectId });

const adminAuth = getAuth(adminApp);
const adminDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '16kb' }));

// 基础安全响应头
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const createLimiter = new SlidingWindowRateLimiter({
  maxRequests: 25,
  windowMs: 60_000,
});

const redirectLimiter = new SlidingWindowRateLimiter({
  maxRequests: 120,
  windowMs: 60_000,
});

function getRequestOrigin(req) {
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.get('host');
  return `${String(proto).split(',')[0].trim()}://${host}`;
}

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderStatusPage({ statusCode, title, message, homeUrl }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} · ShortLink</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif;
      background: #fafafa;
      color: #111827;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: #ffffff;
      border: 1px solid #e5e7eb;
      border-radius: 14px;
      padding: 32px 28px;
      text-align: center;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
    }
    .code {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      background: #f3f4f6;
      color: #4b5563;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 14px;
    }
    h1 {
      margin: 0 0 10px;
      font-size: 20px;
      font-weight: 600;
    }
    p {
      margin: 0 0 24px;
      font-size: 14px;
      line-height: 1.6;
      color: #4b5563;
    }
    a {
      display: inline-block;
      padding: 10px 18px;
      border-radius: 8px;
      background: #111827;
      color: #ffffff;
      text-decoration: none;
      font-size: 14px;
      font-weight: 500;
    }
    a:hover { background: #1f2937; }
  </style>
</head>
<body>
  <main class="card">
    <span class="code">HTTP ${statusCode}</span>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
    <a href="${escapeHtml(homeUrl)}">返回 ShortLink 首页</a>
  </main>
</body>
</html>`;
}

/**
 * 校验客户端请求头中的 Firebase ID Token，严格验签后再绑定 req.uid。
 */
async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: '请先登录账号后再执行此操作' });
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    return res.status(401).json({ error: '缺少有效的身份凭证' });
  }
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    req.uid = decoded.uid;
    return next();
  } catch {
    return res.status(401).json({ error: '登录凭证已过期或无效，请重新登录' });
  }
}

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

/**
 * 创建短链接：校验 URL 与短码、限流保护、利用 Firestore docRef.create 保证并发唯一性。
 */
app.post('/api/links', requireAuth, async (req, res) => {
  const limitResult = createLimiter.check(req.uid);
  if (!limitResult.allowed) {
    res.setHeader('Retry-After', String(limitResult.retryAfterSec));
    return res.status(429).json({
      error: `创建过于频繁，请 ${limitResult.retryAfterSec} 秒后再试`,
    });
  }

  let targetUrl;
  let title;
  let expiresAt;
  let customCode = null;

  try {
    targetUrl = validateTargetUrl(req.body?.targetUrl);
    title = sanitizeTitle(req.body?.title || '');
    expiresAt = computeExpiryIso(req.body?.expiryOption || 'never');
    if (req.body?.customCode && String(req.body.customCode).trim() !== '') {
      customCode = validateShortCode(req.body.customCode);
    }
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const nowIso = new Date().toISOString();
  const maxAttempts = customCode ? 1 : 6;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const code = customCode || generateShortCode(6);
    const docRef = adminDb.collection('links').doc(code);
    const linkData = {
      code,
      targetUrl,
      title,
      ownerId: req.uid,
      isActive: true,
      clickCount: 0,
      createdAt: nowIso,
      expiresAt,
      lastClickedAt: null,
    };

    try {
      // create() 在文档已存在时原子失败（code 6 ALREADY_EXISTS），彻底避免并发覆盖
      await docRef.create(linkData);
      return res.status(201).json({
        link: linkData,
        shortUrl: `${getRequestOrigin(req)}/r/${code}`,
      });
    } catch (err) {
      const isAlreadyExists =
        err?.code === 6 ||
        err?.code === 'already-exists' ||
        String(err?.message || '').includes('ALREADY_EXISTS');
      if (isAlreadyExists) {
        if (customCode) {
          return res.status(409).json({
            error: `短码 "${customCode}" 已被占用，请换一个自定义短码`,
          });
        }
        continue;
      }
      console.error('Create link failed:', err);
      return res.status(500).json({ error: '保存短链接失败，请稍后重试' });
    }
  }

  return res.status(503).json({ error: '短码分配繁忙，请重新尝试' });
});

/**
 * 更新短链接（仅限所有者）：支持修改标题、目标网址、启用状态或重置有效期。
 */
app.patch('/api/links/:code', requireAuth, async (req, res) => {
  let code;
  try {
    code = validateShortCode(req.params.code);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const docRef = adminDb.collection('links').doc(code);
  try {
    const snap = await docRef.get();
    if (!snap.exists) {
      return res.status(404).json({ error: '未找到该短链接' });
    }
    const existing = snap.data();
    if (existing.ownerId !== req.uid) {
      return res.status(403).json({ error: '无权修改他人的短链接' });
    }

    const updates = {};
    if (req.body?.title !== undefined) {
      updates.title = sanitizeTitle(req.body.title);
    }
    if (req.body?.targetUrl !== undefined) {
      updates.targetUrl = validateTargetUrl(req.body.targetUrl);
    }
    if (req.body?.isActive !== undefined) {
      if (typeof req.body.isActive !== 'boolean') {
        return res.status(400).json({ error: 'isActive 必须是布尔值' });
      }
      updates.isActive = req.body.isActive;
    }
    if (req.body?.expiryOption !== undefined) {
      updates.expiresAt = computeExpiryIso(req.body.expiryOption);
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: '没有可更新的字段' });
    }

    await docRef.update(updates);
    return res.json({ link: { ...existing, ...updates } });
  } catch (err) {
    if (err instanceof Error && err.message) {
      return res.status(400).json({ error: err.message });
    }
    console.error('Update link failed:', err);
    return res.status(500).json({ error: '更新短链接失败，请稍后重试' });
  }
});

/**
 * 删除短链接及其关联的点击分析记录（仅限所有者）。
 */
app.delete('/api/links/:code', requireAuth, async (req, res) => {
  let code;
  try {
    code = validateShortCode(req.params.code);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const docRef = adminDb.collection('links').doc(code);
  try {
    const snap = await docRef.get();
    if (!snap.exists) {
      return res.status(404).json({ error: '未找到该短链接' });
    }
    const existing = snap.data();
    if (existing.ownerId !== req.uid) {
      return res.status(403).json({ error: '无权删除他人的短链接' });
    }

    await docRef.delete();

    // 同步清理关联的 clicks 记录，避免孤立统计数据残留
    const clicksSnap = await adminDb
      .collection('clicks')
      .where('ownerId', '==', req.uid)
      .where('code', '==', code)
      .limit(400)
      .get();

    if (!clicksSnap.empty) {
      const batch = adminDb.batch();
      clicksSnap.docs.forEach((doc) => batch.delete(doc.ref));
      await batch.commit();
    }

    return res.json({ deleted: true, code });
  } catch (err) {
    console.error('Delete link failed:', err);
    return res.status(500).json({ error: '删除短链接失败，请稍后重试' });
  }
});

/**
 * 公开短链 302 跳转入口：校验状态与过期时间、原子累计点击数、记录设备与来源事件。
 */
app.get('/r/:code', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  const rate = redirectLimiter.check(clientIp);
  if (!rate.allowed) {
    return res.status(429).send(
      renderStatusPage({
        statusCode: 429,
        title: '访问过于频繁',
        message: '当前短链访问频率过高，请稍等片刻后再试。',
        homeUrl: getRequestOrigin(req),
      })
    );
  }

  let code;
  try {
    code = validateShortCode(req.params.code);
  } catch {
    return res.status(404).send(
      renderStatusPage({
        statusCode: 404,
        title: '短链接不存在',
        message: '你访问的短码格式无效，请检查链接是否完整。',
        homeUrl: getRequestOrigin(req),
      })
    );
  }

  try {
    const docRef = adminDb.collection('links').doc(code);
    const snap = await docRef.get();

    if (!snap.exists) {
      return res.status(404).send(
        renderStatusPage({
          statusCode: 404,
          title: '短链接不存在',
          message: `未找到短码 "${code}" 对应的记录，可能已被删除或拼写有误。`,
          homeUrl: getRequestOrigin(req),
        })
      );
    }

    const link = snap.data();

    if (!link.isActive) {
      return res.status(410).send(
        renderStatusPage({
          statusCode: 410,
          title: '该短链接已停用',
          message: '链接创建者已暂停此短链的跳转访问。',
          homeUrl: getRequestOrigin(req),
        })
      );
    }

    if (isLinkExpired(link.expiresAt)) {
      return res.status(410).send(
        renderStatusPage({
          statusCode: 410,
          title: '该短链接已过期',
          message: '此短链接已超过设定的有效期，无法继续跳转。',
          homeUrl: getRequestOrigin(req),
        })
      );
    }

    const now = new Date();
    const clickedAt = now.toISOString();
    const clickEvent = {
      code,
      ownerId: link.ownerId,
      clickedAt,
      dayKey: toDayKey(now),
      deviceType: detectDeviceType(req.headers['user-agent']),
      referrerHost: extractReferrerHost(req.headers.referer || req.headers.referrer),
    };

    // 原子更新点击计数并写入访问事件，确保 Cloud Run 无状态实例在返回响应前落盘
    await Promise.all([
      docRef.update({
        clickCount: FieldValue.increment(1),
        lastClickedAt: clickedAt,
      }),
      adminDb.collection('clicks').add(clickEvent),
    ]);

    res.setHeader('Cache-Control', 'no-store');
    return res.redirect(302, link.targetUrl);
  } catch (err) {
    console.error('Redirect failed:', err);
    return res.status(500).send(
      renderStatusPage({
        statusCode: 500,
        title: '跳转服务暂时不可用',
        message: '服务器处理跳转时发生异常，请稍后再试。',
        homeUrl: getRequestOrigin(req),
      })
    );
  }
});

// 托管前端静态资源（Vite 构建输出在 dist/）
const distDir = path.join(__dirname, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/r/')) {
      return next();
    }
    return res.sendFile(path.join(distDir, 'index.html'));
  });
}

const port = Number(process.env.PORT || 8080);
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(port, host, () => {
  console.log(`ShortLink server running at http://localhost:${port}`);
});
