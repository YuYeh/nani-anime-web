(() => {
  'use strict';

  // ============================================================================
  // Constants
  // ============================================================================

  const PLACEHOLDER_IMAGE = `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 350">
    <rect width="250" height="350" fill="#161720"/>
    <text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle"
      fill="#6b7280" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
      font-size="18">暫無圖片</text>
  </svg>`
)}`;

  const SEASON_LIST = [
  { month: 1, label: '1 月 (冬)' },
  { month: 4, label: '4 月 (春)' },
  { month: 7, label: '7 月 (夏)' },
  { month: 10, label: '10 月 (秋)' },
];

  const SEASON_NAMES = {
  1: '冬',
  4: '春',
  7: '夏',
  10: '秋',
};

const CACHE_PREFIX = 'bgm_v7_subject_';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 天
const OPENCC_FALLBACK_URL = 'https://unpkg.com/opencc-js@1.4.1/dist/umd/full.js';
const JP_HEADER_REGEX = /(\n|\r|\s)*(\[日文原文\]|【日文原文】|\[日文\]|【日文】|\[原文\]|【原文】|\[简介原文\])/i;
const CN_HEADER_REGEX = /(\n|\r|\s)*(【簡體原文】|\[簡體原文\]|【繁體原文】|\[繁體原文\]|【簡介】|\[简介\])/gi;

// ============================================================================
// OpenCC Initialization & Traditional Chinese Conversion
// ============================================================================

let converterCN = null;
let converterJP = null;
let openCCInitPromise = null;

const createConverters = () => {
  if (typeof window.OpenCC === 'undefined') return false;
  try {
    converterCN = window.OpenCC.Converter({ from: 'cn', to: 'tw' });
    try {
      converterJP = window.OpenCC.Converter({ from: 'jp', to: 'tw' });
    } catch (e) {
      console.warn('OpenCC JP 轉換器跳過:', e);
    }
    return true;
  } catch (e) {
    console.warn('OpenCC 初始化失敗:', e);
    return false;
  }
};

const loadExternalScript = (src) => new Promise((resolve, reject) => {
  const script = document.createElement('script');
  script.src = src;
  script.async = true;
  script.onload = () => resolve();
  script.onerror = () => reject(new Error(`無法載入腳本: ${src}`));
  document.head.appendChild(script);
});

/**
 * 初始化 OpenCC（若主 CDN 未載入則自動切換 unpkg 備援，不拋出錯誤）
 */
const initOpenCC = () => {
  if (openCCInitPromise) return openCCInitPromise;

  openCCInitPromise = (async () => {
    if (createConverters()) return true;

    console.warn('jsDelivr 載入 OpenCC 失敗，嘗試 unpkg 備用...');
    try {
      await loadExternalScript(OPENCC_FALLBACK_URL);
      return createConverters();
    } catch (err) {
      console.warn('OpenCC 備援 CDN 亦載入失敗，將略過自動繁簡轉換:', err);
      return false;
    }
  })();

  return openCCInitPromise;
};

/**
 * 將簡體中文與日文漢字轉為臺灣繁體中文
 */
const toTraditional = (text) => {
  if (!text) return '';
  let result = text;
  if (converterCN) {
    try {
      result = converterCN(result);
    } catch {
      // ignore conversion failure
    }
  }
  if (converterJP) {
    try {
      result = converterJP(result);
    } catch {
      // ignore conversion failure
    }
  }
  return result;
};

// ============================================================================
// Language Detection & Translation
// ============================================================================

/**
 * 判斷字串是否包含日文假名 (平假名 \u3040-\u309F 或 片假名 \u30A0-\u30FF)
 */
const hasJapaneseKana = (text) => {
  if (!text || typeof text !== 'string') return false;
  return /[\u3040-\u309F\u30A0-\u30FF]/.test(text);
};

/**
 * 判斷字串是否為「非中文」（包含日文假名、韓文或英文外語內容）
 */
const isNonChineseText = (text) => {
  if (!text || typeof text !== 'string') return false;
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(text)) return true;
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(text)) return true;

  const hasChineseHan = /[\u4E00-\u9FFF]/.test(text);
  const hasEnglishWords = /[a-zA-Z]{4,}/.test(text);
  return !hasChineseHan && hasEnglishWords;
};

/**
 * 判斷原始簡介是否需要呼叫外部翻譯 API
 */
const needsSummaryTranslation = (rawSummaryText) => {
  if (!rawSummaryText || typeof rawSummaryText !== 'string') return false;
  const text = rawSummaryText.trim();
  if (!text) return false;

  const match = text.match(JP_HEADER_REGEX);
  let chinesePart = '';
  let foreignPart = '';

  if (match && match.index !== undefined) {
    chinesePart = text.slice(0, match.index).trim();
    foreignPart = text.slice(match.index + match[0].length).trim();
  } else if (hasJapaneseKana(text)) {
    foreignPart = text;
  } else {
    chinesePart = text;
  }

  chinesePart = chinesePart.replace(CN_HEADER_REGEX, '').trim();

  if (!chinesePart && foreignPart) {
    return isNonChineseText(foreignPart);
  }
  if (hasJapaneseKana(chinesePart)) {
    return true;
  }
  return false;
};

/**
 * 帶超時與外部 AbortSignal 支援的 fetch
 */
const fetchWithTimeout = async (url, options = {}, timeoutMs = 8000) => {
  const { signal: externalSignal, ...fetchOptions } = options;
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort(externalSignal?.reason);

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException(`Request timed out after ${timeoutMs}ms`, 'TimeoutError'));
  }, timeoutMs);

  try {
    return await fetch(url, { ...fetchOptions, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      const timeoutErr = new Error(`請求逾時（${Math.round(timeoutMs / 1000)} 秒）`);
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
};

/**
 * 自動將日文/外語內文翻譯為繁體中文 (免費 Google Translate API)
 */
const translateJapaneseToChinese = async (text, { signal } = {}) => {
  if (!text || !isNonChineseText(text)) return toTraditional(text);
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-TW&dt=t&q=${encodeURIComponent(text)}`;
    const res = await fetchWithTimeout(url, { signal }, 5000);
    if (!res.ok) return toTraditional(text);
    const result = await res.json();
    if (result && result[0]) {
      const translatedStr = result[0].map((part) => part[0]).filter(Boolean).join('');
      return translatedStr ? toTraditional(translatedStr) : toTraditional(text);
    }
  } catch (err) {
    if (err?.name === 'AbortError' && signal?.aborted) {
      throw err;
    }
    console.warn('自動翻譯跳過:', err);
  }
  return toTraditional(text);
};

/**
 * 解析 Bangumi 簡介文本：
 * 1. 簡體中文：直接轉繁體中文（不列原文）。
 * 2. 外語(日文/英文等)：翻譯為繁體中文，並在內文下方直接附上 [原文] 段落。
 */
const parseSummaryAndOriginal = async (rawSummaryText, { signal } = {}) => {
  if (!rawSummaryText || typeof rawSummaryText !== 'string') {
    return '目前暫無簡介資訊。';
  }

  const text = rawSummaryText.trim();
  if (!text) return '目前暫無簡介資訊。';

  let chinesePart = '';
  let foreignPart = '';

  const match = text.match(JP_HEADER_REGEX);
  if (match && match.index !== undefined) {
    chinesePart = text.slice(0, match.index).trim();
    foreignPart = text.slice(match.index + match[0].length).trim();
  } else if (hasJapaneseKana(text)) {
    foreignPart = text;
  } else {
    chinesePart = text;
  }

  chinesePart = chinesePart.replace(CN_HEADER_REGEX, '').trim();

  if (!chinesePart && foreignPart) {
    chinesePart = await translateJapaneseToChinese(foreignPart, { signal });
  } else if (hasJapaneseKana(chinesePart)) {
    foreignPart = foreignPart || chinesePart;
    chinesePart = await translateJapaneseToChinese(chinesePart, { signal });
  }

  const finalSummary = toTraditional(chinesePart || text);

  if (foreignPart && isNonChineseText(foreignPart) && foreignPart.trim() !== finalSummary) {
    return `${finalSummary}\n\n[原文]\n${foreignPart.trim()}`;
  }

  return finalSummary;
};

// ============================================================================
// Safe localStorage Cache (7-day TTL & Quota Eviction)
// ============================================================================

const isValidCacheId = (id) => id !== null && id !== undefined && id !== '' && String(id) !== 'null';

const cleanupCorruptCache = () => {
  try {
    localStorage.removeItem(`${CACHE_PREFIX}null`);
    localStorage.removeItem(`${CACHE_PREFIX}undefined`);
  } catch {
    // ignore storage access issues
  }
};

const getCachedSubject = (id) => {
  if (!isValidCacheId(id)) return null;
  try {
    const key = `${CACHE_PREFIX}${id}`;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      localStorage.removeItem(key);
      return null;
    }
    if (parsed._cachedAt && Date.now() - parsed._cachedAt > CACHE_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

const evictOldestCacheEntries = () => {
  const entries = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith(CACHE_PREFIX)) continue;
    let cachedAt = 0;
    try {
      const parsed = JSON.parse(localStorage.getItem(key));
      cachedAt = Number(parsed?._cachedAt) || 0;
    } catch {
      cachedAt = 0;
    }
    entries.push({ key, cachedAt });
  }

  entries.sort((a, b) => a.cachedAt - b.cachedAt);
  const removeCount = Math.min(entries.length, Math.max(10, Math.ceil(entries.length * 0.3)));
  for (let i = 0; i < removeCount; i++) {
    localStorage.removeItem(entries[i].key);
  }
  return removeCount;
};

const setCachedSubject = (id, data) => {
  if (!isValidCacheId(id) || !data) return false;
  const key = `${CACHE_PREFIX}${id}`;
  const payload = JSON.stringify({ ...data, _cachedAt: Date.now() });

  try {
    localStorage.setItem(key, payload);
    return true;
  } catch {
    // 超過配額時自動淘汰最舊的 30% 快取後重試一次
    try {
      const removed = evictOldestCacheEntries();
      if (removed > 0) {
        localStorage.setItem(key, payload);
        return true;
      }
    } catch {
      // ignore if still failing (e.g., private browsing quota)
    }
    return false;
  }
};

// ============================================================================
// URL, Date & Data Normalization Helpers
// ============================================================================

/**
 * 僅允許 http / https 外部網址，防止 javascript: 等 XSS 注入
 */
const sanitizeExternalUrl = (url) => {
  if (!url || typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
};

/**
 * 依系統當前日期計算對應季度 ({ year, month }，month 為 1/4/7/10)
 */
const getCurrentYearAndQuarter = () => {
  const now = new Date();
  return {
    year: now.getFullYear(),
    month: Math.floor(now.getMonth() / 3) * 3 + 1,
  };
};

/**
 * 解析開播日期字串，回傳 { year, month }
 * 純日期格式 (YYYY-MM 或 YYYY-MM-DD) 直接擷取以避免負時區跨日偏移
 */
const parseBeginDate = (beginStr) => {
  if (!beginStr || typeof beginStr !== 'string') return null;

  const dateOnlyMatch = beginStr.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (dateOnlyMatch) {
    return {
      year: Number(dateOnlyMatch[1]),
      month: Number(dateOnlyMatch[2]),
    };
  }

  const date = new Date(beginStr);
  if (Number.isNaN(date.getTime())) {
    const fallbackMatch = beginStr.match(/^(\d{4})-(\d{2})/);
    return fallbackMatch
      ? { year: Number(fallbackMatch[1]), month: Number(fallbackMatch[2]) }
      : null;
  }

  return { year: date.getFullYear(), month: date.getMonth() + 1 };
};

/**
 * 於資料庫載入時一次性預解析年份、月份與時間戳，加速篩選與排序
 */
const enrichAnimeItem = (item) => {
  const dateInfo = parseBeginDate(item.begin);
  const ts = item.begin ? Date.parse(item.begin) : Number.NaN;
  return {
    ...item,
    _year: dateInfo?.year ?? null,
    _month: dateInfo?.month ?? null,
    _ts: Number.isNaN(ts) ? Number.MAX_SAFE_INTEGER : ts,
    _dateStr: item.begin ? item.begin.slice(0, 10) : '不詳',
  };
};

/**
 * 取得動畫項目的繁體中文標題
 */
const getChineseTitle = (item) => {
  const hantTitle = item.titleTranslate?.['zh-Hant']?.[0];
  const hansTitle = item.titleTranslate?.['zh-Hans']?.[0];
  const title = hantTitle ?? hansTitle ?? item.title ?? '未命名動畫';
  return toTraditional(title);
};

/**
 * 統一格式化 Bangumi API 回傳的條目資料
 */
const normalizeSubjectData = (details, fallbackDate = '') => {
  const rawSummary = typeof details.summary === 'string' ? details.summary.trim() : '';

  return {
    title: toTraditional(details.name_cn || details.name || ''),
    summary: toTraditional(rawSummary) || '目前暫無簡介資訊。',
    rawSummary,
    needsTranslation: needsSummaryTranslation(rawSummary),
    image:
      details.images?.medium ??
      details.images?.large ??
      details.images?.common ??
      PLACEHOLDER_IMAGE,
    rating: details.rating?.score ?? '無',
    eps: details.total_episodes ?? details.eps ?? '不詳',
    date: details.date ?? fallbackDate,
    platform: details.platform ? toTraditional(details.platform) : 'TV 動畫',
  };
};

  window.NaniAnime = window.NaniAnime || {};
  window.NaniAnime.utils = {
    PLACEHOLDER_IMAGE,
    SEASON_LIST,
    SEASON_NAMES,
    initOpenCC,
    toTraditional,
    hasJapaneseKana,
    isNonChineseText,
    needsSummaryTranslation,
    fetchWithTimeout,
    translateJapaneseToChinese,
    parseSummaryAndOriginal,
    cleanupCorruptCache,
    getCachedSubject,
    setCachedSubject,
    sanitizeExternalUrl,
    getCurrentYearAndQuarter,
    parseBeginDate,
    enrichAnimeItem,
    getChineseTitle,
    normalizeSubjectData,
  };
})();
