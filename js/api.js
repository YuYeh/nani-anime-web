(() => {
  'use strict';

  const {
    enrichAnimeItem,
    fetchWithTimeout,
    getCachedSubject,
    normalizeSubjectData,
    parseSummaryAndOriginal,
    setCachedSubject,
    toTraditional,
  } = window.NaniAnime.utils;

  const BANGUMI_DATA_URLS = [
    'https://cdn.jsdelivr.net/npm/bangumi-data@0.3/dist/data.json',
    'https://unpkg.com/bangumi-data@0.3/dist/data.json',
  ];

  const BGM_API_BASE = 'https://api.bgm.tv/v0';

  // 並行抓取數量（一次同時抓多筆，讓畫面快速一次到位）
  const MAX_CONCURRENT_REQUESTS = 5;
  const REQUEST_GAP_MS = 40;

  // ============================================================================
  // Database Loading (with dual CDN fallback)
  // ============================================================================

  /**
   * 載入 bangumi-data 資料庫並預先解析日期索引
   */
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

  // ============================================================================
  // Parallel Priority Prefetch Queue
  // ============================================================================

  const apiQueue = [];
  let activeWorkers = 0;
  let queueGeneration = 0;

  const isTaskActive = (task) => !task.cancelled && task.generation === queueGeneration;

  const translateInBackground = async (task, baseData) => {
    try {
      const translatedSummary = await parseSummaryAndOriginal(baseData.rawSummary);
      const completed = {
        ...baseData,
        summary: translatedSummary,
        needsTranslation: false,
      };
      setCachedSubject(task.id, completed);
      if (isTaskActive(task)) {
        task.callback(completed);
      }
    } catch (err) {
      console.warn(`條目 ID ${task.id} 背景翻譯略過:`, err);
    }
  };

  const fetchSubjectJson = async (id) => {
    const res = await fetchWithTimeout(`${BGM_API_BASE}/subjects/${id}`, {}, 8000);
    if (res.status === 429) {
      // 遇限流時短暫退避後重試一次
      await new Promise((r) => setTimeout(r, 600));
      const retryRes = await fetchWithTimeout(`${BGM_API_BASE}/subjects/${id}`, {}, 8000);
      if (!retryRes.ok) throw new Error(`API 回傳錯誤 (HTTP ${retryRes.status})`);
      return retryRes.json();
    }
    if (!res.ok) throw new Error(`API 回傳錯誤 (HTTP ${res.status})`);
    return res.json();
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
    try {
      const cached = getCachedSubject(task.id);
      if (cached && !cached.needsTranslation) {
        if (isTaskActive(task)) {
          task.callback(cached);
        }
        return;
      }

      if (task.existingData) {
        // 搜尋結果僅需補充翻譯，不重複請求 Bangumi API
        await translateInBackground(task, task.existingData);
        return;
      }

      const details = await fetchSubjectJson(task.id);
      const data = normalizeSubjectData(details);

      // 立即回傳海報、標題與既有文字，不讓翻譯請求卡住海報顯示
      if (!data.needsTranslation) {
        setCachedSubject(task.id, data);
        if (isTaskActive(task)) {
          task.callback(data);
        }
      } else {
        if (isTaskActive(task)) {
          task.callback(data);
        }
        // 外語簡介在背景非同步翻譯完成後更新文字與快取
        translateInBackground(task, data);
      }
    } catch (err) {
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

  /**
   * 將條目抓取或背景翻譯需求推入佇列，回傳 task token 供優先插隊或取消用
   * 若已有完整快取則直接同步觸發 callback 並回傳 null
   */
  const queueFetchSubjectDetails = (id, callback, { existingData = null, highPriority = false } = {}) => {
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
      id,
      callback,
      existingData,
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

  /**
   * 將仍在佇列中的任務提升至最優先（例如使用者快速捲動到該卡片時）
   */
  const prioritizeSubjectDetails = (task) => {
    if (!task || !isTaskActive(task)) return;
    const idx = apiQueue.indexOf(task);
    if (idx > 0) {
      apiQueue.splice(idx, 1);
      apiQueue.unshift(task);
    }
  };

  /**
   * 將尚未執行的任務移出佇列
   */
  const unqueueSubjectDetails = (task) => {
    if (!task) return;
    task.cancelled = true;
    const idx = apiQueue.indexOf(task);
    if (idx !== -1) {
      apiQueue.splice(idx, 1);
    }
  };

  /**
   * 清空當前待處理佇列，並遞增代次以忽略過期的 in-flight callback
   */
  const clearApiQueue = () => {
    queueGeneration += 1;
    apiQueue.length = 0;
  };

  // ============================================================================
  // Direct Subject Detail & Search Requests
  // ============================================================================

  /**
   * 即時抓取特定條目詳情（用於開啟 Modal 時），支援 AbortSignal 防止競態覆蓋
   */
  const fetchSubjectDetailsLive = async (id, fallbackDate = '', { signal } = {}) => {
    const res = await fetchWithTimeout(`${BGM_API_BASE}/subjects/${id}`, { signal }, 10000);
    if (!res.ok) {
      throw new Error(`API 回傳錯誤 (HTTP ${res.status})`);
    }
    const details = await res.json();
    const data = normalizeSubjectData(details, fallbackDate);
    data.summary = await parseSummaryAndOriginal(data.rawSummary, { signal });
    data.needsTranslation = false;
    setCachedSubject(id, data);
    return data;
  };

  /**
   * 呼叫 Bangumi OpenAPI v0 搜尋動畫，立即回傳未阻塞的結果清單
   * （外語簡介由背景非同步翻譯）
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
            type: [2], // 2 代表動畫 (Anime)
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

    return list.map((rawItem) => {
      const traditionalTitle = toTraditional(rawItem.name_cn || rawItem.name || '');
      const begin = rawItem.date ?? '';

      const item = enrichAnimeItem({
        title: rawItem.name ?? traditionalTitle,
        titleTranslate: {
          'zh-Hant': [traditionalTitle],
        },
        begin,
        sites: [{ site: 'bangumi', id: String(rawItem.id) }],
      });

      const previewDetails = normalizeSubjectData(rawItem, begin);
      previewDetails.title = traditionalTitle;

      // 若快取中已有翻譯完成的完整資料，直接沿用
      const cached = getCachedSubject(rawItem.id);
      if (cached && !cached.needsTranslation) {
        return { item, previewDetails: cached };
      }

      if (!previewDetails.needsTranslation) {
        setCachedSubject(rawItem.id, previewDetails);
      }

      return { item, previewDetails };
    });
  };

  window.NaniAnime = window.NaniAnime || {};
  window.NaniAnime.api = {
    fetchAnimeDatabase,
    queueFetchSubjectDetails,
    prioritizeSubjectDetails,
    unqueueSubjectDetails,
    clearApiQueue,
    fetchSubjectDetailsLive,
    searchAnimeSubjects,
  };
})();
