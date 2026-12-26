# 🎬 Nani Anime

[![Deploy to GitHub Pages](https://github.com/YuYeh/nani-anime-web/actions/workflows/deploy.yml/badge.svg)](https://github.com/YuYeh/nani-anime-web/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Site Views](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fnani-anime-web.goatcounter.com%2Fcounter%2FTOTAL.json&query=%24.count&label=Views&color=6366f1)](https://nani-anime-web.goatcounter.com)

純前端歷年新番與動畫瀏覽器，支援按年份與四季快速翻閱、題材找番探索、追番管理與自動台灣繁體化簡介對照。

🌐 **線上體驗**：[https://yuyeh.github.io/nani-anime-web/](https://yuyeh.github.io/nani-anime-web/)

## ✨ 主要功能

- **歷年季度與週曆瀏覽**：年代格狀年份選擇器、冬／春／夏／秋快速切換、Bangumi 完整片單合併，並支援每週放送時間表（今日高亮）。
- **多維度篩選與找番探索**：支援地區分類（預設日漫／國漫／歐美）、類型、串流平台與題材標籤篩選（可勾選複選），以及隨機抽番推薦卡。
- **全站搜尋與雙軌分頁**：串接 Bangumi OpenAPI v0 單次並行載入 `+60` 筆，提供「載入更多」與「頁碼跳轉」雙軌分頁、捲動防跳位與離線降級搜尋。
- **個人追番清單**：標記「⭐ 想看」與「✅ 已看過」，支援隱藏已看過與 JSON 匯出／匯入備份。
- **詳情彈窗與台灣繁體簡介**：多層簡介管線（選填 TMDB `zh-TW` → Bangumi OpenCC 繁體化 → 維基百科 `zh-tw` → 自動翻譯＋原文摺疊），並顯示製作陣容、可點標籤與同系列關聯動畫。
- **輕量高速與主題切換**：純原生 HTML / CSS / JavaScript（免建置、無相依），支援深淺色主題、IndexedDB 秒開快取、視窗懶載入與 URL Hash 狀態同步。

## ⌨️ 快捷鍵

- `/`：切換搜尋並聚焦輸入框
- `[` / `]`（或 `Alt + ←` / `Alt + →`）：季度模式切換上一季／下一季
- `←` / `→`：開啟詳情彈窗時切換上一部／下一部
- `Esc`：關閉彈窗

## ⚙️ 選填設定（TMDB 官方簡介）

預設免金鑰即可使用；如需優先顯示台灣官方分季簡介，可點擊右上角 **⚙️** 貼上免費的 [TMDB API](https://www.themoviedb.org/settings/api) Read Access Token（或 v3 API Key），僅儲存在本機瀏覽器 `localStorage`。

## 🚀 本地使用

下載或 clone 專案後，直接雙擊開啟 `index.html` 即可使用，無須安裝任何套件或啟動本機伺服器。

## 📁 專案結構

```text
nani-anime/
├── index.html          # 主頁面結構與彈窗模板
├── css/style.css       # 主題變數、RWD 網格、週曆與彈窗樣式
└── js/
    ├── utils.js        # OpenCC 繁體化、快取與多層簡介管線
    ├── store.js        # 季度／ID 索引、篩選與追番清單儲存
    ├── api.js          # bangumi-data 載入、Bangumi API 批次查詢與懶佇列
    ├── modal.js        # 詳情彈窗、連續翻閱與同系列關聯動畫
    ├── spotlight.js    # 頁內精選推薦卡
    ├── ui.js           # 四大模式控制、年份選擇器、週曆與雙軌分頁
    └── app.js          # 啟動流程、URL Hash 同步、主題設定與快捷鍵
```

## 📄 資料來源與授權

- 動畫資料來自 [Bangumi](https://bgm.tv/) 與 [bangumi-data](https://github.com/bangumi-data/bangumi-data)，繁體化使用 [OpenCC-js](https://github.com/nk2028/opencc-js)，選填／備援簡介支援 [中文維基百科](https://zh.wikipedia.org/) 與 [TMDB](https://www.themoviedb.org/)。
- 本專案採用 [MIT License](LICENSE) 授權。
