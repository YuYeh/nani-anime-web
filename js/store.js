(() => {
  'use strict';

  let siteMeta = {};
  let seasonMap = new Map(); // "YYYY-Q" -> sorted AnimeItem[]
  let yearQuarterCounts = new Map(); // year -> { 1: number, 4: number, 7: number, 10: number }
  let availableSeasons = []; // sorted ascending: [{ year, month }]
  let bgmIdMap = new Map(); // bgmId (string) -> AnimeItem

  const getQuarterFromMonth = (month) => {
    if (month >= 1 && month <= 3) return 1;
    if (month >= 4 && month <= 6) return 4;
    if (month >= 7 && month <= 9) return 7;
    if (month >= 10 && month <= 12) return 10;
    return null;
  };

  const setDatabase = ({ items = [], siteMeta: nextSiteMeta = {} } = {}) => {
    siteMeta = nextSiteMeta ?? {};
    seasonMap = new Map();
    yearQuarterCounts = new Map();
    availableSeasons = [];
    bgmIdMap = new Map();

    const maxYear = new Date().getFullYear() + 2;
    const seasonKeys = new Set();

    for (const item of items) {
      // 建立 bgmId -> item 索引，供搜尋結果補齊繁中官方譯名與串流平台連結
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

    // 每個季度的作品陣列只排序一次，切季時維持 O(1) 存取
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

  window.NaniAnime = window.NaniAnime || {};
  window.NaniAnime.store = {
    setDatabase,
    getSiteMeta,
    getAvailableSeasons,
    getSeasonItems,
    getYearQuarterCounts,
    getDbItemByBgmId,
    getYearRange,
    getQuarterFromMonth,
  };
})();
