# ShortLink · 短链生成与访问统计服务

[![CI](https://github.com/potatomilk666/shortlink/actions/workflows/ci.yml/badge.svg)](https://github.com/potatomilk666/shortlink/actions/workflows/ci.yml)

- **在线演示**：https://shortlink-946495631813.asia-southeast1.run.app

极简专业风全栈短链生成与实时访问分析服务，涵盖**自定义短码、有效期控制、HTTP 302 跳转、实时点击趋势、设备/来源分析、接口滑动窗口限流与细粒度数据权限隔离**。

---

## 核心功能

- **短链生成与并发防重**：支持自动生成 6 位 Base62 密码学随机短码或自定义短码（`3~24` 位），后端使用 Firestore 文档 ID 原子 `create()` 保证并发唯一性，防止覆盖冲突。
- **链接安全校验**：严格校验 `http://` 与 `https://` 协议，拦截 `javascript:`、`data:` 等非法协议并屏蔽系统保留路径。
- **生命周期管理**：支持长期有效 / 24 小时 / 7 天 / 30 天过期策略，支持随时编辑目标网址、暂停/恢复跳转，以及连带清理关联统计日志。
- **HTTP 302 跳转与实时统计**：公开访问 `/r/:code` 时，服务端原子递增 `clickCount` 并记录访问时间、设备类型（桌面端/移动端/平板/爬虫）与来源域名，后台通过实时订阅即时刷新近 7 日柱状图与维度分布。
- **接口限流保护**：内置内存滑动窗口限流器（`SlidingWindowRateLimiter`），对短链创建与高频跳转提供保护并返回标准 `HTTP 429` + `Retry-After`。
- **端到端安全边界**：管理端接口通过 Firebase Admin SDK 严格校验 Google 登录 ID Token 与资源归属（`ownerId`）；Firestore Security Rules 禁止客户端直接伪造写入，仅允许登录用户读取归属自己的数据。

---

## 技术栈与架构

| 层级 | 技术选型 |
| :--- | :--- |
| 前端界面 | React 18 + TypeScript + Vite（响应式极简中文界面 + 原生 SVG 趋势图） |
| 后端服务 | Node.js + Express REST API + HTTP 302 跳转服务 |
| 数据与认证 | Cloud Firestore（Enterprise）+ Firebase Auth（Google 登录） |
| 测试与质量 | Node.js 原生单元测试 (`node --test`) + TypeScript 严格检查 + Firestore Rules ESLint + GitHub Actions CI |
| 部署运行 | Google Cloud Run（无服务器容器化自动扩缩容） |

```text
shortlink/
├── server.js                    # Express 后端（鉴权、限流、短链 CRUD、/r/:code 302 跳转与统计写入）
├── lib/
│   └── shortlink.js             # 纯函数核心领域逻辑（URL/短码校验、Base62 生成、过期计算、滑动窗口限流）
├── src/
│   ├── App.tsx                  # 主工作台（创建短链、KPI 概览、7 日趋势、筛选搜索与列表管理）
│   ├── firebase.ts              # Firebase Web SDK 初始化与结构化错误处理
│   ├── types.ts                 # TypeScript 数据接口定义
│   ├── styles.css               # 极简响应式样式系统
│   ├── components/
│   │   ├── TrendChart.tsx       # 原生 SVG 近 7 日点击柱状图
│   │   └── LinkDetailModal.tsx  # 单条短链统计分析与内联编辑弹窗
│   └── utils/
│       └── analytics.ts         # 7 日时间桶聚合、设备/来源分布统计工具
├── tests/
│   └── shortlink.test.js        # 领域逻辑与限流器单元测试
├── firestore.rules              # 最小权限 Firestore 安全规则
├── firebase-blueprint.json      # 数据模型蓝图定义
└── .github/workflows/ci.yml     # 自动化测试、构建与规则检查流水线
```

---

## 主要接口一览

| 方法与路径 | 鉴权 | 说明 |
| :--- | :---: | :--- |
| `GET /api/health` | 公开 | 服务健康检查 |
| `POST /api/links` | Bearer ID Token | 创建短链（支持自定义短码、标题、有效期；带滑动窗口限流） |
| `PATCH /api/links/:code` | Bearer ID Token | 编辑标题、目标网址、停用/启用状态或重置有效期（仅限所有者） |
| `DELETE /api/links/:code` | Bearer ID Token | 删除短链并同步清理关联点击日志（仅限所有者） |
| `GET /r/:code` | 公开 | 校验状态与有效期、原子记录点击事件并执行 HTTP 302 跳转 |

---

## 本地运行与测试

环境要求：Node.js 20+。

```bash
# 1. 安装依赖
npm install

# 2. 运行单元测试
npm test

# 3. 类型检查与前端构建
npm run build

# 4. 校验 Firestore 安全规则语法
npm run lint:rules

# 5. 启动服务（默认监听 http://localhost:8080）
npm start
```
