<div align="center">
  <!--suppress HtmlDeprecatedAttribute, CheckImageSize -->
  <img src="docs/hiyori-logo.png" alt="Hiyori Logo" width="180">

  <h1>Hiyori (日和)</h1>

  <p>
    <strong>完全本機運作的互動式敘事與角色扮演應用程式。</strong><br>
    以嚴謹的狀態追蹤、自訂提示詞，以及可分享的世界觀與劇情，體驗引導式或反應式的互動故事。<br>
    零伺服器儲存 — 只需接上你自己的 AI 提供者。
  </p>

  <p>
    <a href="https://github.com/kazenorin/hiyori-app/releases/latest"><img src="https://img.shields.io/github/v/release/kazenorin/hiyori-app?label=release" alt="最新版本"></a>
    <a href="https://kazenorin.github.io/hiyori-app/"><img src="https://img.shields.io/badge/web%20app-try%20online-2563eb" alt="線上試玩"></a>
    <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20Android%20%7C%20Web-4b5563" alt="支援平台">
    <a href="LICENSE"><img src="https://img.shields.io/github/license/kazenorin/hiyori-app" alt="授權條款"></a>
  </p>

  <p>
    <a href="https://kazenorin.github.io/hiyori-app/"><strong>線上遊玩 (免伺服器)</strong></a> ·
    <a href="https://github.com/kazenorin/hiyori-app/releases/latest"><strong>下載安裝 (Windows / Android)</strong></a> ·
    <a href="https://github.com/kazenorin/hiyori-app/wiki"><strong>Wiki 與截圖</strong></a>
  </p>

  <p>
    <a href="README.md">English</a> | <strong>繁體中文</strong>
  </p>
</div>

<div align="center">
  <img src="docs/main-chat-wide.png" alt="日和桌面版完整介面，顯示故事與章節分支側邊欄、階段列、附帶對話與角色標示的閱讀區、現有劇情線索與結構化回應選項">
  <br>
  <sub><em>桌面版完整介面 — 故事與章節分支、對話與角色標示閱讀區、現有劇情線索，以及結構化回應選項</em></sub>
</div>

---

## 目錄

1. [核心特色](#核心特色)
2. [為何選擇日和？](#為何選擇日和)
3. [快速開始](#快速開始)
4. [遊玩與世界觀建構功能](#遊玩與世界觀建構功能)
5. [取捨與限制](#取捨與限制)
6. [文件與指南](#文件與指南)
7. [開發者指南](#開發者指南)

---

## 核心特色

- **完全本機運作，無需伺服器：** 以靜態網頁應用程式 (瀏覽器 OPFS + SQLite WASM) 或獨立 Windows / Android 應用程式 (Tauri + SQLite) 運行。無需雲端後端，亦不必架設任何本機伺服器常駐程式 — 只需接上你自己的 AI 提供者 (OpenAI、OpenRouter、Ollama、OpenAI 相容端點，或內建的 `models.dev` 目錄)，已實測支援**雲端 Flash 模型**與 **30B 級別本機模型** (需 50k+ Context)。
- **嚴謹的長篇狀態追蹤：** 故事以**章節**推進 — 既是方便閱讀的書章分節，也是上下文邊界 — 配合自動摘要、壓縮角色檔案、可選啟用的物品欄追蹤，以及場景與狀態查詢工具，讓長篇敘事在不會塞爆 AI Context 視窗的前提下維持連貫。
- **引導式或反應式體驗：** 選擇**引導式**模式獲得逐場景的劇情方向、選擇**事件式**模式透過動態追蹤階段事件達致反應式推進，或直接停用「編劇」讓故事走向更自由。
- **可攜且易於分享的世界與劇情：** 世界觀、章節劇情與各類卡片均以純 Markdown 儲存，並打包為 `.zip` 故事封存檔 (支援選擇性載入故事線)，搭配 **S3 / WebDAV 雲端同步** (附帶自動分支防覆蓋機制)，輕鬆在 Windows、Android 與網頁版之間延續進度。
- **高度自訂的提示詞與角色分工：** 可在應用程式內直接編輯預設或個別故事的提示詞與閱讀範本，並透過可重複使用的**角色設定檔**為不同管線角色混搭最合適的模型。

---

## 為何選擇日和？

要遊玩 AI 互動小說，其實不一定需要專用應用程式 — 只要寫好系統提示詞，任何聊天介面都能角色扮演。日和專注於解決一般聊天介面與伺服器型前端力有未逮的地方：

| 相較於…                                    | 日和的不同之處                                                                                                                                                                                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **雲端聊天介面** (ChatGPT、Claude、Gemini) | **零雲端資料儲存**；具備**章節式狀態追蹤** (章節摘要、角色檔案、物品欄、跨章場景查閱)，長篇故事不易失憶走樣；提供**可選劇情規劃**避免故事漫無目的地發散；並設有專為閱讀、選項與分支而打造的介面。                                              |
| **本機架設前端** (SillyTavern、Open WebUI) | **無需架設或維護本機伺服器** — 開啟網頁版或安裝 Windows / Android 應用程式，填入 API 金鑰或 Ollama 端點即可遊玩。定位為具鮮明設計取向的 **AI 敘事框架 (AI Harness)**，內建劇情規劃、工具落地查詢與可選的審閱修訂循環，而非純粹的聊天包裝介面。 |

---

## 快速開始

只需三個步驟即可開始遊玩日和：

1. **啟動或安裝：**
   - **網頁版 (免安裝)：** 開啟 **[GitHub Pages](https://kazenorin.github.io/hiyori-app/)**。所有資料均保留在你的瀏覽器內，伺服器不會儲存任何內容。
   - **Windows：** 從 [Releases](https://github.com/kazenorin/hiyori-app/releases/latest) 頁面下載並執行 `Hiyori_<version>_x64-setup.exe` 安裝程式。
   - **Android：** 從 [Releases](https://github.com/kazenorin/hiyori-app/releases/latest) 頁面下載 `Hiyori_<version>_aarch64.apk` (或 `universal.apk`)。
2. **連接 AI 提供者：** 開啟 **設定 → AI 提供者**，從內建的 `models.dev` 目錄挑選提供者與模型 (OpenRouter、OpenAI、Google、Anthropic、DeepSeek 等)；或使用 **設定 → 自訂模型** 連接 Ollama、LM Studio 及其他 OpenAI 相容端點。
3. **開始創作與遊玩：** 點擊 **新故事 → 世界觀生成器** 透過引導式訪談建構世界觀，或匯入現有的世界觀檔案 / JSON 聊天記錄。

<div align="center">
  <img src="docs/world-builder.png" alt="世界觀與情節訪談畫面，透過互動對話塑造主角設定、場景氛圍與追蹤需求" width="720">
  <br>
  <sub><em>引導式世界觀與情節訪談 — 透過互動對話塑造主角設定、故事氛圍與追蹤需求</em></sub>
</div>

> **支援較小型模型：** 已實測可用於雲端 Flash 模型 (如 DeepSeek V4.1 Flash、GLM 5.3 Flash) 及本機模型 (如 Gemma 4 31B、Qwen4-35B-A3B、Muse Glimmer 1.5 30B)。_(註：至少需 50k Context，建議 100k)_
>
> **Windows 提示：** 建議使用 NSIS 安裝程式，而非直接執行本機編譯出來的可執行檔，以確保版本更新時本機快取能妥善清除。
>
> **網頁版提示：** `localhost` / `127.0.0.1` 可透過 HTTP 運行；其他主機 (包括區域網路內的其他裝置) 則必須使用 HTTPS，且只能呼叫 HTTPS 或 localhost 的提供者。若提供者封鎖了瀏覽器的 CORS 請求，請在提供者設定中啟用**透過 Wisp proxy 繞過 CORS** — 詳情請參閱 Wiki 的 [Getting Started](https://github.com/kazenorin/hiyori-app/wiki/Getting-Started)。請注意，桌面版與 Android 應用程式並無 CORS 限制，連接任何提供者皆無需使用 proxy。

---

## 遊玩與世界觀建構功能

- **一等公民級的分支與分岔：** 可在故事任意位置**建立分支**，化為清晰可見、獨立管理的故事線 (包括跨章節延續分支)。每條故事線都擁有獨立狀態，亦可發起分支訪談，將章節劇情帶往截然不同的方向。
- **重歷其境 (Scene Relive)：** 進入最新場景展開逐回合的 RPG 式互動重演。你可以點選選項或輸入自訂行動、偏離原本的劇情發展，最後將結果編譯並寫回正史。
- **問問這段 (Ask About This)：** 反白任意段落，即可開啟唯讀的側邊對話追問設定細節或連貫性，完全不會推進或改動故事進度。
- **導演備註與風險評估：** 透過可選啟用、具場景生效範圍的**導演備註**結構化地引導後續劇情；並讓寫手呼叫如同擲骰般的**風險評估**工具，使主角的高風險行動真正可能失敗，打破 AI 一味順從的傾向。
- **世界觀生成器、匯入與卡片管理：** 透過類型範本訪談建構世界觀、匯入 Open WebUI JSON 對話記錄並搭配 Markdown 格式的世界觀、章節卡或角色卡、生成章節卡與角色卡，以及將故事匯出為整潔的 Markdown 檔案。
- **尾聲生成：** 在章節結束時收束整部作品，根據該章的結局走向 (`好結局`、`壞結局`、`苦樂參半結局` 或 `另類結局`) 透過專屬流程撰寫尾聲。
- **角色名稱建議：** 內建涵蓋 13 種文化的精選分析式名稱資料庫 (亦支援可選 AI 模式)，減少 LLM 反覆產生千篇一律人名的問題。
- **閱讀體驗與語音朗讀 (TTS)：**
  - 本機 **Kokoro TTS** 語音朗讀，同時支援主線對話與「重歷其境」 (提供英語與國語／普通話語音；首次使用需下載約 300 MB 模型，之後於裝置上離線運作)。
  - **舒適閱讀設計：** 色彩主題 (`淺色 / 深色 / 系統預設`)、字體縮放、對話／角色名稱／重點詞彙標示，以及行動裝置滑動手勢。

<div align="center">
  <img src="docs/main-chat.png" alt="反白段落時顯示的選取選單，可直接開啟問問這段或重歷其境，並呈現重點標示與導演備註列" width="540">
  <br>
  <sub><em>反白任意段落即可開啟「問問這段」或「重歷其境」，同時支援重點標示與導演備註</em></sub>
</div>

<details>
<summary><strong>幕後運作：AI 敘事框架 (Harness) 架構一覽</strong></summary>

日和以 **AI 敘事框架 (AI Storytelling Harness)** 的形式運作，結合結構化工具落地、可選的自我審校回饋循環，以及對快取友善的 Context 排列：

- **多階段管線：** 每個回合依序執行 `寫手 → 審閱者 → 編輯 → [範本配適] → GM ‖ 編劇 → [範本配適]`，並搭配背景執行鏈 `摘要者 → 檔案壓縮` (可透過「並行執行」設定啟動時機)。審閱者／編輯、編劇、物品欄、導演備註與標示重點皆可獨立開關，且每個角色都能透過**角色設定檔**指派專屬模型與呼叫參數。
- **落地工具與 KV-Cache 共用前置：** 各管線階段共用位元組完全一致的 Context 前置 (世界觀、前情提要、章節劇情、章節摘要、近期原始場景、下一場景劇情、角色檔案)，並透過階段守衛統一暴露工具結構 (`read-scene`、`read-distant-scene`、`character-details`、`query-inventory` / `update-inventory`、`evaluate-risk`、`advance-phase`、`end-act`、`introduce-character`、`suggest-character-name`)，以維持提示快取的穩定性。
- **章節系統的雙重用意：** 章節既是玩家眼中如書本分章般的可見存檔點，也是上下文視窗的切分邊界，讓 LLM 能透過摘要與查閱工具掌握過往事件，而不必在每次請求塞入整部故事的完整歷程。
- **反應式與引導式節奏：** _引導式_模式會於每回合呼叫「編劇」提供明確場景方向；_事件式_模式則透過追蹤五個敘事階段 (`鋪陳 → 發展 → 高潮 → 收束 → 結局`) 中的階段事件與可設定推進門檻，達成反應式節奏控制。
- **輸出格式：** 主線敘事正文以 Markdown 區段串流輸出並即時解析，以兼顧對不同模型的相容性；而狀態查詢、資料異動與「重歷其境」回合則採用結構化工具呼叫。
- **網頁版 CORS 繞過：** 提供者設定中的_透過 Wisp proxy 繞過 CORS_ 選項會經由 `libcurl.js` WASM 透過使用者自設的 WISP proxy 轉發請求；原生 Tauri 版本則直接使用原生 HTTP 用戶端。
- **已棄用的向量記憶系統：** 僅限桌面版的 `sqlite-vec` 記憶系統仍保留為可選功能，但已標記為棄用，並由跨平台的「物品欄」系統取代 (無需額外設定嵌入模型)。

詳細說明請參閱 [Pipeline Roles](https://github.com/kazenorin/hiyori-app/wiki/Pipeline-Roles)、[Feature Internals](https://github.com/kazenorin/hiyori-app/wiki/Feature-Internals) 與 [`src/lib/ai/pipeline/README.md`](src/lib/ai/pipeline/README.md)。

</details>

---

## 取捨與限制

- **較高的 Token 消耗與回應等待時間：** 由於以多階段框架進行 Context 管理與頻繁工具呼叫，主線管線的消耗很容易達到一般聊天介面的 **4 至 5 倍 Token**，每回合亦需要較長思考與生成時間。你可以大幅調降開銷：關閉可選階段 (審閱者／編輯、編劇、物品欄、標示重點)、調整「並行執行」策略，或透過**角色設定檔**把次要角色交給較快、較便宜的模型處理。_(「重歷其境」同樣會傳送共用故事 Context，但每個互動節拍僅需單次工具呼叫回合而不必跑完整多階段管線，因此以每則玩家訊息而言更節省 Token。)_
- **刻意維持純文字設計：** 日和不包含圖像生成功能 — 就連視覺小說風格的 `CG` 欄位也是單行文字畫面描述。要生成連貫一致的角色與場景圖像往往需要額外的繪圖 API、繁複設定與更高使用成本。
- **產出品質仍取決於模型與玩家輸入：** 日和的架構與狀態落地能改善長篇連貫性，但文筆與 AI 生成劇情的上限仍受制於所選 LLM 的能力。「情節訪談」與「導演備註」有助於避開千篇一律的套路化敘事，但代價是玩家需要親自參與設計情節，也會因此提前知曉部分走向。
- **平台支援範圍：** 官方正式發佈版本涵蓋 **Windows**、**Android** 與 **網頁版**。目前暫無官方原生 **macOS**、**Linux** 或 **iOS** 安裝檔 (Linux 使用者可自行從原始碼建置；其他平台可透過現代瀏覽器使用網頁版，並以 S3 / WebDAV 雲端同步或 `.zip` 存檔匯出跨裝置延續進度)。另外，由於尚未達到 Google Play 的封閉測試人數門檻，Android 版暫未上架至 Google Play 商店。

---

## 文件與指南

詳細的使用教學與畫面截圖皆收錄於 **[專案 Wiki](https://github.com/kazenorin/hiyori-app/wiki)** (目前以英文撰寫)。Wiki 亦以 git submodule 形式收錄於本儲存庫的 [`wiki/`](wiki) 目錄 — 執行 `git submodule update --init wiki` 即可於本機瀏覽。

**入門指南**

- [Getting Started](https://github.com/kazenorin/hiyori-app/wiki/Getting-Started) — 透過目錄或自訂端點連接 AI 提供者、WISP proxy 與 CORS 解決方案
- [Pipeline Roles](https://github.com/kazenorin/hiyori-app/wiki/Pipeline-Roles) — 為各角色分配模型、角色設定檔、並行執行與 KV-cache 說明

**遊玩功能**

- [Playing the Story](https://github.com/kazenorin/hiyori-app/wiki/Playing-the-Story) — 核心遊玩循環、問問這段、重歷其境、章節與尾聲、建立分支、編劇
- [Prompt Customization](https://github.com/kazenorin/hiyori-app/wiki/Prompt-Customization) — 一般設定與故事設定的提示詞編輯器、預留位置警告、檔案管理員
- [Context & Export](https://github.com/kazenorin/hiyori-app/wiki/Context-and-Export) — 章節卡／角色卡、`.zip` 故事封存檔、Markdown 匯出、設定備份
- [Importing Content](https://github.com/kazenorin/hiyori-app/wiki/Importing-Content) — 從現有的 JSON 對話記錄或 Markdown 卡片開展故事
- [Cloud Sync](https://github.com/kazenorin/hiyori-app/wiki/Cloud-Sync) — 透過 S3 或 WebDAV 在桌面、網頁與 Android 之間同步故事
- [Memory System](https://github.com/kazenorin/hiyori-app/wiki/Memory-System) — 僅限桌面版的向量記憶系統 _(已棄用；由物品欄系統取代)_
- [UI & Accessibility](https://github.com/kazenorin/hiyori-app/wiki/UI-and-Accessibility) — 排版字體、色彩主題、多語言、角色名稱、語音朗讀、行動手勢

**開發文件**

- [Development Setup](https://github.com/kazenorin/hiyori-app/wiki/Development-Setup) — 環境需求、Linux 與 Windows 開發環境設定、建置與執行
- [Platform Builds](https://github.com/kazenorin/hiyori-app/wiki/Platform-Builds) — Android APK 與 Windows 跨平台編譯
- [Feature Internals](https://github.com/kazenorin/hiyori-app/wiki/Feature-Internals) — 對話前處理器、標示重點、`sqlite-vec` 限制說明

---

## 開發者指南

本專案使用 **Tauri v2**、**Svelte 5**、**SvelteKit 3**、**Tailwind CSS 4**、**Skeleton 5**、**TypeScript 6**、**Vite 8** 與 **AI SDK 7** 建置。

### 環境需求

- [Node.js](https://nodejs.org/) v24+
- [Rust](https://www.rust-lang.org/tools/install) 1.97.0+

各平台的詳細環境設定 — 包括 Linux 系統相依套件、Windows `winget` 安裝步驟與建置疑難排解 — 請參閱 [Development Setup](https://github.com/kazenorin/hiyori-app/wiki/Development-Setup)。

### 建置與執行

```bash
npm install

npm run dev          # 啟動網頁版 Vite 開發伺服器 (http://localhost:1420)
npm run tauri dev    # 啟動具備熱重載的桌面應用程式 (需要 Rust)
npm run build        # 建置靜態網頁應用程式 (SPA) 至 build/
npm run tauri build  # 建置各平台獨立執行檔與安裝包
```

`build/` 目錄可部署至任何靜態託管服務 (Netlify、Vercel、GitHub Pages) 或於本機提供服務。網頁版資料透過 OPFS (Origin Private File System) 儲存於瀏覽器中。PWA 支援會在根路徑靜態建置 (`BASE_PATH=""`) 時自動啟用，在子路徑部署 (如 GitHub Pages) 與 Tauri 建置中則會停用。

有關 Android APK 建置及在 Linux 上跨平台編譯 Windows 可執行檔，請參閱 [Platform Builds](https://github.com/kazenorin/hiyori-app/wiki/Platform-Builds)。

### 授權條款與支持

本專案採用 **AGPL-3.0-or-later** 授權 — 詳情請見 [LICENSE](LICENSE)。歡迎透過 [GitHub Issues](https://github.com/kazenorin/hiyori-app/issues) 回報錯誤或提出功能建議，如欲支持開發亦可點擊儲存庫上方的 **Sponsor** 按鈕。
