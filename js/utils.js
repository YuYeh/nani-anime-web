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

  const ALLOWED_SITES = {
    bahamut: '動畫瘋',
    bilibili: 'B站',
    netflix: 'Netflix',
    iqiyi: '愛奇藝',
    muse: '木棉花',
    ani_one: 'Ani-One',
  };

  const CACHE_PREFIX = 'bgm_v8_subject_';
  const LEGACY_CACHE_PREFIXES = ['bgm_v7_subject_'];
  const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 天
  const SETTINGS_KEY = 'nani_settings_v1';

  const DB_NAME = 'nani_anime_db';
  const DB_VERSION = 1;
  const DB_STORE = 'meta';
  const DB_KEY = 'bangumi_data_v1';

  const OPENCC_FALLBACK_URL = 'https://unpkg.com/opencc-js@1.4.1/dist/umd/full.js';
  const JP_HEADER_REGEX = /(\n|\r|\s)*(\[日文原文\]|【日文原文】|\[日文\]|【日文】|\[原文\]|【原文】|\[简介原文\]|【简介原文】|\[簡介原文\]|【簡介原文】)/i;
  const CN_HEADER_REGEX = /(\n|\r|\s)*(【簡體原文】|\[簡體原文\]|【繁體原文】|\[繁體原文\]|【簡介】|\[简介\])/gi;

  // 嚴格日文假名區段：明確排除全形間隔號 ・ (\u30FB) 與長音符 ー (\u30FC)
  const STRICT_JP_KANA_REGEX = /[\u3041-\u3096\u30A1-\u30FA]/g;
  const HAN_REGEX = /[\u4E00-\u9FFF]/g;
  const HANGUL_REGEX = /[\uAC00-\uD7AF\u1100-\u11FF]/g;
  const SEQUEL_TITLE_REGEX = /(第[2-9二三四五六七八九十\d]+[季期部]|Season\s*[2-9]|Part\s*[2-9]|\bII\b|\bIII\b|\bIV\b|2nd|3rd|續篇|続編|VS\.)/i;
  const NORMALIZE_MATCH_REGEX = /[\s\p{P}\p{S}]+/gu;
  const WIKI_STORY_SECTION_REGEX = /(?:^|\n)==+\s*(?:故事|劇情|情節|概要|簡介)[^=\r\n]*==+\s*\n+([\s\S]+?)(?=\n==|$)/;
  const SEASON_NUM_REGEX = /(?:第\s*(\d+)\s*[季期部]|Season\s*(\d+)|(\d+)(?:nd|rd|th)\s*Season)/i;
  const SEASON_CN_REGEX = /第([二三四五六七八九])[季期部]/;
  const SEASON_SUFFIX_REGEX = /(?:第[\d二三四五六七八九十]+[季期部]|Season\s*\d+|Part\s*\d+|\b(?:II|III|IV)\b|\d+(?:nd|rd|th)\s*Season).*/gi;
  const TMDB_V3_KEY_REGEX = /^[a-f0-9]{32}$/i;
  const CN_SEASON_MAP = { 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

  const STAFF_KEY_MAP = {
    原作: '原作',
    导演: '導演',
    監督: '導演',
    动画制作: '動畫製作',
    アニメーション制作: '動畫製作',
  };

  // ============================================================================
  // OpenCC Initialization & Traditional Chinese Conversion (cn -> twp)
  // ============================================================================

  let converterCN = null;
  let openCCInitPromise = null;

  const createConverters = () => {
    if (typeof window.OpenCC === 'undefined') return false;
    try {
      try {
        converterCN = window.OpenCC.Converter({ from: 'cn', to: 'twp' });
      } catch (twpErr) {
        console.warn('OpenCC twp 詞彙轉換不可用，改用 tw:', twpErr);
        converterCN = window.OpenCC.Converter({ from: 'cn', to: 'tw' });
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
   * 將簡體中文轉為臺灣繁體中文（僅套用 cn -> twp，不套用 jp -> tw 避免誤改中文與混雜日文）
   */
  const toTraditional = (text) => {
    if (!text) return '';
    if (!converterCN) return text;
    try {
      return converterCN(text);
    } catch {
      return text;
    }
  };

  // ============================================================================
  // Paragraph Language Classifier & Bilingual Summary Splitter
  // ============================================================================

  /**
   * 判定單一段落的語系：'zh' | 'ja' | 'ko' | 'en'
   * 排除 ・ / ー 並容許中文簡介內少量人名讀音或角色名假名
   */
  const classifyParagraph = (para) => {
    if (!para || typeof para !== 'string') return 'zh';
    const text = para.trim();
    if (!text) return 'zh';

    const kanaMatches = text.match(STRICT_JP_KANA_REGEX);
    const kanaCount = kanaMatches ? kanaMatches.length : 0;
    const hanMatches = text.match(HAN_REGEX);
    const hanCount = hanMatches ? hanMatches.length : 0;
    const hangulMatches = text.match(HANGUL_REGEX);
    const hangulCount = hangulMatches ? hangulMatches.length : 0;

    if (kanaCount > 0) {
      const kanaRatio = kanaCount / Math.max(1, kanaCount + hanCount);
      if (hanCount > 0 && kanaRatio < 0.12 && kanaCount <= 12) {
        return 'zh';
      }
      return 'ja';
    }
    if (hangulCount > 0) return 'ko';
    if (hanCount === 0 && /[a-zA-Z]{4,}/.test(text)) return 'en';
    return 'zh';
  };

  const classifyBlocks = (blocks) => {
    const zhBlocks = [];
    const foreignBlocks = [];
    let foreignLang = null;

    for (const block of blocks) {
      const trimmed = block.trim();
      if (!trimmed) continue;
      const lang = classifyParagraph(trimmed);
      if (lang === 'zh') {
        zhBlocks.push(trimmed);
      } else {
        foreignBlocks.push(trimmed);
        if (!foreignLang || (foreignLang === 'en' && lang === 'ja')) {
          foreignLang = lang;
        }
      }
    }

    return {
      chinesePart: zhBlocks.join('\n\n').trim(),
      foreignPart: foreignBlocks.join('\n\n').trim(),
      foreignLang: foreignLang || 'auto',
    };
  };

  /**
   * 拆分 Bangumi 原始簡介為中文段落與外語原文段落
   */
  const splitSummarySegments = (rawSummaryText) => {
    if (!rawSummaryText || typeof rawSummaryText !== 'string') {
      return { chinesePart: '', foreignPart: '', foreignLang: 'auto' };
    }

    const text = rawSummaryText.trim();
    if (!text) {
      return { chinesePart: '', foreignPart: '', foreignLang: 'auto' };
    }

    const headerMatch = text.match(JP_HEADER_REGEX);
    if (headerMatch && headerMatch.index !== undefined) {
      const beforeRaw = text.slice(0, headerMatch.index).replace(CN_HEADER_REGEX, '').trim();
      const afterRaw = text.slice(headerMatch.index + headerMatch[0].length).trim();

      const beforeParas = beforeRaw ? beforeRaw.split(/\r?\n\s*\r?\n/) : [];
      const classifiedBefore = classifyBlocks(beforeParas);
      const afterLang = afterRaw ? classifyParagraph(afterRaw) : 'auto';

      const chinesePart = classifiedBefore.chinesePart;
      const foreignParts = [];
      if (classifiedBefore.foreignPart) foreignParts.push(classifiedBefore.foreignPart);
      if (afterRaw) foreignParts.push(afterRaw);

      return {
        chinesePart,
        foreignPart: foreignParts.join('\n\n').trim(),
        foreignLang:
          classifiedBefore.foreignLang !== 'auto'
            ? classifiedBefore.foreignLang
            : afterLang !== 'zh'
              ? afterLang
              : 'auto',
      };
    }

    const cleaned = text.replace(CN_HEADER_REGEX, '').trim();
    const paragraphs = cleaned.split(/\r?\n\s*\r?\n/).filter((p) => p.trim());

    if (paragraphs.length > 1) {
      const result = classifyBlocks(paragraphs);
      if (result.chinesePart || result.foreignPart) {
        return result;
      }
    }

    // 若無空行分隔（如單一區塊多行中日並排），改以逐行分組判斷
    const lines = cleaned.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length > 1) {
      const lineResult = classifyBlocks(lines);
      if (lineResult.chinesePart && lineResult.foreignPart) {
        return {
          chinesePart: lineResult.chinesePart.replace(/\n\n/g, '\n'),
          foreignPart: lineResult.foreignPart.replace(/\n\n/g, '\n'),
          foreignLang: lineResult.foreignLang,
        };
      }
    }

    const singleLang = classifyParagraph(cleaned);
    if (singleLang === 'zh') {
      return { chinesePart: cleaned, foreignPart: '', foreignLang: 'auto' };
    }
    return { chinesePart: '', foreignPart: cleaned, foreignLang: singleLang };
  };

  // ============================================================================
  // Network Helper (Timeout + External AbortSignal)
  // ============================================================================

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

  // ============================================================================
  // Chinese Wikipedia zh-tw Fallback (Strict Verification)
  // ============================================================================

  const isLikelySequelTitle = (title = '', originalTitle = '') =>
    SEQUEL_TITLE_REGEX.test(String(title)) || SEQUEL_TITLE_REGEX.test(String(originalTitle));

  const normalizeMatchStr = (str) =>
    String(str || '')
      .toLowerCase()
      .replace(NORMALIZE_MATCH_REGEX, '');

  const truncateCleanly = (text, maxLen = 380) => {
    const trimmed = text.trim();
    if (trimmed.length <= maxLen) return trimmed;
    const slice = trimmed.slice(0, maxLen);
    const lastStop = Math.max(slice.lastIndexOf('。'), slice.lastIndexOf('！'), slice.lastIndexOf('？'));
    if (lastStop >= Math.floor(maxLen * 0.5)) {
      return slice.slice(0, lastStop + 1);
    }
    return `${slice.trim()}…`;
  };

  const fetchWikipediaZhTwSummary = async ({ zhTitle = '', originalTitle = '', signal } = {}) => {
    if (isLikelySequelTitle(zhTitle, originalTitle)) return null;

    const queryTitle = (zhTitle || originalTitle || '').trim();
    if (!queryTitle) return null;

    const url =
      'https://zh.wikipedia.org/w/api.php?action=query&generator=search' +
      `&gsrsearch=${encodeURIComponent(queryTitle)}` +
      '&gsrlimit=2&prop=extracts&explaintext=1&exsectionformat=wiki' +
      '&redirects=1&variant=zh-tw&format=json&origin=*';

    try {
      const res = await fetchWithTimeout(url, { signal }, 5000);
      if (!res.ok) return null;
      const json = await res.json();
      const pagesObj = json?.query?.pages;
      if (!pagesObj) return null;

      const pages = Object.values(pagesObj).sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
      const normOrig = normalizeMatchStr(originalTitle);
      const normZh = normalizeMatchStr(zhTitle);

      for (const page of pages) {
        const extract = typeof page?.extract === 'string' ? page.extract : '';
        if (!extract) continue;

        const normPageTitle = normalizeMatchStr(page.title);
        const normLead = normalizeMatchStr(extract.slice(0, 400));

        const matchedOrig =
          normOrig.length >= 3 && (normLead.includes(normOrig) || normPageTitle.includes(normOrig));
        const matchedZh =
          normZh.length >= 2 && (normLead.includes(normZh) || normPageTitle.includes(normZh));

        if (!matchedOrig && !matchedZh) continue;

        const sectionMatch = extract.match(WIKI_STORY_SECTION_REGEX);
        if (!sectionMatch || !sectionMatch[1]) continue;

        const paras = sectionMatch[1]
          .split(/\r?\n+/)
          .map((p) => p.trim())
          .filter((p) => p && !p.startsWith('==='));
        if (paras.length === 0) continue;

        const picked = paras.slice(0, 2).join('\n\n');
        if (picked.length < 20) continue;

        return {
          summary: truncateCleanly(picked, 380),
          wikiTitle: page.title,
        };
      }
      return null;
    } catch (err) {
      if (err?.name === 'AbortError' && signal?.aborted) {
        throw err;
      }
      console.warn('維基百科備援查詢略過:', err);
      return null;
    }
  };

  // ============================================================================
  // Chunked Foreign Translation (Explicit sl & Failure Signal)
  // ============================================================================

  const splitIntoTranslationChunks = (text, maxChunkLen = 500) => {
    const trimmed = text.trim();
    if (!trimmed) return [];
    if (trimmed.length <= maxChunkLen) return [trimmed];

    const chunks = [];
    const lines = trimmed.split(/\r?\n/);
    let current = '';

    const pushLine = (line) => {
      if (!current) {
        current = line;
      } else if (current.length + 1 + line.length <= maxChunkLen) {
        current += `\n${line}`;
      } else {
        chunks.push(current);
        current = line;
      }
    };

    for (const line of lines) {
      if (line.length <= maxChunkLen) {
        pushLine(line);
        continue;
      }
      // 超長單行依句號切分
      const sentences = line.match(/[^。！？.!?]+[。！？.!?]*\s*/g) || [line];
      for (const sentence of sentences) {
        if (sentence.length <= maxChunkLen) {
          pushLine(sentence.trimEnd());
        } else {
          if (current) {
            chunks.push(current);
            current = '';
          }
          for (let i = 0; i < sentence.length; i += maxChunkLen) {
            chunks.push(sentence.slice(i, i + maxChunkLen));
          }
        }
      }
    }

    if (current) chunks.push(current);
    return chunks;
  };

  const translateForeignText = async (text, foreignLang = 'auto', { signal } = {}) => {
    const chunks = splitIntoTranslationChunks(text, 500);
    if (chunks.length === 0) return { text: null, ok: false };

    const sl =
      foreignLang === 'ja'
        ? 'ja'
        : foreignLang === 'en'
          ? 'en'
          : foreignLang === 'ko'
            ? 'ko'
            : 'auto';

    const translatedParts = [];

    try {
      for (const chunk of chunks) {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=zh-TW&dt=t&q=${encodeURIComponent(chunk)}`;
        const res = await fetchWithTimeout(url, { signal }, 5000);
        if (!res.ok) {
          return { text: null, ok: false };
        }
        const result = await res.json();
        const translatedChunk = Array.isArray(result?.[0])
          ? result[0].map((part) => part?.[0]).filter(Boolean).join('')
          : '';
        if (!translatedChunk) {
          return { text: null, ok: false };
        }
        translatedParts.push(translatedChunk);
      }

      return { text: translatedParts.join('\n').trim(), ok: true };
    } catch (err) {
      if (err?.name === 'AbortError' && signal?.aborted) {
        throw err;
      }
      console.warn('自動翻譯失敗:', err);
      return { text: null, ok: false };
    }
  };

  // ============================================================================
  // User Settings & TMDB zh-TW Official Overview Fallback
  // ============================================================================

  const getAppSettings = () => {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return { tmdbToken: '', preferTmdbSummary: false };
      const parsed = JSON.parse(raw);
      return {
        tmdbToken: typeof parsed?.tmdbToken === 'string' ? parsed.tmdbToken.trim() : '',
        preferTmdbSummary: Boolean(parsed?.preferTmdbSummary),
      };
    } catch {
      return { tmdbToken: '', preferTmdbSummary: false };
    }
  };

  const saveAppSettings = ({ tmdbToken = '', preferTmdbSummary = false } = {}) => {
    try {
      localStorage.setItem(
        SETTINGS_KEY,
        JSON.stringify({
          tmdbToken: String(tmdbToken || '').trim(),
          preferTmdbSummary: Boolean(preferTmdbSummary),
        })
      );
      return true;
    } catch {
      return false;
    }
  };

  const clearAllSubjectCache = () => {
    memorySubjectCache.clear();
    try {
      const toRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(CACHE_PREFIX)) toRemove.push(key);
      }
      toRemove.forEach((k) => localStorage.removeItem(k));
      return toRemove.length;
    } catch {
      return 0;
    }
  };

  const extractSeasonNumber = (title = '', originalTitle = '') => {
    const combined = `${title} ${originalTitle}`;
    const numMatch = combined.match(SEASON_NUM_REGEX);
    if (numMatch) {
      const n = Number(numMatch[1] || numMatch[2] || numMatch[3]);
      if (n >= 2 && n <= 20) return n;
    }
    const cnMatch = combined.match(SEASON_CN_REGEX);
    if (cnMatch && CN_SEASON_MAP[cnMatch[1]]) return CN_SEASON_MAP[cnMatch[1]];
    if (/\bIII\b/.test(combined)) return 3;
    if (/\bII\b/.test(combined)) return 2;
    return 1;
  };

  const stripSeasonSuffix = (str) =>
    String(str || '')
      .replace(SEASON_SUFFIX_REGEX, '')
      .trim();

  const buildTmdbRequest = (pathAndQuery, token) => {
    const cleanToken = String(token || '').trim();
    // 支援 TMDB v4 Read Access Token (JWT) 與 v3 32碼 API Key
    const isV3Key = TMDB_V3_KEY_REGEX.test(cleanToken);
    if (isV3Key) {
      const sep = pathAndQuery.includes('?') ? '&' : '?';
      return {
        url: `https://api.themoviedb.org/3${pathAndQuery}${sep}api_key=${encodeURIComponent(cleanToken)}`,
        headers: {},
      };
    }
    return {
      url: `https://api.themoviedb.org/3${pathAndQuery}`,
      headers: { Authorization: `Bearer ${cleanToken}` },
    };
  };

  const fetchTmdbZhTwSummary = async ({ zhTitle = '', originalTitle = '', signal } = {}) => {
    const { tmdbToken } = getAppSettings();
    if (!tmdbToken) return null;

    const seasonNum = extractSeasonNumber(zhTitle, originalTitle);
    const baseQuery = stripSeasonSuffix(zhTitle) || stripSeasonSuffix(originalTitle) || zhTitle || originalTitle;
    if (!baseQuery) return null;

    try {
      const searchReq = buildTmdbRequest(
        `/search/tv?language=zh-TW&query=${encodeURIComponent(baseQuery)}`,
        tmdbToken
      );
      const res = await fetchWithTimeout(searchReq.url, { headers: searchReq.headers, signal }, 5000);
      if (!res.ok) return null;

      const json = await res.json();
      const results = Array.isArray(json?.results) ? json.results : [];
      if (results.length === 0) return null;

      const normZh = normalizeMatchStr(stripSeasonSuffix(zhTitle));
      const normOrig = normalizeMatchStr(stripSeasonSuffix(originalTitle));

      const matched = results.find((r) => {
        const nName = normalizeMatchStr(r?.name);
        const nOrigName = normalizeMatchStr(r?.original_name);
        const hitOrig = normOrig.length >= 2 && (nOrigName.includes(normOrig) || normOrig.includes(nOrigName));
        const hitZh = normZh.length >= 2 && (nName.includes(normZh) || normZh.includes(nName));
        return hitOrig || hitZh;
      });
      if (!matched) return null;

      // 若為第 2 季以上續作，優先查詢該季專屬 zh-TW 簡介
      if (seasonNum >= 2 && matched.id) {
        const seasonReq = buildTmdbRequest(`/tv/${matched.id}/season/${seasonNum}?language=zh-TW`, tmdbToken);
        const sRes = await fetchWithTimeout(seasonReq.url, { headers: seasonReq.headers, signal }, 5000);
        if (sRes.ok) {
          const sJson = await sRes.json();
          if (typeof sJson?.overview === 'string' && sJson.overview.trim().length >= 15) {
            return { summary: sJson.overview.trim(), tmdbId: matched.id };
          }
        }
      }

      if (typeof matched.overview === 'string' && matched.overview.trim().length >= 15) {
        return { summary: matched.overview.trim(), tmdbId: matched.id };
      }
      return null;
    } catch (err) {
      if (err?.name === 'AbortError' && signal?.aborted) throw err;
      console.warn('TMDB 查詢略過:', err);
      return null;
    }
  };

  /**
   * 統一簡介解析管線：
   * 0. 若使用者設定啟用 TMDB 優先且有 Token → 優先查詢 TMDB zh-TW
   * 1. Bangumi 逐段語系分離 + OpenCC cn->twp
   * 2. 若有 TMDB Token → 查 TMDB zh-TW；否則查中文維基百科 zh-tw
   * 3. 明確指定 sl 的分段自動翻譯（失敗絕不回傳半轉換日文、不寫入快取）
   */
  const resolveSummaryAndOriginal = async (
    rawSummaryText,
    { zhTitle = '', originalTitle = '', signal } = {}
  ) => {
    const { chinesePart, foreignPart, foreignLang } = splitSummarySegments(rawSummaryText);
    const settings = getAppSettings();

    if (settings.tmdbToken && settings.preferTmdbSummary) {
      const tmdb = await fetchTmdbZhTwSummary({ zhTitle, originalTitle, signal });
      if (tmdb && tmdb.summary) {
        return {
          summary: tmdb.summary,
          originalSummary: foreignPart || null,
          summarySource: 'tmdb',
          translationFailed: false,
        };
      }
    }

    if (chinesePart) {
      return {
        summary: toTraditional(chinesePart),
        originalSummary: foreignPart || null,
        summarySource: 'bangumi',
        translationFailed: false,
      };
    }

    if (settings.tmdbToken) {
      const tmdb = await fetchTmdbZhTwSummary({ zhTitle, originalTitle, signal });
      if (tmdb && tmdb.summary) {
        return {
          summary: tmdb.summary,
          originalSummary: foreignPart || null,
          summarySource: 'tmdb',
          translationFailed: false,
        };
      }
    }

    const wiki = await fetchWikipediaZhTwSummary({ zhTitle, originalTitle, signal });
    if (wiki && wiki.summary) {
      return {
        summary: wiki.summary,
        originalSummary: foreignPart || null,
        summarySource: 'wikipedia',
        translationFailed: false,
      };
    }

    if (foreignPart) {
      const translated = await translateForeignText(foreignPart, foreignLang, { signal });
      if (translated.ok && translated.text) {
        return {
          summary: toTraditional(translated.text),
          originalSummary: foreignPart,
          summarySource: 'translated',
          translationFailed: false,
        };
      }
      return {
        summary: '暫無法取得中文簡介（可展開查看原文）。',
        originalSummary: foreignPart,
        summarySource: 'none',
        translationFailed: true,
      };
    }

    return {
      summary: '目前暫無簡介資訊。',
      originalSummary: null,
      summarySource: 'none',
      translationFailed: false,
    };
  };

  // ============================================================================
  // Safe L1 Memory + localStorage Cache (v8, 7-day TTL & Legacy Cleanup)
  // ============================================================================

  const memorySubjectCache = new Map();

  const isValidCacheId = (id) =>
    id !== null && id !== undefined && id !== '' && String(id) !== 'null';

  const cleanupCorruptCache = () => {
    memorySubjectCache.clear();
    try {
      localStorage.removeItem(`${CACHE_PREFIX}null`);
      localStorage.removeItem(`${CACHE_PREFIX}undefined`);

      const keysToRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (LEGACY_CACHE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((key) => localStorage.removeItem(key));
    } catch {
      // ignore storage access issues
    }
  };

  const getCachedSubject = (id) => {
    if (!isValidCacheId(id)) return null;
    const strId = String(id);

    if (memorySubjectCache.has(strId)) {
      const memVal = memorySubjectCache.get(strId);
      if (!memVal) return null;
      if (memVal._cachedAt && Date.now() - memVal._cachedAt > CACHE_TTL_MS) {
        memorySubjectCache.delete(strId);
      } else {
        return memVal;
      }
    }

    try {
      const key = `${CACHE_PREFIX}${strId}`;
      const raw = localStorage.getItem(key);
      if (!raw) {
        memorySubjectCache.set(strId, null);
        return null;
      }
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') {
        localStorage.removeItem(key);
        memorySubjectCache.set(strId, null);
        return null;
      }
      if (parsed._cachedAt && Date.now() - parsed._cachedAt > CACHE_TTL_MS) {
        localStorage.removeItem(key);
        memorySubjectCache.set(strId, null);
        return null;
      }
      memorySubjectCache.set(strId, parsed);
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
    const strId = String(id);
    const record = { ...data, _cachedAt: Date.now() };
    memorySubjectCache.set(strId, record);

    const key = `${CACHE_PREFIX}${strId}`;
    const payload = JSON.stringify(record);

    try {
      localStorage.setItem(key, payload);
      return true;
    } catch {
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
  // IndexedDB Database Cache (SWR Support with Safe Fallback)
  // ============================================================================

  const openAnimeDB = () =>
    new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }

      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };

      const timer = setTimeout(() => done(null), 2500);

      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(DB_STORE)) {
            db.createObjectStore(DB_STORE);
          }
        };
        req.onsuccess = () => {
          clearTimeout(timer);
          done(req.result);
        };
        req.onerror = () => {
          clearTimeout(timer);
          done(null);
        };
        req.onblocked = () => {
          clearTimeout(timer);
          done(null);
        };
      } catch {
        clearTimeout(timer);
        done(null);
      }
    });

  const getCachedDatabase = async () => {
    const db = await openAnimeDB();
    if (!db) return null;

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        try { db.close(); } catch { /* ignore */ }
        resolve(null);
      }, 2500);

      try {
        const tx = db.transaction(DB_STORE, 'readonly');
        const store = tx.objectStore(DB_STORE);
        const req = store.get(DB_KEY);
        req.onsuccess = () => {
          clearTimeout(timer);
          try { db.close(); } catch { /* ignore */ }
          const val = req.result;
          if (val && Array.isArray(val.items) && val.items.length > 0) {
            resolve(val);
          } else {
            resolve(null);
          }
        };
        req.onerror = () => {
          clearTimeout(timer);
          try { db.close(); } catch { /* ignore */ }
          resolve(null);
        };
      } catch {
        clearTimeout(timer);
        try { db.close(); } catch { /* ignore */ }
        resolve(null);
      }
    });
  };

  const setCachedDatabase = async (payload) => {
    if (!payload || !Array.isArray(payload.items)) return false;
    const db = await openAnimeDB();
    if (!db) return false;

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        try { db.close(); } catch { /* ignore */ }
        resolve(false);
      }, 2500);

      try {
        const tx = db.transaction(DB_STORE, 'readwrite');
        const store = tx.objectStore(DB_STORE);
        const record = {
          items: payload.items,
          siteMeta: payload.siteMeta ?? {},
          savedAt: Date.now(),
        };
        const req = store.put(record, DB_KEY);
        req.onsuccess = () => {
          clearTimeout(timer);
          try { db.close(); } catch { /* ignore */ }
          resolve(true);
        };
        req.onerror = () => {
          clearTimeout(timer);
          try { db.close(); } catch { /* ignore */ }
          resolve(false);
        };
      } catch {
        clearTimeout(timer);
        try { db.close(); } catch { /* ignore */ }
        resolve(false);
      }
    });
  };

  // ============================================================================
  // URL, Streaming Links, Date & Data Normalization Helpers
  // ============================================================================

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

  const buildStreamingLinks = (sites, siteMeta = {}) => {
    if (!Array.isArray(sites) || sites.length === 0) return [];
    const seen = new Set();
    const links = [];

    for (const siteEntry of sites) {
      const label = ALLOWED_SITES[siteEntry?.site];
      if (!label || seen.has(siteEntry.site)) continue;

      let rawUrl = siteEntry.url;
      if (!rawUrl && siteMeta[siteEntry.site]?.urlTemplate) {
        rawUrl = siteMeta[siteEntry.site].urlTemplate
          .replaceAll('{{id}}', siteEntry.id)
          .replaceAll('{id}', siteEntry.id);
      }
      rawUrl ??= `https://bangumi.tv/subject/${siteEntry.id}`;

      const safeUrl = sanitizeExternalUrl(rawUrl);
      if (!safeUrl) continue;

      seen.add(siteEntry.site);
      links.push({ site: siteEntry.site, label, url: safeUrl });
    }

    return links;
  };

  /**
   * 共用建立串流平台連結徽章 DocumentFragment（供卡片與頁內精選推薦卡共用）
   */
  const createStreamingBadgesFragment = (sites, siteMeta = {}) => {
    const links = buildStreamingLinks(sites, siteMeta);
    if (links.length === 0) return null;
    const frag = document.createDocumentFragment();
    links.forEach(({ label, url }) => {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'link-badge';
      a.textContent = label;
      frag.appendChild(a);
    });
    return frag;
  };

  /**
   * 共用格式化動畫副標資訊（首播日／當地放送時刻 · 類型 · 話數，供卡片與精選卡共用）
   */
  const formatAnimeMeta = (
    dateStr,
    data,
    item,
    { showAirTime = false, includeRating = false } = {}
  ) => {
    const parts = [];
    if (includeRating && typeof data?.rating === 'number' && data.rating > 0) {
      parts.push(`★ ${data.rating.toFixed(1)}`);
    }
    if (showAirTime && item?._airTime) {
      parts.push(`放送 ${item._airTime}`);
    } else {
      parts.push(`首播：${dateStr}`);
    }
    const typeLabel =
      data?.platform && data.platform !== 'TV 動畫'
        ? toTraditional(data.platform)
        : item?.type && item.type !== 'tv'
          ? String(item.type).toUpperCase()
          : '';
    if (typeLabel) parts.push(typeLabel);

    const epsNum = Number(data?.eps);
    if (Number.isFinite(epsNum) && epsNum > 0) {
      parts.push(`${epsNum} 話`);
    }
    return parts.join(' · ');
  };

  const getCurrentYearAndQuarter = () => {
    const now = new Date();
    return {
      year: now.getFullYear(),
      month: Math.floor(now.getMonth() / 3) * 3 + 1,
    };
  };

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

  const parseBroadcastSchedule = (beginStr) => {
    if (!beginStr || typeof beginStr !== 'string') {
      return { weekday: null, airTime: '' };
    }
    const dateOnlyMatch = beginStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      const localDate = new Date(
        Number(dateOnlyMatch[1]),
        Number(dateOnlyMatch[2]) - 1,
        Number(dateOnlyMatch[3])
      );
      return {
        weekday: Number.isNaN(localDate.getTime()) ? null : localDate.getDay(),
        airTime: '',
      };
    }
    const dt = new Date(beginStr);
    if (Number.isNaN(dt.getTime())) {
      return { weekday: null, airTime: '' };
    }
    const hasTime = beginStr.includes('T');
    const hh = String(dt.getHours()).padStart(2, '0');
    const mm = String(dt.getMinutes()).padStart(2, '0');
    return {
      weekday: dt.getDay(),
      airTime: hasTime ? `${hh}:${mm}` : '',
    };
  };

  const enrichAnimeItem = (item) => {
    const dateInfo = parseBeginDate(item.begin);
    const schedule = parseBroadcastSchedule(item.begin);
    const ts = item.begin ? Date.parse(item.begin) : Number.NaN;
    return {
      ...item,
      _year: dateInfo?.year ?? null,
      _month: dateInfo?.month ?? null,
      _weekday: schedule.weekday,
      _airTime: schedule.airTime,
      _ts: Number.isNaN(ts) ? Number.MAX_SAFE_INTEGER : ts,
      _dateStr: item.begin ? item.begin.slice(0, 10) : '不詳',
    };
  };

  const getChineseTitle = (item) => {
    const hantTitle = item.titleTranslate?.['zh-Hant']?.[0];
    const hansTitle = item.titleTranslate?.['zh-Hans']?.[0];
    const title = hantTitle ?? hansTitle ?? item.title ?? '未命名動畫';
    return toTraditional(title);
  };

  const extractStaffFromInfobox = (infobox) => {
    if (!Array.isArray(infobox)) return [];
    const result = [];
    const seen = new Set();

    for (const entry of infobox) {
      const label = STAFF_KEY_MAP[entry?.key];
      if (!label || seen.has(label)) continue;
      const rawVal = Array.isArray(entry.value)
        ? entry.value.map((v) => v?.v).filter(Boolean).join('、')
        : String(entry.value ?? '');
      const trimmed = rawVal.trim();
      if (trimmed) {
        seen.add(label);
        result.push({ label, value: toTraditional(trimmed) });
      }
    }

    return result;
  };

  const extractTopTags = (tags, limit = 8) => {
    if (!Array.isArray(tags) || tags.length === 0) return [];
    return [...tags]
      .filter((t) => t && typeof t.name === 'string' && t.name.trim())
      .sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0))
      .slice(0, limit)
      .map((t) => toTraditional(t.name.trim()));
  };

  /**
   * 統一格式化 Bangumi API 回傳的條目資料（含高畫質海報、評分人數、排名、標籤、製作陣容）
   */
  const normalizeSubjectData = (details, fallbackDate = '') => {
    const rawSummary = typeof details?.summary === 'string' ? details.summary.trim() : '';
    const { chinesePart, foreignPart } = splitSummarySegments(rawSummary);
    const hasChinese = Boolean(chinesePart);
    const settings = getAppSettings();
    const forceTmdb = Boolean(settings.tmdbToken && settings.preferTmdbSummary);
    const score =
      typeof details?.rating?.score === 'number' && details.rating.score > 0
        ? details.rating.score
        : null;

    return {
      title: toTraditional(details?.name_cn || details?.name || ''),
      summary: hasChinese && !forceTmdb ? toTraditional(chinesePart) : '',
      originalSummary: foreignPart || null,
      summarySource: hasChinese && !forceTmdb ? 'bangumi' : 'none',
      rawSummary,
      needsTranslation: !hasChinese || forceTmdb,
      image:
        details?.images?.common ??
        details?.images?.medium ??
        details?.images?.large ??
        PLACEHOLDER_IMAGE,
      largeImage:
        details?.images?.large ??
        details?.images?.common ??
        details?.images?.medium ??
        PLACEHOLDER_IMAGE,
      rating: score,
      ratingCount: Number(details?.rating?.total) || 0,
      rank: Number(details?.rating?.rank) || null,
      eps: details?.total_episodes ?? details?.eps ?? '不詳',
      date: details?.date ?? fallbackDate,
      platform: details?.platform ? toTraditional(details.platform) : '',
      tags: extractTopTags(details?.tags, 8),
      staff: extractStaffFromInfobox(details?.infobox),
    };
  };

  window.NaniAnime = window.NaniAnime || {};
  window.NaniAnime.utils = {
    PLACEHOLDER_IMAGE,
    SEASON_LIST,
    SEASON_NAMES,
    initOpenCC,
    toTraditional,
    fetchWithTimeout,
    getAppSettings,
    saveAppSettings,
    clearAllSubjectCache,
    resolveSummaryAndOriginal,
    cleanupCorruptCache,
    getCachedSubject,
    setCachedSubject,
    getCachedDatabase,
    setCachedDatabase,
    sanitizeExternalUrl,
    buildStreamingLinks,
    createStreamingBadgesFragment,
    formatAnimeMeta,
    getCurrentYearAndQuarter,
    enrichAnimeItem,
    getChineseTitle,
    normalizeSubjectData,
  };
})();
