# CNFANS 项目发布规范

本文件是 CNFANS 仓库的永久项目规范，适用于所有开发、发布、验收和清理工作。上级规则见 `/Users/dayu/Developer/DEVELOPER_PROJECT_RULES.md`。

## 1. GitHub 是唯一权威源码

- 只有 GitHub `main` 上的提交可作为正式发布来源。
- 不得从本地未提交状态、未推送分支或 `site/` 工作区直接部署任何生产环境。
- Vercel 部署、Cloudflare Worker 部署、D1 migration 均必须能对应到一个明确的 GitHub Commit。Worker 部署须在 `--message` 或 `--tag` 中记录源码 Commit。
- Worker 版本 ID 和 Vercel 部署 ID 都不是 Git SHA，必须分别记录。

## 2. 按实际差异确定发布范围

- 发布前，以上一次正式生产基线与目标 Commit 的实际 `git diff` 判断受影响层：前端（Vercel）、Worker（`workers/catalog-api/`）、D1 migration（`workers/catalog-api/migrations/`）、R2 或其他外部资源。
- 差异涉及哪一层，就必须发布并验收哪一层；未涉及的层不得发布。
- `main` 上若有未经批准的其他改动，必须先识别和隔离，不得顺带发布。
- 前端依赖新的 API 字段或查询时，对应 Worker 必须在同一发布中上线，或者前端必须兼容旧 Worker。

## 3. 初始计划不能成为遗漏理由

- 任务初始范围只是起点。核查中发现功能必须依赖的层，应在报告中明确列出，并取得授权后补齐。
- 不得以“原计划只发布前端”为由，把只部分生效的功能报告为已完成。
- 某一层被明确禁止发布时，报告必须写明该功能在生产中尚未完整生效。

## 4. 分四层记录实际状态

每次发布报告必须分别记录以下四层的实际状态，不能互相替代：

| 层 | 必须记录 |
|---|---|
| GitHub | `main` Commit SHA、父提交、推送方式 |
| Vercel | Production 部署 ID、状态、对应 Commit、正式域名别名 |
| Cloudflare Worker | Worker 名称、版本 ID、部署 ID、流量比例、源码 Commit、绑定 |
| D1 / R2 | 已应用 migration 编号、本次是否写入/删除/迁移 |

测试通过、部署成功和业务功能生效是三个不同结论，必须分别验证、分别记录。

## 5. 功能完整性优先

- 一项功能只有在所有依赖层都已上线、生产只读验收通过后，才能报告为 `RELEASE COMPLETE`。
- 只完成部分层时，必须报告为部分发布，并列出未完成的层和影响。
- 出现生产回归时，立即回滚到最近兼容版本，并报告未完成事项。

## 6. 清理在完整发布之后

- 测试服务、构建缓存和工作树只能在全部层发布完成并验收通过后清理。
- 移除工作树前，确认其中没有独有的未提交或未推送成果。
- 不得清理或修改 `site/` 工作区、其他项目或任何生产数据。

## 7. 禁止无意义的重复部署

- 某一层的源码与当前生产一致时，不得重复部署该层。
- 不得重复执行已应用的 D1 migration，不得重复处理已完成的 R2 数据。
- 仅修改文档的提交通过既有 Git 集成触发的 Vercel 部署属于正常行为，但不得手动额外部署。

## 8. 当前正式生产版本基准（Media Library V3.0.3 / SEO-GEO V3.2.4）

- **SEO / GEO 当前正式版本**：`V3.2.4`（完整保留）
- **Media Library 当前正式版本**：`V3.0.3 — Upload Performance & Concurrency`
- **正式发布时间**：`2026-12-12 15:36–16:36 (Asia/Shanghai)`（UTC `2026-12-12T07:36Z–08:36Z`）
- **功能发布 Commit SHA**：`f57f9a4261bc604cb620da6ca248a3d486448395`（Git Tree `85028e7482f686f4658b4d0101114c6277190d98`，父提交 `1623acf30569080d824c24a026afe26fcb3837ac`）
- **Vercel Production 功能部署 ID**：`dpl_3BPn82ARYgP7bjnPek7vBjET7kHE`（READY，正式域名 `https://www.cnfans.co.uk`、`https://cnfans.co.uk`）
- **Cloudflare Worker Production**：`cnfansuk-catalog-api`，Version ID `3f45ce19-13c3-455e-aa4b-afce5b413220`，部署时间 `2026-12-12T07:36:39.207Z`，流量 `100%`，Tag `media-v3.0.3`，源码 Commit `f57f9a4261bc604cb620da6ca248a3d486448395`
- **D1 / R2 变更**：本次无 D1 Migration（生产最新已应用迁移维持 `0022_media_library_v3.sql`），未变更 R2 绑定（`cnfansuk-products` / `cnfansuk-media-private`）及公开权限策略
- **已生效上传并发配置**：
  - 前端文件级并发 `fileConcurrency = 4`、图片解码/编码并发 `prepareConcurrency = 2`、单文件分片并发 `chunkConcurrency = 2`、浏览器全局请求上限 `requestConcurrency = 6`、瞬断重试 `retryAttempts = 2`
  - Worker / R2：多分片 `HEAD` 预检并发 `4`、Multipart `uploadPart` 并发 `2`、`createUpload` 与过期清理独立 D1 读查询并行化、`MediaV3CaseEditor` 三阶段安全并发（并发上传 → 保序 `/apply` → 原子 `PATCH`）
- **R2 小文件快速路径**：`PUT /admin/media/uploads/:sessionId/parts/0?complete=1`（≤ 4 MiB 单分片在内存校验签名与 SHA-256 后单次 `MEDIA_PRIVATE.put(..., { sha256 })` 直写正式路径并原子提交 D1，单图上传请求 `5 → 4`，R2 操作 `11 → 4`，0 临时分片、0 Multipart；前端对旧 Worker 保留自动回退 `POST /complete`）
- **双端同步发布要求**：后续涉及上传协议、查询字段或快速路径变更时，Vercel 前端与 Cloudflare Worker 必须同步发布并验证，不得仅发单端后宣称功能完整生效
- **已知限制**：
  1. 全仓存在既有无关 ESLint 报错 `components/CartProvider.tsx:35`（非 Media Library 引入）。
  2. 极端不可压缩大尺寸随机噪声 PNG 的 `2600px / 0.94` WebP 预览图可能超过 Vercel 单请求 4 MiB 上限而返回 413（真实业务图片压缩率正常不受影响，失败可独立识别与恢复）。
  3. 本地隔离环境或模拟 60ms 延迟性能测试数据仅用于架构对比，不代表真实公网上传耗时。
- **回滚基准**：
  - Vercel 上一正式部署：`dpl_TpGDuSB4L5CC4ttrnP9uKkfXqJQ2`（Commit `1623acf30569080d824c24a026afe26fcb3837ac`，V3.0.2 前端）
  - Cloudflare Worker 上一正式版本：`b0187e46-9687-437e-be28-c2235cf53e64`（Tag `media-v3.0.2`，Commit `2c589166eb5673d2df66dab8e4c61605de1af956`）

## 9. 当前正式运费与配送政策基准（Shipping Policy V3.2）

- **当前正式版本**：`Shipping Policy V3.2`（完整保留 `SEO / GEO V3.2.4` 与 `Media Library V3.0.3`）
- **正式发布时间**：`2026-12-16 17:58–18:03 (Asia/Shanghai)`（UTC `2026-12-16T09:58Z–10:03Z`）
- **功能发布 Commit SHA**：`8270548a250b0bc4be424ece005456e774b73bc7`（Git Tree `ac92a63ca921dd551df78e661f328f06aa94158a`，父提交 `ff1e32b31334c4ace42f8e0bb4b545925f3fdb00`）
- **Vercel Production 功能部署 ID**：`dpl_VycQ3M2AtL6y5rs9hBG3oX6R3zsE`（READY，GitHub Deployment `8596002705`，正式域名 `https://www.cnfans.co.uk`、`https://cnfans.co.uk`）
- **Cloudflare Worker Production**：`cnfansuk-catalog-api`，Version ID `599dcfe7-f2f5-4f27-ab9c-4c741cdc2d91`，部署时间 `2026-12-16T09:59:10.643Z`，流量 `100%`，Tag `shipping-v3.2`，源码 Commit `8270548a250b0bc4be424ece005456e774b73bc7`
- **D1 / R2 变更**：本次无 D1 写入与 Schema Migration（生产历史订单维持 `150` 笔，`0` 笔 CH/NO/MC 订单，最新迁移维持 `0022_media_library_v3.sql`），未变更 R2 绑定与权限
- **权威配送矩阵（`lib/shipping.ts` 与 `lib/checkoutCountries.ts`）**：
  - **14 条正式 Shipping Plans / 29 个正式配送国家 / 83 个展开配送选项**（已从 Checkout 与 Worker 报价/新建订单链路移除 `CH`、`NO`、`MC`，不支持国家返回 `400 UNSUPPORTED_DELIVERY_COUNTRY` 且不回退 V1 模板；历史订单读取与同 `checkoutSessionId` 幂等重试保持不受影响）
  - **英国（`GB` / GBP）**：Royal Mail Tracked `£10`（推荐、包邮资格）、Evri `£10`（包邮资格）、FedEx Priority `£35`（不包邮）；包邮门槛 **`£180`**
  - **德国、荷兰、爱尔兰（`DE / NL / IE` / EUR）**：DHL `€10`（唯一推荐标准配送、包邮资格）、FedEx Priority `€40`（不包邮），**严禁新增 `eu-dhl-alternative`**；包邮门槛 **`€200`**
  - **其余 24 个欧洲国家（`FR / IT / PL / BE / ES / PT` + 18 个 PostPlus 国家 / EUR）**：本地推荐标准配送 `€10`（Colis Privé / IT Post / InPost / bpost / CTT / PostPlus，包邮资格）、第二选项 DHL `€15`（**不包邮**）、FedEx Priority `€40`（**不包邮**）；包邮门槛 **`€200`**
  - **美国（`US` / USD）**：USPS `$12`（推荐、包邮资格）、FedEx Priority `$45`（不包邮）；包邮门槛 **`$250`**
  - **独立币种包邮配置**：`FREE_SHIPPING_THRESHOLDS = { GBP: 180, EUR: 200, USD: 250 }` 与 `getFreeShippingThreshold(currency)`，Checkout、Worker 与 SEO/GEO 统一读取，不再混用单值 `180`
- **双端同步发布要求**：Checkout 前端与 Cloudflare Worker 共享 `lib/shipping.ts`，后续任何运费、配送国家或包邮门槛变更必须同步发布 GitHub `main`、Vercel Production 与 Cloudflare Worker，严禁关闭 `expectedQuoteMatches()` 报价校验
- **回滚基准**：
  - Vercel 上一正式部署：`dpl_A5xtv874hQGmw7ug1MzMc1ejrF8d`（Commit `ff1e32b31334c4ace42f8e0bb4b545925f3fdb00`）
  - Cloudflare Worker 上一正式版本：`3f45ce19-13c3-455e-aa4b-afce5b413220`（Tag `media-v3.0.3`，Commit `f57f9a4261bc604cb620da6ca248a3d486448395`）

## 10. 永久生产发布五项共同验收标准与资源消耗审查规范（V4.1.3 起永久生效）

从 V4.1.3 起，CNFANS 每一次生产发布都必须同时通过以下**五项共同验收标准**，不得只看功能跑通或构建成功而忽略长期资源与运营成本：

1. **功能正确性**：业务链路、数据一致性、权限边界、历史兼容与失败回滚全部验证通过。
2. **SEO + GEO**：Metadata、Canonical、JSON-LD、Sitemap、Robots、AI 搜索爬虫策略与可抓取内链保持完整一致。
3. **页面及操作性能**：首屏渲染、分类/筛选/分页/详情页跳转、后台检索与批量操作响应达到目标且无明显卡顿。
4. **数据库、CDN、Worker、R2 资源消耗**：控制无意义 Prefetch、Vercel Function 回源、D1 行读取/写入与 R2 读写次数。
5. **长期运营成本**：避免将单次工具调用、批量上架或后台检索放大为全表扫描或持续性高额账单支出。

### 强制资源消耗审查项（上线前必检）

- **高频商品查询**：后台及内部程序按 `id` 或完整 `product_code` 读取单件商品必须走主键或唯一索引（如 `GET /admin/products/by-id/:id`、`GET /admin/products/by-code/:code` 或精确快速路径），禁止对单件读取触发全表 `LIKE` 扫描与冗余 `SELECT COUNT(*)`；新增查询或排序必须经 `EXPLAIN QUERY PLAN` 与 D1 `rows_read` 核验。
- **批量写入与采集上架**：批量商品上架、修改、分类调整不得在每次单件写入时重读全量商品目录、重复上传相同 R2 对象或重复执行无变化 D1 写入。
- **全局缓存失效与缓存分层**：公开只读目录/详情页可采用短周期带 Tag 的 Next Data Cache / ISR 与 Worker 版本化边缘缓存，并在后台写接口成功后执行精准 `revalidateTag` / `revalidatePath`；后台管理、购物车、Checkout、订单、客户隐私与支付响应严禁使用公开共享缓存（必须 `private, no-store`）；保留 V4.1.2 定向 `prefetch={false}` 策略。
- **Sitemap 重建**：严禁每修改/上架一件商品就立即触发全表 D1 Sitemap 重建与 R2 覆写；必须通过持久化变更标记（`sitemap_refresh_state`）、合并刷新与跨实例租约锁避免并发重复重建，同时保留 R2 Last-Known-Good 快照与 50,000 URL 协议校验。

## 11. 永久 SEO 内容防回归保护规范

- **未经用户明确授权，不得修改已经上线的 SEO 内容、首页 H1、Meta Description、商品 URL、分类路径、Canonical、收录规则、结构化数据及 SEO 指南。**
- 任何功能开发、性能优化、安全修复或界面微调均不得顺带改写首页品牌文案、Meta Description、已上线 SEO 指南正文或变更既有路由/规范链接/索引策略。
- 首页核心 SEO 文案受自动化回归测试 `tests/seoContentRestoration.test.mjs` 保护；未经用户明确书面授权，不得修改或删除该测试，亦不得降低既有缓存、资源、安全与业务测试标准。

## 12. 永久商品详情与采集翻译防回归保护规范（Collector V2.0.1）

- 10004 采集上架商品的 `Product Details` 必须以独立条目列表（`<ul className="pdp-fact-list pdp-collector-description"><li>...</li></ul>`）逐条渲染，禁止回退为长段散文 `<p>` 块或合并条目；历史非采集商品保持原有 `FactList` 与手风琴结构不变。
- `Product Specifications` 仅展示供应商明确给出的结构化字段，标准键名为 `Material`、`Construction`、`Colour`、`Fit`、`Weight`，严禁展示 `Gender`、`Available Sizes` / `Sizes` 或将 `Construction` 回退为 `Craftsmanship`。
- 本规则受 `tests/collectorProductDetails.test.mjs` 与 10004 `tests/translation-rules-regression.test.mjs` 双重自动化回归保护，未经用户明确授权不得弱化或删除。
