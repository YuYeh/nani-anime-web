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

  /**
   * Stale-While-Revalidate (SWR) 資料庫載入：
   * 若 IndexedDB 有快取立即回傳秒開；超過 24 小時則背景更新
   */
  const loadAnimeDatabase = async ({ onBackgroundUpdate, signal } = {}) => {
    const cached = await getCachedDatabase();
    if (cached && Array.isArray(cached.items) && cached.items.length > 0) {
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
    setCachedDatabase(fresh); // 非阻塞寫入 IndexedDB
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

      // 翻譯/維基查詢若失敗，絕不寫入長期快取，避免污染為半轉換或錯誤文字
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

    try {
      const cached = getCachedSubject(task.id);
      if (cached && !cached.needsTranslation) {
        if (isTaskActive(task)) {
          task.callback(cached);
        }
        return;
      }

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
        // 先回傳海報、評分、標籤等資料，不讓維基/翻譯阻塞海報顯示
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
      setTimeout(() => {
        activeWorkers = Math.max(0, activeWorkers - 1);
        runNextWorker();
      }, REQUEST_GAP_MS);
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

  const prioritizeSubjectDetails = (task) => {
    if (!task || !isTaskActive(task)) return;
    const idx = apiQueue.indexOf(task);
    if (idx > 0) {
      apiQueue.splice(idx, 1);
      apiQueue.unshift(task);
    }
  };

  const unqueueSubjectDetails = (task) => {
    if (!task) return;
    task.cancelled = true;
    const idx = apiQueue.indexOf(task);
    if (idx !== -1) {
      apiQueue.splice(idx, 1);
    }
  };

  /**
   * 清空佇列並立即中止上一季所有進行中的 HTTP 請求
   */
  const clearApiQueue = () => {
    queueGeneration += 1;
    apiQueue.length = 0;
    queueAbortController.abort();
    queueAbortController = new AbortController();
    inFlightSubjects.clear();
  };

  // ============================================================================
  // Direct Subject Detail & Search Requests
  // ============================================================================

  const fetchSubjectDetailsLive = async (
    id,
    fallbackDate = '',
    { signal, zhTitle = '', originalTitle = '' } = {}
  ) => {
    const key = String(id);
    let details;

    // 若該條目正在佇列中抓取，直接共用 in-flight promise（避免重複發送）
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
   * 呼叫 Bangumi OpenAPI v0 搜尋動畫，並與 bangumi-data 索引合併補齊台灣繁中譯名與串流平台連結
   */
  const searchAnimeSubjects = async (keyword, { signal } = {}) => {
    const res = await fetchWithTimeout(
      `${BGM_API_BASE}/search/subjects?limit=50`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          keyword,
          sort: 'match',
          filter: {
            type: [2],
          },
        }),
        signal,
      },
      12000
    );

    if (!res.ok) {
      throw new Error('API 請求失敗，可能搜尋過於頻繁，請稍後再試。');
    }

    const result = await res.json();
    const list = Array.isArray(result.data) ? result.data : [];
    const store = window.NaniAnime.store;

    return list.map((rawItem) => {
      const bgmId = String(rawItem.id);
      const dbMatch = store?.getDbItemByBgmId?.(bgmId) ?? null;

      // 優先保留 bangumi-data 內的台灣官方 zh-Hant 譯名
      const officialHant = dbMatch?.titleTranslate?.['zh-Hant']?.[0];
      const traditionalTitle = toTraditional(officialHant || rawItem.name_cn || rawItem.name || '');
      const begin = rawItem.date ?? dbMatch?.begin ?? '';

      const mergedSites = Array.isArray(dbMatch?.sites) && dbMatch.sites.length > 0
        ? dbMatch.sites
        : [{ site: 'bangumi', id: bgmId }];

      const item = enrichAnimeItem({
        title: rawItem.name ?? dbMatch?.title ?? traditionalTitle,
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
    });
  };

  window.NaniAnime = window.NaniAnime || {};
  window.NaniAnime.api = {
    fetchAnimeDatabase,
    loadAnimeDatabase,
    queueFetchSubjectDetails,
    prioritizeSubjectDetails,
    unqueueSubjectDetails,
    clearApiQueue,
    fetchSubjectDetailsLive,
    searchAnimeSubjects,
  };
})();
