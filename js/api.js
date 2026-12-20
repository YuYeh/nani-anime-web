(() => {
  'use strict';

  const {
    enrichAnimeItem,
    fetchWithTimeout,
    getCachedDatabase,
    getCachedSubject,
    normalizeSubjectData,
    resolveSummaryAndOriginal,
    setCachedDatabase,
    setCachedSubject,
    toTraditional,
  } = window.NaniAnime.utils;

  const BANGUMI_DATA_URLS = [
    'https://cdn.jsdelivr.net/npm/bangumi-data@0.3/dist/data.json',
    'https://unpkg.com/bangumi-data@0.3/dist/data.json',
  ];

  const BGM_API_BASE = 'https://api.bgm.tv/v0';
  const BGM_PAGE_MAX = 20; // Bangumi /v0/search/subjects 單次上限
  const DEFAULT_BATCH_SIZE = 60;
  const DB_STALE_MS = 24 * 60 * 60 * 1000; // 24 小時背景更新檢查

  const MAX_CONCURRENT_REQUESTS = 5;
  const REQUEST_GAP_MS = 40;

  // ============================================================================
  // Database Loading (SWR via IndexedDB + Dual CDN Fallback)
  // ============================================================================

  const fetchAnimeDatabase = async ({ signal } = {}) => {
    let lastError = null;

    for (const url of BANGUMI_DATA_URLS) {
      try {
        const response = await fetchWithTimeout(url, { signal }, 15000);
        if (!response.ok) {
          throw new Error(`CDN 回應異常 (HTTP ${response.status})`);
        }
        const data = await response.json();
        const rawItems = Array.isArray(data.items) ? data.items : [];
        return {
          items: rawItems.map(enrichAnimeItem),
          siteMeta: data.siteMeta ?? {},
        };
      } catch (err) {
        if (err?.name === 'AbortError' && signal?.aborted) {
          throw err;
        }
        lastError = err;
        console.warn(`載入資料庫失敗 (${url}):`, err);
      }
    }

    throw lastError ?? new Error('無法載入動畫資料庫');
  };

  const loadAnimeDatabase = async ({ onBackgroundUpdate, signal } = {}) => {
    const cached = await getCachedDatabase();
    if (cached && Array.isArray(cached.items) && cached.items.length > 0) {
      // 若舊版 IndexedDB 快取尚未包含週曆星期欄位，就地補解析（< 5ms）
      if (cached.items[0] && !('_weekday' in cached.items[0])) {
        cached.items = cached.items.map(enrichAnimeItem);
        setCachedDatabase(cached);
      }
      const ageMs = Date.now() - (Number(cached.savedAt) || 0);
      if (ageMs > DB_STALE_MS) {
        fetchAnimeDatabase()
          .then((fresh) => {
            setCachedDatabase(fresh);
            if (
              fresh.items.length !== cached.items.length &&
              typeof onBackgroundUpdate === 'function'
            ) {
              onBackgroundUpdate(fresh);
            }
          })
          .catch((err) => {
            console.warn('背景更新動畫資料庫略過:', err);
          });
      }
      return { data: cached, fromCache: true };
    }

    const fresh = await fetchAnimeDatabase({ signal });
    setCachedDatabase(fresh);
    return { data: fresh, fromCache: false };
  };

  // ============================================================================
  // Parallel Priority Prefetch Queue (Per-Generation Abort + In-flight Coalescing)
  // ============================================================================

  const apiQueue = [];
  let activeWorkers = 0;
  let queueGeneration = 0;
  let queueAbortController = new AbortController();
  const inFlightSubjects = new Map();

  const isTaskActive = (task) => !task.cancelled && task.generation === queueGeneration;

  const fetchSubjectJson = (id, signal) => {
    const key = String(id);
    if (inFlightSubjects.has(key)) {
      return inFlightSubjects.get(key);
    }

    const promise = (async () => {
      try {
        const res = await fetchWithTimeout(`${BGM_API_BASE}/subjects/${key}`, { signal }, 8000);
        if (res.status === 429) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          await new Promise((resolve, reject) => {
            const t = setTimeout(resolve, 600);
            if (signal) {
              signal.addEventListener(
                'abort',
                () => {
                  clearTimeout(t);
                  reject(new DOMException('Aborted', 'AbortError'));
                },
                { once: true }
              );
            }
          });
          const retryRes = await fetchWithTimeout(`${BGM_API_BASE}/subjects/${key}`, { signal }, 8000);
          if (!retryRes.ok) throw new Error(`API 回傳錯誤 (HTTP ${retryRes.status})`);
          return retryRes.json();
        }
        if (!res.ok) throw new Error(`API 回傳錯誤 (HTTP ${res.status})`);
        return res.json();
      } finally {
        if (inFlightSubjects.get(key) === promise) {
          inFlightSubjects.delete(key);
        }
      }
    })();

    inFlightSubjects.set(key, promise);
    return promise;
  };

  const translateInBackground = async (task, baseData, signal) => {
    try {
      const resolved = await resolveSummaryAndOriginal(baseData.rawSummary, {
        zhTitle: task.zhTitle || baseData.title,
        originalTitle: task.originalTitle || '',
        signal,
      });

      const completed = {
        ...baseData,
        summary: resolved.summary,
        originalSummary: resolved.originalSummary,
        summarySource: resolved.summarySource,
        needsTranslation: resolved.translationFailed,
      };

      if (!resolved.translationFailed) {
        setCachedSubject(task.id, completed);
      }

      if (isTaskActive(task)) {
        task.callback(completed);
      }
    } catch (err) {
      if (err?.name === 'AbortError' && signal?.aborted) return;
      console.warn(`條目 ID ${task.id} 背景簡介補齊略過:`, err);
    }
  };

  const runNextWorker = () => {
    while (activeWorkers < MAX_CONCURRENT_REQUESTS && apiQueue.length > 0) {
      const task = apiQueue.shift();
      if (!isTaskActive(task)) continue;

      activeWorkers += 1;
      processTask(task);
    }
  };

  const processTask = async (task) => {
    const { signal } = queueAbortController;
    let didNetwork = false;

    try {
      const cached = getCachedSubject(task.id);
      if (cached && !cached.needsTranslation) {
        if (isTaskActive(task)) {
          task.callback(cached);
        }
        return;
      }

      didNetwork = true;
      if (task.existingData) {
        await translateInBackground(task, task.existingData, signal);
        return;
      }

      const details = await fetchSubjectJson(task.id, signal);
      if (!isTaskActive(task)) return;

      const data = normalizeSubjectData(details);

      if (!data.needsTranslation) {
        setCachedSubject(task.id, data);
        if (isTaskActive(task)) {
          task.callback(data);
        }
      } else {
        if (isTaskActive(task)) {
          task.callback(data);
        }
        await translateInBackground(task, data, signal);
      }
    } catch (err) {
      if (err?.name === 'AbortError' && signal?.aborted) return;
      console.warn(`無法取得條目 ID ${task.id}:`, err);
      if (isTaskActive(task)) {
        task.callback(null);
      }
    } finally {
      const release = () => {
        activeWorkers = Math.max(0, activeWorkers - 1);
        runNextWorker();
      };
      // 命中快取免等節流延遲，僅在實際發出網路請求後套用間隔
      if (didNetwork) {
        setTimeout(release, REQUEST_GAP_MS);
      } else {
        release();
      }
    }
  };

  const queueFetchSubjectDetails = (
    id,
    callback,
    { existingData = null, highPriority = false, zhTitle = '', originalTitle = '' } = {}
  ) => {
    if (!id) {
      callback(null);
      return null;
    }

    const cached = getCachedSubject(id);
    if (cached && !cached.needsTranslation) {
      callback(cached);
      return null;
    }

    const task = {
      id: String(id),
      callback,
      existingData,
      zhTitle,
      originalTitle,
      generation: queueGeneration,
      cancelled: false,
    };

    if (highPriority) {
      apiQueue.unshift(task);
    } else {
      apiQueue.push(task);
    }
    runNextWorker();
    return task;
  };

  const clearApiQueue = () => {
    queueGeneration += 1;
    apiQueue.length = 0;
    queueAbortController.abort();
    queueAbortController = new AbortController();
    inFlightSubjects.clear();
  };

  // ============================================================================
  // Shared Bangumi Search/Discovery Mapper (Merges bangumi-data zh-Hant & Sites)
  // ============================================================================

  const mapBangumiSubjectEntry = (rawItem) => {
    const store = window.NaniAnime.store;
    const bgmId = String(rawItem.id);
    const dbMatch = store?.getDbItemByBgmId?.(bgmId) ?? null;

    const officialHant = dbMatch?.titleTranslate?.['zh-Hant']?.[0];
    const traditionalTitle = toTraditional(officialHant || rawItem.name_cn || rawItem.name || '');
    const begin = dbMatch?.begin || rawItem.date || '';

    const mergedSites =
      Array.isArray(dbMatch?.sites) && dbMatch.sites.length > 0
        ? dbMatch.sites
        : [{ site: 'bangumi', id: bgmId }];

    const inferredType =
      dbMatch?.type || store?.normalizeMediaType?.('', rawItem.platform) || 'tv';

    const item = enrichAnimeItem({
      title: rawItem.name ?? dbMatch?.title ?? traditionalTitle,
      type: inferredType,
      titleTranslate: {
        'zh-Hant': officialHant ? [officialHant] : [traditionalTitle],
      },
      begin,
      sites: mergedSites,
    });

    const previewDetails = normalizeSubjectData(rawItem, begin);
    previewDetails.title = traditionalTitle;

    const cached = getCachedSubject(bgmId);
    if (cached && !cached.needsTranslation) {
      return { item, previewDetails: cached };
    }

    if (!previewDetails.needsTranslation) {
      setCachedSubject(bgmId, previewDetails);
    }

    return { item, previewDetails };
  };

  // ============================================================================
  // Direct Subject Detail, Search, Full Season & Discovery Requests
  // ============================================================================

  const fetchSubjectDetailsLive = async (
    id,
    fallbackDate = '',
    { signal, zhTitle = '', originalTitle = '' } = {}
  ) => {
    const key = String(id);
    let details;

    if (inFlightSubjects.has(key)) {
      details = await inFlightSubjects.get(key);
    } else {
      const res = await fetchWithTimeout(`${BGM_API_BASE}/subjects/${key}`, { signal }, 10000);
      if (!res.ok) {
        throw new Error(`API 回傳錯誤 (HTTP ${res.status})`);
      }
      details = await res.json();
    }

    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const data = normalizeSubjectData(details, fallbackDate);

    if (data.needsTranslation) {
      const resolved = await resolveSummaryAndOriginal(data.rawSummary, {
        zhTitle: zhTitle || data.title,
        originalTitle: originalTitle || details?.name || '',
        signal,
      });
      data.summary = resolved.summary;
      data.originalSummary = resolved.originalSummary;
      data.summarySource = resolved.summarySource;
      data.needsTranslation = resolved.translationFailed;

      if (!resolved.translationFailed) {
        setCachedSubject(id, data);
      }
    } else {
      setCachedSubject(id, data);
    }

    return data;
  };

  /**
   * 批次並行查詢 Bangumi /v0/search/subjects（突破單次 20 筆上限，一次帶回 60 筆且不發空請求）
   */
  const fetchBangumiSearchBatch = async (
    payload,
    { offset = 0, batchSize = DEFAULT_BATCH_SIZE, signal } = {}
  ) => {
    const fetchPage = async (pageOffset) => {
      const res = await fetchWithTimeout(
        `${BGM_API_BASE}/search/subjects?limit=${BGM_PAGE_MAX}&offset=${pageOffset}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal,
        },
        12000
      );
      if (!res.ok) {
        throw new Error(`API 請求失敗 (HTTP ${res.status})，請稍後再試。`);
      }
      return res.json();
    };

    const firstRes = await fetchPage(offset);
    const firstList = Array.isArray(firstRes.data) ? firstRes.data : [];
    const total = Number(firstRes.total) || firstList.length;

    const targetEnd = Math.min(total, offset + batchSize);
    const extraOffsets = [];
    for (let nextOff = offset + BGM_PAGE_MAX; nextOff < targetEnd; nextOff += BGM_PAGE_MAX) {
      extraOffsets.push(nextOff);
    }

    let combinedRaw = [...firstList];
    if (extraOffsets.length > 0 && firstList.length > 0) {
      const extraResults = await Promise.all(
        extraOffsets.map((off) =>
          fetchPage(off).catch((err) => {
            if (err?.name === 'AbortError' && signal?.aborted) throw err;
            console.warn(`分頁 offset=${off} 載入略過:`, err);
            return { data: [] };
          })
        )
      );
      extraResults.forEach((r) => {
        if (Array.isArray(r?.data)) combinedRaw.push(...r.data);
      });
    }

    // 依條目 ID 去重，避免分頁邊界變動造成重複卡片
    const seen = new Set();
    const dedupedRaw = [];
    for (const rawItem of combinedRaw) {
      const id = rawItem?.id != null ? String(rawItem.id) : '';
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      dedupedRaw.push(rawItem);
    }

    const nextOffset = Math.min(total, offset + batchSize);
    return {
      entries: dedupedRaw.map(mapBangumiSubjectEntry),
      total,
      nextOffset,
      hasMore: nextOffset < total && dedupedRaw.length > 0,
    };
  };

  const searchAnimeSubjects = async (
    keyword,
    { offset = 0, batchSize = DEFAULT_BATCH_SIZE, signal } = {}
  ) => {
    return fetchBangumiSearchBatch(
      {
        keyword,
        sort: 'match',
        filter: { type: [2] },
      },
      { offset, batchSize, signal }
    );
  };

  const getSeasonDateBounds = (year, month) => {
    const startMonth = String(month).padStart(2, '0');
    const nextMonthNum = month + 3;
    const endYear = nextMonthNum > 12 ? year + 1 : year;
    const endMonth = String(nextMonthNum > 12 ? nextMonthNum - 12 : nextMonthNum).padStart(2, '0');
    return {
      start: `${year}-${startMonth}-01`,
      end: `${endYear}-${endMonth}-01`,
    };
  };

  const REGION_TAG_MAP = {
    jp: ['日本'],
    cn: ['国产'],
    west: ['欧美'],
    all: [],
  };

  /**
   * 撈取 Bangumi 官方完整該季條目（單次並行載入 60 筆，支援地區標籤）
   */
  const fetchSeasonCompleteFromBangumi = async (
    year,
    month,
    { offset = 0, batchSize = DEFAULT_BATCH_SIZE, sort = 'heat', region = 'jp', signal } = {}
  ) => {
    const { start, end } = getSeasonDateBounds(Number(year), Number(month));
    const filter = {
      type: [2],
      air_date: [`>=${start}`, `<${end}`],
    };
    const regionTags = REGION_TAG_MAP[region] ?? [];
    if (regionTags.length > 0) {
      filter.tag = regionTags;
    }
    if (sort === 'rank') {
      filter.rank = ['>0'];
    }

    return fetchBangumiSearchBatch({ keyword: '', sort, filter }, { offset, batchSize, signal });
  };

  /**
   * 「✨ 找番探索」模式查詢（單次並行載入 60 筆）
   */
  const discoverAnimeSubjects = async ({
    tags = [],
    minRating = 0,
    yearRange = '',
    sort = 'heat',
    region = 'jp',
    offset = 0,
    batchSize = DEFAULT_BATCH_SIZE,
    signal,
  } = {}) => {
    const filter = { type: [2] };

    const combinedTags = [
      ...(REGION_TAG_MAP[region] ?? []),
      ...(Array.isArray(tags) ? tags : []),
    ].filter(Boolean);
    if (combinedTags.length > 0) {
      filter.tag = [...new Set(combinedTags)];
    }

    if (Number(minRating) > 0) {
      filter.rating = [`>=${Number(minRating)}`];
    }

    if (sort === 'rank') {
      filter.rank = ['>0'];
    }

    const nowYear = new Date().getFullYear();
    if (yearRange === 'recent3') {
      filter.air_date = [`>=${nowYear - 2}-01-01`];
    } else if (yearRange === '2020s') {
      filter.air_date = ['>=2020-01-01', '<2030-01-01'];
    } else if (yearRange === '2010s') {
      filter.air_date = ['>=2010-01-01', '<2020-01-01'];
    } else if (yearRange === '2000s') {
      filter.air_date = ['>=2000-01-01', '<2010-01-01'];
    } else if (yearRange === 'classic') {
      filter.air_date = ['<2000-01-01'];
    }

    return fetchBangumiSearchBatch({ keyword: '', sort, filter }, { offset, batchSize, signal });
  };

  const ALLOWED_RELATIONS = new Set([
    '前传',
    '续集',
    '番外篇',
    '剧场版',
    '衍生',
    '主线故事',
    '相同世界观',
    '总集篇',
    '其他',
  ]);
  const relationsCache = new Map();

  /**
   * 懶載入動畫同系列關聯作品（前傳／續篇／劇場版／番外篇），僅於開啟彈窗時查詢並快取於記憶體
   */
  const fetchSubjectRelations = async (id, { signal } = {}) => {
    const key = String(id || '');
    if (!key) return [];
    if (relationsCache.has(key)) return relationsCache.get(key);

    try {
      const res = await fetchWithTimeout(`${BGM_API_BASE}/subjects/${key}/subjects`, { signal }, 6000);
      if (!res.ok) return [];
      const list = await res.json();
      if (!Array.isArray(list)) return [];

      const store = window.NaniAnime.store;
      const seen = new Set();
      const relations = [];

      for (const rel of list) {
        if (rel?.type !== 2 || !rel?.id) continue;
        if (!ALLOWED_RELATIONS.has(rel.relation)) continue;
        const relId = String(rel.id);
        if (relId === key || seen.has(relId)) continue;
        seen.add(relId);

        const dbMatch = store?.getDbItemByBgmId?.(relId) ?? null;
        const officialHant = dbMatch?.titleTranslate?.['zh-Hant']?.[0];
        const title = toTraditional(officialHant || rel.name_cn || rel.name || '');

        relations.push({
          id: relId,
          relation: toTraditional(rel.relation),
          title,
          originalTitle: rel.name && rel.name !== title ? rel.name : '',
          image: rel.images?.common ?? rel.images?.medium ?? '',
          sites: dbMatch?.sites ?? [{ site: 'bangumi', id: relId }],
          begin: dbMatch?.begin ?? '',
        });
        if (relations.length >= 8) break;
      }

      if (relationsCache.size >= 80) {
        const oldestKey = relationsCache.keys().next().value;
        relationsCache.delete(oldestKey);
      }
      relationsCache.set(key, relations);
      return relations;
    } catch (err) {
      if (err?.name === 'AbortError' && signal?.aborted) throw err;
      return [];
    }
  };

  window.NaniAnime = window.NaniAnime || {};
  window.NaniAnime.api = {
    loadAnimeDatabase,
    queueFetchSubjectDetails,
    clearApiQueue,
    fetchSubjectDetailsLive,
    fetchSubjectRelations,
    searchAnimeSubjects,
    fetchSeasonCompleteFromBangumi,
    discoverAnimeSubjects,
  };
})();
