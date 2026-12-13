# 官網接 Directus 執行計劃

給下一輪對話照做。本文件是執行契約；做完後把長期規範寫回 `docs/ARCHITECTURE_CONTEXT.md`，本文件留作這次導入紀錄。

## 0. 已鎖定的決定

- 官網（`www` / `sendemail.ai`）內容改由獨立 **Directus** 提供。公開渲染仍是現有 `sendemail-web`（Next.js 15 App Router）。
- Directus 使用現有 `global-mariadb`，**新資料庫** `sendemail_cms`。不寫入 `sendemail_saas` 租戶表，不新增 Postgres。
- 不上 Payload，不上 Strapi，不上視覺畫布（Puck）。拖拽的意思是：員工用既有區塊組頁、排序、發布。
- 控制台 `app.sendemail.ai`、計費、配額、金鑰庫、SSO、bounce **不搬**。
- 定價**金額**仍讀現有 `supported_currencies`（API）。Directus 只決定定價頁如何排，不成為價格主檔。
- 自動翻譯、GTM／Meta Pixel **這次不做**。預留全站設定欄位即可。
- 快取：這次**改為**帶 tag 的 Data Cache，並做發布 Webhook。現況 `cache: 'no-store'` 不能當成上線方案留下來。
- 多語：英文是唯一 fallback。欄位級在 Next 讀取層解決，不靠 Directus 查詢參數。
- 預覽：兩組權杖。訪客只看已發布；Draft Mode 才讀草稿。
- 型別：只讓 Directus 讀取層與兩個 route handler 進 TypeScript 檢查。不要把整個 `web/src/app/*Tab.js` 改成 TypeScript。

## 1. 現況錨點（改之前先讀）

| 位置 | 現況 |
|---|---|
| `web/src/app/marketing/[[...slug]]/page.js` | Server Component。`fetch(..., { cache: 'no-store' })` 打 `http://sendemail-api:8096/api/v1/public/cms`。已有 `generateMetadata`、hreflang、JSON-LD（`safeJsonLd`）。 |
| `web/src/app/marketing/MarketingClient.js` | 所有 slug 同一版：固定導覽、hero、四張定價卡。 |
| `web/src/middleware.js` | `www`／裸網域把 `/`、`/pricing`、`/features`、`/security`、`/docs` rewrite 到 `/marketing...`。`/api` 直接放行。 |
| `web/src/app/sitemap.js`、`robots.js` | 五條路徑寫死。 |
| `web/src/app/layout.js` | `<html lang="zh-Hant">` 寫死。 |
| `api/routes_superadmin_cms.js` | 公開 CMS：缺語系退回 `en`（頁面級）。SuperAdmin 可改 JSON。 |
| `docker-compose.yml` | `sendemail-web` **沒有** `env_file`。映像 `output: 'standalone'`，`node server.js`，埠 8095。網路 `global-net`（external）。 |
| `web/package.json` | 只有 `next`、`react`、`react-dom`。沒有 `test`／`lint` script，沒有 TypeScript。 |
| 部署 | `.github/workflows/deploy.yml` 只重建 `sendemail-web`、`sendemail-api`、`sendemail-worker`、`smtp-bounce-receiver`。禁止 `docker compose down -v`。 |

## 2. 目標架構

```
員工瀏覽器
  → 127.0.0.1:<管理埠>  Directus（僅本機，不對公網）
  → MariaDB 資料庫 sendemail_cms

訪客 www
  → sendemail-web
      已發布：DIRECTUS_READ_TOKEN，只取 status=published，Data Cache + tag
      預覽：Draft Mode Cookie + DIRECTUS_PREVIEW_TOKEN

Directus Flow（僅「變成已發布」）
  → POST http://sendemail-web:8095/api/revalidate
  → revalidateTag
```

管理介面第一期只綁 `127.0.0.1`。員工用 SSH tunnel。不要在這次做公開網域、不要併進租戶 SuperAdmin 登入。

## 3. 環境變數

根目錄 `.env`（不進 Git）與 `.env.example`（進 Git，值留空）：

| 鍵 | 用途 |
|---|---|
| `DIRECTUS_KEY` | Directus 隨機 key |
| `DIRECTUS_SECRET` | Directus 隨機 secret |
| `DIRECTUS_ADMIN_EMAIL` | 第一個管理員，僅 bootstrap |
| `DIRECTUS_ADMIN_PASSWORD` | 僅 bootstrap。文件寫明上線後改密碼，且不要長期依賴預設 |
| `DIRECTUS_PUBLIC_URL` | 員工打開後台的來源，例如 `http://127.0.0.1:8055` |
| `DIRECTUS_DB_DATABASE` | `sendemail_cms` |
| `DIRECTUS_DB_USER` / `DIRECTUS_DB_PASSWORD` | 只擁有 `sendemail_cms` 的帳號 |
| `CMS_REVALIDATE_SECRET` | Flow → Next 的共享密鑰 |
| `CMS_PREVIEW_SECRET` | Live Preview 查詢參數 |
| `DIRECTUS_URL` | 容器內網，`http://sendemail-directus:8055` |
| `DIRECTUS_READ_TOKEN` | 靜態權杖，角色只能讀已發布 |
| `DIRECTUS_PREVIEW_TOKEN` | 靜態權杖，角色可讀草稿與已發布。只留在 Next 伺服器 |

`sendemail-web` 的 compose 要帶入後面五個（`CMS_*`、`DIRECTUS_URL`、兩個 token）。**不要**用 `NEXT_PUBLIC_`。做完後驗證：只改 token、`docker compose up -d` 重啟 web、**不** rebuild，伺服器讀到的是新值。若被 build 內嵌，改為 runtime 讀取（不要把權杖打進客戶端 bundle）。

Directus 映像寫死次版本標籤，不要用 `latest`。

上傳目錄用具名 volume（例如 `sendemail_directus_uploads`）。禁止 `down -v`。

## 4. 內容模型

在 Directus 建好後把結構匯出成程式可重跑的快照（schema apply），不要只存在某台資料庫裡。

### 角色

- **Administrator**：可改資料模型。只有工程師。
- **Editor**：可增刪改頁面、區塊、導覽、媒體、發布。不能改欄位結構、不能管權杖。

### `pages`

- `status`：`draft`｜`published`（Directus 原生 draft）
- `slug`：`home`、`pricing`、`features`… 與語系無關，唯一
- `translations`（一對多）語言：`en`、`zh-Hant`、`zh-Hans`
  - `seo_title`、`seo_description`、`og_image`（檔案）
  - `schema_jsonld`（JSON，可空）
  - `blocks`：Many-to-Any，指向下面區塊集合，可排序

`home` 對應網址 `/`，其餘 `/[slug]`。第一期 slug 白名單與現況對齊：`home`、`pricing`、`features`、`security`、`docs`。模型允許 Editor 加新 slug；Next middleware 的 `MARKETING_PATHS` 要改成「非控制台路徑都進 marketing」，否則新頁會落到控制台。控制台路徑（登入、工作台）仍只在 `app` 主機。

### 區塊集合（各有 `translations`）

每種區塊的翻譯欄位都是可選字串或 JSON。渲染前先跑 fallback。

| 集合 | 欄位（每語系） | 版面 |
|---|---|---|
| `block_hero` | `eyebrow`、`title`、`subtitle`、`primary_label`、`primary_href`、`secondary_label`、`secondary_href` | 置中主視覺 |
| `block_columns` | `heading`、`items`（JSON 陣列：`title`、`body`，最多 3） | 等寬欄 |
| `block_richtext` | `body`（Markdown 或受限 HTML，實作時選定一種並跳脫） | 單欄長文 |
| `block_faq` | `heading`、`items`（JSON：`question`、`answer`） | FAQ，並可輸出 `FAQPage` JSON-LD |
| `block_cta` | `title`、`body`、`label`、`href` | 結尾呼籲 |
| `block_pricing` | `heading`、`footnote` | 只排版。金額向現有公開幣別 API 要，不複製價錢 |

新區塊種類＝改 schema 快照＋加一個 React 元件＋重跑型別生成。Editor 不能在後台自造區塊種類。

### `navigation`（singleton 或單筆）

- `translations.header_links`、`translations.footer_links`：JSON 陣列 `{ label, href }`
- `translations.footer_note`

### `site_settings`（singleton）

- `default_locale`：`en`
- `locales`：啟用的語言代碼陣列
- 預留 `gtm_container_id`、`meta_pixel_id`（這次不載入腳本）

### 種子

從現有 `cms_pages_i18n`（若有資料）匯入 `home` 等 slug 的 `seo_*` 與 `content_blocks.hero_title`／`hero_subtitle` 到 `block_hero`。沒有資料就種英文佔位，五個 slug 皆 `published`。

## 5. Next 讀取層契約

新目錄 `web/src/lib/cms/`（TypeScript）。官方頁面改為呼叫這裡，不再直接 `fetch` Directus。

### `resolveLocaleFallback`

```ts
resolveLocaleFallback(value, locale, fallback = 'en')
```

規則：

1. 翻譯列不存在：整份用 `en`。頁面沒有任何 `en` 列則該頁 404。
2. 翻譯列存在：每個字串欄位獨立判斷。`null`、`undefined`、空白字串視為缺譯，改用 `en` 同一欄位。
3. JSON 陣列（columns／faq 的 `items`）以索引對齊：該索引的 `title` 缺譯才補英文 `title`，不要整份陣列換成英文。
4. 區塊在目標語系是空物件時，改用英文區塊；英文也沒有則略過該塊，不渲染空殼。
5. 函式是純函式，不打網路。

### 快取 tag

| tag | 何時清 |
|---|---|
| `cms:page:{slug}` | 該頁發布 |
| `cms:nav` | 導覽發布 |
| `cms:settings` | 全站設定發布 |
| `cms:sitemap` | 任何頁面發布（增刪 slug） |

正式請求：`cache: 'force-cache'` 加上對應 tag，並 `next: { tags }`。Draft Mode 請求：`cache: 'no-store'`，且**不要**寫入上述 tag。

Directus Flow 條件：

- 觸發：`pages`、上述 `block_*`、`navigation`、`site_settings` 的 items 更新。
- **僅當**結果是已發布（頁面 `status = published`，或區塊所屬頁面已發布）。草稿儲存不打 Webhook。
- `POST http://sendemail-web:8095/api/revalidate`
- Header：`x-cms-revalidate-secret: $CMS_REVALIDATE_SECRET`
- Body：`{ "tags": ["cms:page:pricing", "cms:sitemap"] }`（Flow 能組出 slug 就帶頁 tag；組不出就只送 `cms:sitemap` 加 `cms:nav`，Next 端拒絕空 body）。

`/api/revalidate`：密鑰用時間常數比較；失敗 401；成功對每個 tag `revalidateTag`。只接受上表前綴，拒絕任意字串。

### 預覽

1. Directus Live Preview URL 指向  
   `https://www.sendemail.ai/api/preview?secret=<CMS_PREVIEW_SECRET>&slug=<slug>&locale=<locale>`  
   本機則用 `http://127.0.0.1:8095/api/preview?...`。
2. `/api/preview` 驗證 secret 與 slug 字元（小寫英數與連字號）。通過後 `draftMode().enable()`，302 到 `/{slug}?lang={locale}`（`home` → `/?lang=`）。
3. 頁面看到 draft mode 才用 `DIRECTUS_PREVIEW_TOKEN`，否則用 `DIRECTUS_READ_TOKEN`，並且查詢加 `filter[status][_eq]=published`。
4. `/api/draft/disable` 關閉 draft mode 並導回該頁。
5. 兩個 token 與 secret 不出現在 HTML、日誌、錯誤 JSON。

### 渲染

`web/src/app/marketing/` 依區塊 `__typename` 或集合名稱選元件。未知區塊略過並在伺服器 log 記名稱，頁面仍 200。

共用殼：Header（讀 navigation）、Footer、Breadcrumb（首頁不顯示；其餘 `首頁 / 頁名`）。語系切換改連到同一 slug 的 `?lang=`。第一期可以維持查詢參數，不必改成 `/zh-Hant/pricing`。`generateMetadata` 的 canonical 與 hreflang 要帶語系。

`layout.js` 的 `lang` 改由行銷頁自己的文件語言決定（行銷路由包一層 layout）。控制台仍可維持現有語系，不要為了官網把整個 app 改成英文。

`sitemap.js` 改向 Directus 要已發布 slug，使用 `cms:sitemap` tag。`robots.js` 維持封鎖 `/api/`。

JSON-LD：沿用現有 `safeJsonLd`。全站 Organization 仍寫在程式裡。頁面 `schema_jsonld` 有值才附加。`block_faq` 另外輸出 `FAQPage`。

### 型別

- 依賴：`@directus/sdk`。生成器擇一：`directus-sdk-typegen` 或從 Directus OpenAPI 生成，寫死在 `web/package.json` 的 script `cms:types`。
- 產出 `web/src/lib/cms/directus-schema.d.ts`（進 Git）。
- `web/tsconfig.json` 的 `include` **只含** `src/lib/cms/**/*.ts`、`src/app/api/revalidate/**`、`src/app/api/preview/**`、`src/app/api/draft/**`。
- script `typecheck`：`tsc --noEmit`。
- 沒有 `lint` script 就不要新增 lint。
- 改 Directus 欄位後的定義：重跑 `cms:types`，提交 d.ts，`typecheck` 通過。

### 測試

`web/package.json` 增加 `test`，用 Node 內建測試跑 `resolveLocaleFallback`（欄位空白、缺翻譯列、items 索引對齊、空區塊略過）。不要為了 Directus 去起測試資料庫。

## 6. 執行階段

每階段做完就停，用該階段的完成定義自檢。不要跳階段，不要順手做 GTM 或自動翻譯。

### 階段 A — 容器與資料庫

- 在 MariaDB 建立 `sendemail_cms` 與專用帳號（權限只限該庫）。
- `docker-compose.yml` 增加 `sendemail-directus`：`global-net`、`env_file: .env`、上傳 volume、埠只綁 `127.0.0.1`。
- `.env.example` 補第 3 節的鍵，值為空。
- 部署 workflow 的重建清單加上 `sendemail-directus`。文件寫明仍禁止 `down -v`。
- 完成定義：本機能開 Directus 登入頁；`sendemail_saas` 表結構無變更；web 控制台仍可開。

### 階段 B — 模型、角色、種子

- 依第 4 節建集合、translations、M2A、兩個角色、兩顆靜態權杖。
- schema 可重跑（快照進倉庫，路徑在階段 B 的 PR 說明寫清楚，建議 `directus/snapshot.json`）。
- 種子五個已發布頁，至少各有一個英文 hero。
- Editor 帳號登入後看不到資料模型設定。
- 完成定義：用 READ token 的 REST 只能看到 `published`；用 PREVIEW token 能看到 draft。把結果記在階段說明，不要把 token 寫進 Git。

### 階段 C — 讀取層、快取、預覽

- 實作第 5 節。`MarketingClient` 拆成殼＋區塊元件，或由 Server Component 直接輸出區塊、只把語系／幣別切換留在 client。
- 定價區塊向現有 API 取 `supported_currencies`，失敗時顯示區塊標題與 footnote，不顯示假價錢。
- Flow 與 `/api/revalidate` 接好。
- 完成定義：
  - 單元測試通過；`npm run typecheck` 通過（在 `web/`）。
  - 發布一頁後，不重啟 web，正式頁在數秒內變更新文案。
  - 只存草稿時，正式頁不變；開預覽看得到草稿。
  - 無預覽 Cookie 的請求抓包／看 log，沒有使用 preview token。
  - 某欄位只有英文時，繁中頁該欄顯示英文、同區塊其他已譯欄位仍是繁中。

### 階段 D — 切換與收斂

- `www` 行銷頁不再呼叫 `/api/v1/public/cms` 取文案。
- 公開 CMS 端點可留著給舊控制台「多語言與網頁 CMS」編輯，但文件標明官網已不讀它。不要在這次刪 SuperAdmin CMS 分頁（避免沒替代入口就拆後台）。
- middleware 讓新 slug 能進 marketing，且 `app` 主機仍不會露出官網。
- sitemap 含 Directus 已發布頁。
- 完成定義：五個舊路徑在 `www` 仍可開；任意新 published slug 可開；`app.sendemail.ai` 行為與現在相同；`/robots.txt` 仍不收錄 `/api/`。

### 階段 E — 文件

更新：

- `docs/ARCHITECTURE_CONTEXT.md`：服務表加 Directus、資料庫 `sendemail_cms`、重建清單、官網內容不變式（發布 webhook、欄位級 fallback、雙 token、定價金額不進 Directus）。
- `README.md`：管理介面只在本機埠、volume、禁止 `down -v`。
- `.env.example` 與本文件一致。

不要把本文件的過程細節抄進 Architecture。Architecture 只留執行時必須遵守的規則。

## 7. 明確不做

- 自動翻譯工作、GTM、Meta Pixel 腳本、同意橫幅。
- 路徑型語系（`/zh-Hant/...`）。第一期用 `?lang=`。
- 合併 Directus 使用者與 `global_auth`。
- 把控制台頁面放進 Directus。
- 讓 Editor 改 schema。
- `docker compose down -v`。
- 提交 `.env`、token、上傳檔、`node_modules`。

## 8. 下一輪對話第一句

讀 `docs/DIRECTUS_MARKETING_PLAN.md` 與 `docs/ARCHITECTURE_CONTEXT.md`。從階段 A 做到 E。每階段完成定義沒過就停。不要做第 7 節列出的項目。
