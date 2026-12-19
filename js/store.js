(() => {
  'use strict';

  const WATCHLIST_KEY = 'nani_watchlist_v1';
  const SEARCH_HISTORY_KEY = 'nani_search_history_v1';
  const MAX_SEARCH_HISTORY = 6;

  let allItems = [];
  let siteMeta = {};
  let seasonMap = new Map(); // "YYYY-Q" -> sorted AnimeItem[]
  let yearQuarterCounts = new Map(); // year -> { 1: number, 4: number, 7: number, 10: number }
  let availableSeasons = []; // sorted ascending: [{ year, month }]
  let bgmIdMap = new Map(); // bgmId (string) -> AnimeItem

  // ============================================================================
  // Database Indexing (O(1) Season & bgmId Lookup)
  // ============================================================================

  const getQuarterFromMonth = (month) => {
    if (month >= 1 && month <= 3) return 1;
    if (month >= 4 && month <= 6) return 4;
    if (month >= 7 && month <= 9) return 7;
    if (month >= 10 && month <= 12) return 10;
    return null;
  };

  const normalizeMediaType = (rawType, rawPlatform = '') => {
    const parseSingle = (str) => {
      const v = String(str || '').toLowerCase();
      if (!v) return null;
      if (v.includes('movie') || v.includes('劇場') || v.includes('剧场')) return 'movie';
      if (v.includes('ova') || v.includes('oad')) return 'ova';
      if (v.includes('web')) return 'web';
      if (v.includes('tv')) return 'tv';
      return null;
    };
    return parseSingle(rawType) || parseSingle(rawPlatform) || 'other';
  };

  const setDatabase = ({ items = [], siteMeta: nextSiteMeta = {} } = {}) => {
    allItems = Array.isArray(items) ? items : [];
    siteMeta = nextSiteMeta ?? {};
    seasonMap = new Map();
    yearQuarterCounts = new Map();
    availableSeasons = [];
    bgmIdMap = new Map();

    const maxYear = new Date().getFullYear() + 2;
    const seasonKeys = new Set();

    const buildSearchText = (item) =>
      [
        item.title,
        ...(item.titleTranslate?.['zh-Hant'] ?? []),
        ...(item.titleTranslate?.['zh-Hans'] ?? []),
      ]
        .filter(Boolean)
        .join('\n')
        .toLowerCase();

    for (const item of allItems) {
      if (!item._searchText) {
        item._searchText = buildSearchText(item);
      }

      const bgmSite = item?.sites?.find((s) => s.site === 'bangumi');
      if (bgmSite?.id) {
        bgmIdMap.set(String(bgmSite.id), item);
      }

      if (!item?._year || item._year < 1900 || item._year > maxYear) continue;
      const quarter = getQuarterFromMonth(item._month);
      if (!quarter) continue;

      const key = `${item._year}-${quarter}`;
      if (!seasonMap.has(key)) {
        seasonMap.set(key, []);
      }
      seasonMap.get(key).push(item);

      if (!yearQuarterCounts.has(item._year)) {
        yearQuarterCounts.set(item._year, { 1: 0, 4: 0, 7: 0, 10: 0 });
      }
      yearQuarterCounts.get(item._year)[quarter] += 1;

      if (!seasonKeys.has(key)) {
        seasonKeys.add(key);
        availableSeasons.push({ year: item._year, month: quarter });
      }
    }

    for (const list of seasonMap.values()) {
      list.sort((a, b) => a._ts - b._ts);
    }

    availableSeasons.sort((a, b) => (a.year !== b.year ? a.year - b.year : a.month - b.month));
  };

  const getSiteMeta = () => siteMeta;
  const getAvailableSeasons = () => availableSeasons;

  const getSeasonItems = (year, month) => {
    const quarter = getQuarterFromMonth(Number(month));
    if (!quarter) return [];
    return seasonMap.get(`${year}-${quarter}`) ?? [];
  };

  const getYearQuarterCounts = (year) => {
    return yearQuarterCounts.get(Number(year)) ?? { 1: 0, 4: 0, 7: 0, 10: 0 };
  };

  const getDbItemByBgmId = (bgmId) => {
    if (!bgmId) return null;
    return bgmIdMap.get(String(bgmId)) ?? null;
  };

  const getYearRange = () => {
    if (availableSeasons.length === 0) return null;
    return {
      minYear: availableSeasons[0].year,
      maxYear: availableSeasons[availableSeasons.length - 1].year,
    };
  };

  const getItemBgmId = (item) => {
    const bgmSite = item?.sites?.find((s) => s.site === 'bangumi');
    return bgmSite?.id ? String(bgmSite.id) : null;
  };

  // ============================================================================
  // Watchlist & Watched Status Persistence (plan | watched)
  // ============================================================================

  const loadWatchlistMap = () => {
    try {
      const raw = localStorage.getItem(WATCHLIST_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };

  let watchlistMap = loadWatchlistMap();

  const saveWatchlistMap = () => {
    try {
      localStorage.setItem(WATCHLIST_KEY, JSON.stringify(watchlistMap));
      return true;
    } catch {
      return false;
    }
  };

  const getWatchStatus = (id) => {
    if (!id) return null;
    const entry = watchlistMap[String(id)];
    return entry?.status === 'plan' || entry?.status === 'watched' ? entry.status : null;
  };

  const setWatchStatus = (snapshot, status) => {
    const id = snapshot?.bgmId ? String(snapshot.bgmId) : null;
    if (!id) return null;

    if (!status) {
      delete watchlistMap[id];
      saveWatchlistMap();
      return null;
    }

    watchlistMap[id] = {
      bgmId: id,
      title: snapshot.title || '未命名動畫',
      originalTitle: snapshot.originalTitle || '',
      begin: snapshot.begin || '',
      type: snapshot.type || '',
      sites: Array.isArray(snapshot.sites) ? snapshot.sites : [{ site: 'bangumi', id }],
      status,
      updatedAt: Date.now(),
    };
    saveWatchlistMap();
    return status;
  };

  const toggleWatchStatus = (snapshot, targetStatus) => {
    const id = snapshot?.bgmId ? String(snapshot.bgmId) : null;
    if (!id) return null;
    const current = getWatchStatus(id);
    const next = current === targetStatus ? null : targetStatus;
    return setWatchStatus(snapshot, next);
  };

  const getWatchlist = (filter = 'all') => {
    const list = Object.values(watchlistMap).filter((entry) => {
      if (!entry || !entry.bgmId) return false;
      if (filter === 'plan') return entry.status === 'plan';
      if (filter === 'watched') return entry.status === 'watched';
      return entry.status === 'plan' || entry.status === 'watched';
    });
    list.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
    return list;
  };

  const getWatchlistCounts = () => {
    let plan = 0;
    let watched = 0;
    for (const entry of Object.values(watchlistMap)) {
      if (entry?.status === 'plan') plan += 1;
      else if (entry?.status === 'watched') watched += 1;
    }
    return { all: plan + watched, plan, watched };
  };

  const exportWatchlist = () => {
    return JSON.stringify(
      {
        version: 1,
        exportedAt: new Date().toISOString(),
        items: getWatchlist('all'),
      },
      null,
      2
    );
  };

  const importWatchlist = (jsonText) => {
    const parsed = JSON.parse(jsonText);
    const items = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.items)
        ? parsed.items
        : null;
    if (!items) throw new Error('JSON 格式不符，找不到追番項目清單。');

    let importedCount = 0;
    for (const entry of items) {
      if (!entry?.bgmId) continue;
      const status = entry.status === 'watched' ? 'watched' : 'plan';
      const id = String(entry.bgmId);
      watchlistMap[id] = {
        bgmId: id,
        title: String(entry.title || '未命名動畫'),
        originalTitle: String(entry.originalTitle || ''),
        begin: String(entry.begin || ''),
        type: String(entry.type || ''),
        sites: Array.isArray(entry.sites) ? entry.sites : [{ site: 'bangumi', id }],
        status,
        updatedAt: Number(entry.updatedAt) || Date.now(),
      };
      importedCount += 1;
    }
    saveWatchlistMap();
    return importedCount;
  };

  // ============================================================================
  // Search History & Local Offline Fallback Search
  // ============================================================================

  const getSearchHistory = () => {
    try {
      const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter((s) => typeof s === 'string' && s.trim()) : [];
    } catch {
      return [];
    }
  };

  const saveSearchHistory = (list) => {
    try {
      localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(list.slice(0, MAX_SEARCH_HISTORY)));
    } catch {
      // ignore storage errors
    }
  };

  const addSearchHistory = (keyword) => {
    const trimmed = String(keyword || '').trim();
    if (!trimmed) return getSearchHistory();
    const next = [trimmed, ...getSearchHistory().filter((k) => k !== trimmed)].slice(
      0,
      MAX_SEARCH_HISTORY
    );
    saveSearchHistory(next);
    return next;
  };

  const removeSearchHistory = (keyword) => {
    const next = getSearchHistory().filter((k) => k !== keyword);
    saveSearchHistory(next);
    return next;
  };

  /**
   * 本機資料庫即時搜尋（當 Bangumi 搜尋 API 離線或限流時作為無縫降級）
   */
  const searchLocalDatabase = (keyword, limit = 50) => {
    const q = String(keyword || '').trim().toLowerCase();
    if (!q) return [];

    const matches = [];
    for (const item of allItems) {
      if (item._searchText && item._searchText.includes(q)) {
        matches.push(item);
        if (matches.length >= limit) break;
      }
    }

    matches.sort((a, b) => (b._ts || 0) - (a._ts || 0));
    return matches;
  };

  // ============================================================================
  // Filtering Helper (Media Type, Platform, Hide Watched, Quick Filter)
  // ============================================================================

  const filterEntryList = (
    entries,
    {
      mediaType = 'all',
      mediaTypes = null,
      platform = 'all',
      platforms = null,
      query = '',
      hideWatched = false,
    } = {}
  ) => {
    const q = String(query || '').trim().toLowerCase();
    const typeSet =
      mediaTypes instanceof Set && mediaTypes.size > 0
        ? mediaTypes
        : mediaType && mediaType !== 'all'
          ? new Set([mediaType])
          : null;
    const platformSet =
      platforms instanceof Set && platforms.size > 0
        ? platforms
        : platform && platform !== 'all'
          ? new Set([platform])
          : null;

    return entries.filter(({ item, previewDetails }) => {
      const bgmId = getItemBgmId(item);

      if (hideWatched && bgmId && getWatchStatus(bgmId) === 'watched') {
        return false;
      }

      if (typeSet) {
        const normalized = normalizeMediaType(item.type, previewDetails?.platform);
        if (!typeSet.has(normalized)) return false;
      }

      if (platformSet) {
        const hasSite =
          Array.isArray(item.sites) && item.sites.some((s) => platformSet.has(s.site));
        if (!hasSite) return false;
      }

      if (q) {
        const baseMatch = item._searchText
          ? item._searchText.includes(q)
          : String(item.title || '').toLowerCase().includes(q);
        const previewMatch =
          !baseMatch &&
          previewDetails?.title &&
          String(previewDetails.title).toLowerCase().includes(q);
        if (!baseMatch && !previewMatch) {
          return false;
        }
      }

      return true;
    });
  };

  const WEEKDAY_ORDER = [
    { day: 1, label: '週一' },
    { day: 2, label: '週二' },
    { day: 3, label: '週三' },
    { day: 4, label: '週四' },
    { day: 5, label: '週五' },
    { day: 6, label: '週六' },
    { day: 0, label: '週日' },
    { day: -1, label: '時間未定' },
  ];

  const groupEntriesByWeekday = (entries) => {
    const buckets = new Map(WEEKDAY_ORDER.map(({ day }) => [day, []]));

    for (const entry of entries) {
      const wd = entry?.item?._weekday;
      const key = typeof wd === 'number' && wd >= 0 && wd <= 6 ? wd : -1;
      buckets.get(key).push(entry);
    }

    for (const list of buckets.values()) {
      list.sort((a, b) => {
        const tA = a.item._airTime || '99:99';
        const tB = b.item._airTime || '99:99';
        if (tA !== tB) return tA.localeCompare(tB);
        return (a.item._ts ?? Number.MAX_SAFE_INTEGER) - (b.item._ts ?? Number.MAX_SAFE_INTEGER);
      });
    }

    return WEEKDAY_ORDER.map(({ day, label }) => ({
      day,
      label,
      entries: buckets.get(day),
    })).filter((g) => g.entries.length > 0);
  };

  window.NaniAnime = window.NaniAnime || {};
  window.NaniAnime.store = {
    setDatabase,
    getSiteMeta,
    getAvailableSeasons,
    getSeasonItems,
    getYearQuarterCounts,
    getDbItemByBgmId,
    getYearRange,
    getItemBgmId,
    normalizeMediaType,
    getWatchStatus,
    toggleWatchStatus,
    getWatchlist,
    getWatchlistCounts,
    exportWatchlist,
    importWatchlist,
    getSearchHistory,
    addSearchHistory,
    removeSearchHistory,
    searchLocalDatabase,
    filterEntryList,
    groupEntriesByWeekday,
  };
})();
