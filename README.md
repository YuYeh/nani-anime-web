# 🎬 Nani Anime

[![Deploy to GitHub Pages](https://github.com/YuYeh/nani-anime-web/actions/workflows/deploy.yml/badge.svg)](https://github.com/YuYeh/nani-anime-web/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

純前端歷年新番與動畫瀏覽器，支援按年份與季度快速翻閱、關鍵字搜尋，並自動將簡介繁體化與提供原文對照。

🌐 **線上體驗**：[https://yuyeh.github.io/nani-anime-web/](https://yuyeh.github.io/nani-anime-web/)

## ✨ 主要功能

- **歷年季度瀏覽**：依年份與四季（冬／春／夏／秋）篩選新番，支援跨年份「上一季／下一季／本季」快速切換。
- **關鍵字搜尋**：串接 Bangumi OpenAPI v0 搜尋動畫，並保留搜尋狀態。
- **自動繁體化與翻譯對照**：透過 OpenCC 轉為台灣繁體，外語簡介自動翻譯並附上 `[原文]`。
- **輕量高速載入**：純原生 HTML / CSS / JavaScript（免建置、無相依），搭配視窗懶載入與本地快取。

## 🚀 本地使用

下載或 clone 專案後，直接雙擊開啟 `index.html` 即可使用，無須安裝任何套件或啟動本機伺服器。

## 📄 資料來源與授權

- 動畫資料來自 [Bangumi](https://bgm.tv/) 與 [bangumi-data](https://github.com/bangumi-data/bangumi-data)。
- 本專案採用 [MIT License](LICENSE) 授權。
