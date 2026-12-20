(() => {
  'use strict';

  const {
    clearApiQueue,
    discoverAnimeSubjects,
    fetchSeasonCompleteFromBangumi,
    queueFetchSubjectDetails,
  } = window.NaniAnime.api;
  const {
    closeDetailModal,
    isModalOpen,
    openDetailModal,
    showToast,
    toggleWatchWithToast,
  } = window.NaniAnime.modal;
  const spotlight = window.NaniAnime.spotlight;
  const {
    addSearchHistory,
    exportWatchlist,
    filterEntryList,
    getAvailableSeasons,
    getDbItemByBgmId,
    getItemBgmId,
    getSearchHistory,
    getSeasonItems,
    getSiteMeta,
    getWatchStatus,
    getWatchlist,
    getWatchlistCounts,
    getYearQuarterCounts,
    getYearRange,
    groupEntriesByWeekday,
    importWatchlist,
    removeSearchHistory,
    setDatabase,
  } = window.NaniAnime.store;
  const {
    PLACEHOLDER_IMAGE,
    SEASON_LIST,
    SEASON_NAMES,
    cleanupCorruptCache,
    createStreamingBadgesFragment,
    enrichAnimeItem,
    formatAnimeMeta,
    getCachedSubject,
    getChineseTitle,
    getCurrentYearAndQuarter,
    toTraditional,
  } = window.NaniAnime.utils;

  // ============================================================================
  // Persisted UI Preferences
  // ============================================================================

  const PREF_YEAR_ORDER_KEY = 'nani_year_order';
  const PREF_HIDE_WATCHED_KEY = 'nani_hide_watched';
  const PREF_COMPLETE_CATALOG_KEY = 'nani_complete_catalog';
  const PREF_MOBILE_COLS_KEY = 'nani_mobile_cols';
  const PREF_REGION_KEY = 'nani_regions_v2';
  const PREF_MULTI_SELECT_KEY = 'nani_multi_select';
  const ALL_REGIONS = ['jp', 'cn', 'west'];

  const REGION_LABELS = {
    jp: '日漫',
    cn: '國漫',
    west: '歐美',
    all: '全部地區',
  };

  const loadSavedRegions = () => {
    try {
      const raw = localStorage.getItem(PREF_REGION_KEY);
      if (raw !== null) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          const valid = arr.filter((r) => ALL_REGIONS.includes(r));
          return new Set(valid.length === ALL_REGIONS.length ? [] : valid);
        }
      }
      // 相容舊版單選設定
      const legacy = localStorage.getItem('nani_region');
      if (legacy === 'all') return new Set();
      if (ALL_REGIONS.includes(legacy)) return new Set([legacy]);
    } catch {
      // ignore
    }
    return new Set(['jp']); // 預設日漫
  };

  const readBoolPref = (key, fallback) => {
    try {
      const val = localStorage.getItem(key);
      if (val === 'true') return true;
      if (val === 'false') return false;
      return fallback;
    } catch {
      return fallback;
    }
  };

  const writePref = (key, value) => {
    try {
      localStorage.setItem(key, String(value));
    } catch {
      // ignore storage errors
    }
  };

  // ============================================================================
  // DOM Element References
  // ============================================================================

  const DOM_IDS = [
    'headerSubtitle',
    'stickySeasonBar', 'stickyPrevBtn', 'stickySeasonLabel', 'stickyNextBtn', 'stickyRandomBtn', 'stickyTopBtn',
    'tabBrowseBtn', 'tabDiscoverBtn', 'tabSearchBtn', 'tabWatchlistBtn', 'watchlistCount',
    'paneBrowse', 'paneDiscover', 'paneSearch', 'paneWatchlist',
    'browseControls', 'yearPicker', 'yearPickerBtn', 'yearPickerLabel', 'yearPickerPopover',
    'decadeTabs', 'yearGrid', 'yearOrderToggleBtn', 'monthTabs',
    'prevSeasonBtn', 'nextSeasonBtn', 'currentSeasonBtn',
    'regionPills', 'mediaTypePills', 'platformPills', 'quickFilterInput', 'browseSortSelect',
    'browseViewToggle', 'mobileColsToggleBtn', 'completeCatalogToggle', 'hideWatchedToggle',
    'multiSelectToggle', 'resetBrowseFiltersBtn', 'browseRandomBtn', 'weekdayTabs',
    'discoverTagPills', 'discoverRegion', 'discoverYearRange', 'discoverMinRating',
    'discoverMediaType', 'discoverSort', 'discoverHideWatchedToggle', 'discoverMultiSelectToggle',
    'discoverRandomBtn',
    'searchInput', 'searchClearBtn', 'searchBtn', 'searchHistory',
    'watchlistFilterPills', 'wlCountAll', 'wlCountPlan', 'wlCountWatched',
    'watchlistRandomBtn', 'exportWatchlistBtn', 'importWatchlistBtn', 'importWatchlistFile',
    'animeGrid', 'statusMessage', 'loadMoreWrap', 'loadMoreBtn', 'paginationNav',
    'bottomSeasonNav', 'bottomPrevSeasonBtn', 'backToTopBtn', 'bottomNextSeasonBtn',
    'floatingTopBtn',
  ];
  const dom = Object.fromEntries(DOM_IDS.map((id) => [id, document.getElementById(id)]));

  // ============================================================================
  // View State
  // ============================================================================

  let resolvedTodaySeason = getCurrentYearAndQuarter();
  let currentMode = 'browse'; // 'browse' | 'discover' | 'search' | 'watchlist'
  let currentYear = resolvedTodaySeason.year;
  let currentMonth = resolvedTodaySeason.month;
  let yearOrder = localStorage.getItem(PREF_YEAR_ORDER_KEY) === 'asc' ? 'asc' : 'desc';
  let availableYearsList = [];
  let activeDecadeKey = '';

  // Browse filter, region (multi-select, empty = 全部地區), weekly schedule & complete catalog state
  const browseRegions = loadSavedRegions();
  const browseMediaTypes = new Set(); // 空 Set = 全部類型（支援複選）
  const browsePlatforms = new Set(); // 空 Set = 全部平台（支援複選）
  let browseQuickQuery = '';
  let browseSort = 'date';
  let browseViewMode = 'grid'; // 'grid' | 'weekly'
  let selectedWeekday = 'all'; // 'all' | 0..6 | -1
  let mobileSingleCol = localStorage.getItem(PREF_MOBILE_COLS_KEY) === '1';
  let completeCatalogEnabled = readBoolPref(PREF_COMPLETE_CATALOG_KEY, true);
  let hideWatched = readBoolPref(PREF_HIDE_WATCHED_KEY, false);
  let multiSelectEnabled = readBoolPref(PREF_MULTI_SELECT_KEY, false);

  // Per-season+region merged complete catalog LRU cache (max 15 seasons)
  const PAGE_SIZE = 60;
  const MAX_SEASON_CACHE = 15;
  const completeSeasonCache = new Map();
  let seasonFetchController = null;

  const setSeasonCacheEntry = (key, value) => {
    if (completeSeasonCache.has(key)) {
      completeSeasonCache.delete(key);
    } else if (completeSeasonCache.size >= MAX_SEASON_CACHE) {
      const oldestKey = completeSeasonCache.keys().next().value;
      completeSeasonCache.delete(oldestKey);
    }
    completeSeasonCache.set(key, value);
  };

  // Discover state
  const discoverTags = new Set(); // 空 Set = 不限題材（支援複選）
  let discoverRegion = 'jp';
  let discoverYearRange = '';
  let discoverMinRating = 7.5;
  let discoverMediaType = 'all';
  let discoverSort = 'heat';
  let discoverState = {
    entries: [],
    offset: 0,
    total: 0,
    hasMore: false,
    startPage: 1,
    endPage: 1,
    loaded: false,
  };
  let discoverController = null;

  // Search & Watchlist state
  let lastSearchState = null; // { keyword, results, total, hasMore, startPage, endPage, isLocalFallback }
  let onSearchPageRequestCallback = null;
  let watchlistFilter = 'all';

  // Scroll restoration & gallery list
  const scrollPositions = { browse: 0, discover: 0, search: 0, watchlist: 0 };
  let currentRenderedEntries = [];
  let currentRenderedOpeners = []; // Array<() => void> for modal gallery navigation
  let controlsOutOfView = false;
  let onStateChangeCallback = null;

  // 視窗驅動懶佇列與統一事件委派表
  let cardObserver = null;
  let cardPendingMap = new WeakMap();
  let cardActionMap = new WeakMap();
  const cardRegistry = new Map(); // bgmId -> Set<cardEl>

  const disconnectCardObserver = () => {
    if (cardObserver) {
      cardObserver.disconnect();
      cardObserver = null;
    }
    cardPendingMap = new WeakMap();
    cardActionMap = new WeakMap();
    cardRegistry.clear();
  };

  const ensureCardObserver = () => {
    if (cardObserver) return cardObserver;
    if (typeof IntersectionObserver === 'undefined') return null;

    cardObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const card = entry.target;
          const enqueue = cardPendingMap.get(card);
          if (typeof enqueue === 'function') {
            cardPendingMap.delete(card);
            enqueue(true);
          }
          cardObserver?.unobserve(card);
        });
      },
      { rootMargin: '600px 0px' }
    );

    return cardObserver;
  };

  const observeLazyCard = (card, enqueueFn) => {
    const observer = ensureCardObserver();
    if (!observer) {
      enqueueFn(false);
      return;
    }
    cardPendingMap.set(card, enqueueFn);
    observer.observe(card);
  };

  // ============================================================================
  // State Notification & Utility Helpers
  // ============================================================================

  const setOnStateChange = (fn) => {
    onStateChangeCallback = typeof fn === 'function' ? fn : null;
  };

  const setOnSearchPageRequest = (fn) => {
    onSearchPageRequestCallback = typeof fn === 'function' ? fn : null;
  };

  const getLastSearchState = () => lastSearchState;

  const hidePaginationBar = () => {
    if (dom.loadMoreWrap) dom.loadMoreWrap.hidden = true;
    if (dom.loadMoreBtn) dom.loadMoreBtn.hidden = true;
    if (dom.paginationNav) {
      dom.paginationNav.hidden = true;
      dom.paginationNav.replaceChildren();
    }
  };

  const formatPageRangeLabel = (startPage, endPage, totalPages) => {
    if (totalPages <= 1) return '';
    return startPage === endPage
      ? `第 ${startPage} / ${totalPages} 頁`
      : `第 ${startPage}～${endPage} / ${totalPages} 頁`;
  };

  /**
   * 統一渲染底部「＋ 載入更多 (+60 部)」與「‹ 1 2 3 … › 頁碼跳轉」雙控制列
   */
  const renderPaginationBar = ({
    startPage = 1,
    endPage = 1,
    totalItems = 0,
    hasMore = false,
    loadMoreLabel = '',
    onPageSelect = null,
    showPages = true,
  } = {}) => {
    if (!dom.loadMoreWrap) return;

    const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    const showMoreBtn = Boolean(hasMore);
    const showPageNav = Boolean(showPages && totalPages > 1 && typeof onPageSelect === 'function');

    if (!showMoreBtn && !showPageNav) {
      hidePaginationBar();
      return;
    }

    dom.loadMoreWrap.hidden = false;

    if (dom.loadMoreBtn) {
      dom.loadMoreBtn.hidden = !showMoreBtn;
      if (showMoreBtn) {
        dom.loadMoreBtn.disabled = false;
        dom.loadMoreBtn.textContent = loadMoreLabel || `＋ 載入更多 (+${PAGE_SIZE} 部)`;
      }
    }

    if (dom.paginationNav) {
      if (!showPageNav) {
        dom.paginationNav.hidden = true;
        dom.paginationNav.replaceChildren();
        return;
      }

      const frag = document.createDocumentFragment();
      const makeBtn = (label, targetPage, { disabled = false, active = false, ariaLabel = '' } = {}) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `page-btn${active ? ' active' : ''}`;
        btn.textContent = label;
        btn.disabled = disabled;
        if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
        if (active) btn.setAttribute('aria-current', 'page');
        btn.addEventListener('click', () => {
          if (disabled) return;
          if (targetPage === startPage && targetPage === endPage) return;
          onPageSelect(targetPage);
        });
        return btn;
      };

      frag.appendChild(
        makeBtn('‹ 上一頁', Math.max(1, startPage - 1), {
          disabled: startPage <= 1,
          ariaLabel: '上一頁',
        })
      );

      // 產生精簡頁碼列表（保留首頁、尾頁與目前頁前後各 1 頁）
      const pageNums = new Set([1, totalPages]);
      for (let p = Math.max(1, startPage - 1); p <= Math.min(totalPages, endPage + 1); p++) {
        pageNums.add(p);
      }
      const sortedPages = [...pageNums].sort((a, b) => a - b);

      let prevNum = 0;
      sortedPages.forEach((p) => {
        if (prevNum && p - prevNum > 1) {
          const dots = document.createElement('span');
          dots.className = 'page-ellipsis';
          dots.textContent = '…';
          frag.appendChild(dots);
        }
        const isInRange = p >= startPage && p <= endPage;
        frag.appendChild(makeBtn(String(p), p, { active: isInRange }));
        prevNum = p;
      });

      frag.appendChild(
        makeBtn('下一頁 ›', Math.min(totalPages, endPage + 1), {
          disabled: endPage >= totalPages,
          ariaLabel: '下一頁',
        })
      );

      dom.paginationNav.replaceChildren(frag);
      dom.paginationNav.hidden = false;
    }
  };

  const notifyStateChange = () => {
    if (onStateChangeCallback) {
      onStateChangeCallback({
        mode: currentMode,
        year: currentYear,
        month: currentMonth,
        keyword: lastSearchState?.keyword || '',
      });
    }
  };

  const setStatusMessage = (text) => {
    dom.statusMessage.textContent = text;
  };

  const getCurrentMode = () => currentMode;

  const syncWatchlistCounters = () => {
    const counts = getWatchlistCounts();
    if (dom.watchlistCount) dom.watchlistCount.textContent = String(counts.all);
    if (dom.wlCountAll) dom.wlCountAll.textContent = String(counts.all);
    if (dom.wlCountPlan) dom.wlCountPlan.textContent = String(counts.plan);
    if (dom.wlCountWatched) dom.wlCountWatched.textContent = String(counts.watched);
  };

  const syncResetBrowseFiltersBtn = () => {
    if (!dom.resetBrowseFiltersBtn) return;
    const hasActiveFilter =
      browseMediaTypes.size > 0 ||
      browsePlatforms.size > 0 ||
      browseQuickQuery.trim() !== '' ||
      hideWatched;
    dom.resetBrowseFiltersBtn.hidden = !hasActiveFilter;
  };

  const setToggleState = (btn, active, label = null) => {
    if (!btn) return;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
    if (label !== null) btn.textContent = label;
  };

  const syncHideWatchedButtons = () => {
    setToggleState(dom.hideWatchedToggle, hideWatched);
    setToggleState(dom.discoverHideWatchedToggle, hideWatched);
    syncResetBrowseFiltersBtn();
  };

  const syncMultiSelectToggles = () => {
    [dom.multiSelectToggle, dom.discoverMultiSelectToggle].forEach((input) => {
      if (!input) return;
      input.checked = multiSelectEnabled;
      input.closest('.toggle-chip')?.classList.toggle('active', multiSelectEnabled);
    });
  };

  const syncCompleteCatalogButton = () => setToggleState(dom.completeCatalogToggle, completeCatalogEnabled);

  const syncYearOrderButton = () => {
    if (dom.yearOrderToggleBtn) {
      dom.yearOrderToggleBtn.textContent = yearOrder === 'asc' ? '↑ 舊→新' : '↓ 新→舊';
    }
  };

  const syncBrowseViewButton = () => {
    const isWeekly = browseViewMode === 'weekly';
    setToggleState(dom.browseViewToggle, isWeekly, isWeekly ? '⊞ 網格總覽' : '📆 週曆視角');
    if (dom.weekdayTabs) dom.weekdayTabs.hidden = !isWeekly;
  };

  const syncMobileColsButton = () => {
    dom.animeGrid?.classList.toggle('single-col', mobileSingleCol);
    setToggleState(dom.mobileColsToggleBtn, mobileSingleCol, mobileSingleCol ? '⊞ 切換雙欄' : '▭ 單欄大圖');
  };

  const updateStickySeasonBar = () => {
    if (!dom.stickySeasonBar) return;
    const shouldShow = currentMode === 'browse' && controlsOutOfView && currentRenderedOpeners.length > 0;
    dom.stickySeasonBar.hidden = !shouldShow;
    if (shouldShow && dom.stickySeasonLabel) {
      dom.stickySeasonLabel.textContent = `${currentYear} ${SEASON_NAMES[currentMonth] ?? ''} (${currentRenderedOpeners.length})`;
    }
  };

  let floatingTopVisible = false;
  let scrollRafPending = false;

  const updateFloatingTopButton = () => {
    scrollRafPending = false;
    if (!dom.floatingTopBtn) return;
    const shouldShow = window.scrollY >= 420;
    if (shouldShow === floatingTopVisible) return;
    floatingTopVisible = shouldShow;
    dom.floatingTopBtn.hidden = !shouldShow;
  };

  const onWindowScroll = () => {
    if (scrollRafPending) return;
    scrollRafPending = true;
    requestAnimationFrame(updateFloatingTopButton);
  };

  const initScrollObservers = () => {
    if (typeof IntersectionObserver !== 'undefined' && dom.browseControls) {
      const ctrlObserver = new IntersectionObserver(
        (entries) => {
          controlsOutOfView = !entries[0].isIntersecting;
          updateStickySeasonBar();
        },
        { threshold: 0 }
      );
      ctrlObserver.observe(dom.browseControls);
    }

    window.addEventListener('scroll', onWindowScroll, { passive: true });
    updateFloatingTopButton();
  };

  // ============================================================================
  // Navigation, Year Select (Asc/Desc + Decade Grouping) & Season Steppers
  // ============================================================================

  const resolveDefaultSeason = (seasons) => {
    const today = getCurrentYearAndQuarter();
    if (seasons.length === 0) return today;

    const todayCode = today.year * 100 + today.month;
    const exact = seasons.find((s) => s.year === today.year && s.month === today.month);
    if (exact) return exact;

    for (let i = seasons.length - 1; i >= 0; i--) {
      if (seasons[i].year * 100 + seasons[i].month <= todayCode) {
        return seasons[i];
      }
    }
    return seasons[seasons.length - 1];
  };

  const getAdjacentSeasons = (year, month) => {
    const seasons = getAvailableSeasons();
    if (seasons.length === 0) return { prev: null, next: null };

    const targetCode = year * 100 + month;
    const exactIdx = seasons.findIndex((s) => s.year === year && s.month === month);

    if (exactIdx !== -1) {
      return {
        prev: exactIdx > 0 ? seasons[exactIdx - 1] : null,
        next: exactIdx < seasons.length - 1 ? seasons[exactIdx + 1] : null,
      };
    }

    let prev = null;
    let next = null;
    for (const s of seasons) {
      const code = s.year * 100 + s.month;
      if (code < targetCode) prev = s;
      else if (code > targetCode) {
        next = s;
        break;
      }
    }
    return { prev, next };
  };

  const formatSeasonShort = (season) => `${season.year} ${SEASON_NAMES[season.month]}`;

  const updateSeasonStepButtons = (hasItems = false) => {
    const seasons = getAvailableSeasons();
    const { prev, next } = getAdjacentSeasons(currentYear, currentMonth);
    const isAtToday =
      currentYear === resolvedTodaySeason.year && currentMonth === resolvedTodaySeason.month;

    dom.prevSeasonBtn.disabled = !prev;
    dom.prevSeasonBtn.title = prev ? `切換至 ${formatSeasonShort(prev)}` : '已是資料庫最早一季';

    dom.nextSeasonBtn.disabled = !next;
    dom.nextSeasonBtn.title = next ? `切換至 ${formatSeasonShort(next)}` : '已是資料庫最新一季';

    dom.currentSeasonBtn.disabled = isAtToday || seasons.length === 0;
    dom.currentSeasonBtn.title = isAtToday
      ? '目前已位於本季'
      : `回到 ${formatSeasonShort(resolvedTodaySeason)}`;

    dom.bottomPrevSeasonBtn.disabled = !prev;
    dom.bottomPrevSeasonBtn.textContent = prev
      ? `◀ 上一季 (${formatSeasonShort(prev)})`
      : '◀ 上一季';

    dom.bottomNextSeasonBtn.disabled = !next;
    dom.bottomNextSeasonBtn.textContent = next
      ? `下一季 (${formatSeasonShort(next)}) ▶`
      : '下一季 ▶';

    if (dom.stickyPrevBtn) dom.stickyPrevBtn.disabled = !prev;
    if (dom.stickyNextBtn) dom.stickyNextBtn.disabled = !next;

    dom.bottomSeasonNav.hidden = !(currentMode === 'browse' && hasItems);
    updateStickySeasonBar();
  };

  const syncMonthButtonsActive = () => {
    dom.monthTabs.querySelectorAll('.month-btn').forEach((btn) => {
      const m = Number(btn.dataset.month);
      const isActive = m === currentMonth;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    });
  };

  const getDecadeKey = (year) => {
    const decade = Math.floor(Number(year) / 10) * 10;
    return decade >= 1970 ? `${decade}s` : '更早';
  };

  const syncYearPickerLabel = () => {
    if (dom.yearPickerLabel) {
      dom.yearPickerLabel.textContent = `${currentYear} 年`;
    }
  };

  const isYearPickerOpen = () => Boolean(dom.yearPickerPopover && !dom.yearPickerPopover.hidden);

  const closeYearPicker = () => {
    if (!dom.yearPickerPopover || dom.yearPickerPopover.hidden) return;
    dom.yearPickerPopover.hidden = true;
    dom.yearPickerBtn?.setAttribute('aria-expanded', 'false');
  };

  const getGroupedYearsByDecade = () => {
    const sorted = [...availableYearsList].sort((a, b) => (yearOrder === 'asc' ? a - b : b - a));
    const map = new Map();
    for (const y of sorted) {
      const key = getDecadeKey(y);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(y);
    }
    return map;
  };

  const renderYearPickerContent = () => {
    if (!dom.decadeTabs || !dom.yearGrid) return;
    const groups = getGroupedYearsByDecade();
    const keys = [...groups.keys()];
    if (keys.length === 0) return;

    if (!activeDecadeKey || !groups.has(activeDecadeKey)) {
      activeDecadeKey = groups.has(getDecadeKey(currentYear)) ? getDecadeKey(currentYear) : keys[0];
    }

    const tabFrag = document.createDocumentFragment();
    keys.forEach((key) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `decade-btn${key === activeDecadeKey ? ' active' : ''}`;
      btn.dataset.decade = key;
      btn.textContent = key;
      tabFrag.appendChild(btn);
    });
    dom.decadeTabs.replaceChildren(tabFrag);

    const gridFrag = document.createDocumentFragment();
    const years = groups.get(activeDecadeKey) ?? [];
    years.forEach((y) => {
      const counts = getYearQuarterCounts(y);
      const totalInYear = counts[1] + counts[4] + counts[7] + counts[10];

      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = `year-cell${y === currentYear ? ' active' : ''}`;
      cell.dataset.year = String(y);

      const numSpan = document.createElement('span');
      numSpan.className = 'year-cell-num';
      numSpan.textContent = String(y);

      const countSpan = document.createElement('span');
      countSpan.className = 'year-cell-count';
      countSpan.textContent = totalInYear > 0 ? `${totalInYear} 部` : '--';

      cell.append(numSpan, countSpan);
      gridFrag.appendChild(cell);
    });
    dom.yearGrid.replaceChildren(gridFrag);
  };

  const openYearPicker = () => {
    if (!dom.yearPickerPopover) return;
    activeDecadeKey = getDecadeKey(currentYear);
    renderYearPickerContent();
    dom.yearPickerPopover.hidden = false;
    dom.yearPickerBtn?.setAttribute('aria-expanded', 'true');
  };

  const toggleYearPicker = () => {
    if (isYearPickerOpen()) closeYearPicker();
    else openYearPicker();
  };

  const initYearSelect = () => {
    const maxYear = new Date().getFullYear() + 1;
    availableYearsList = [];
    for (let y = maxYear; y >= 1970; y--) availableYearsList.push(y);
    syncYearPickerLabel();
    syncYearOrderButton();
  };

  const rebuildYearSelect = () => {
    const seasons = getAvailableSeasons();
    const uniqueYears = [...new Set(seasons.map((s) => s.year))];
    if (uniqueYears.length === 0) return;

    availableYearsList = uniqueYears;
    if (!uniqueYears.includes(currentYear)) {
      currentYear = Math.max(...uniqueYears);
    }
    syncYearPickerLabel();
    if (isYearPickerOpen()) renderYearPickerContent();
  };

  const toggleYearOrder = () => {
    yearOrder = yearOrder === 'desc' ? 'asc' : 'desc';
    writePref(PREF_YEAR_ORDER_KEY, yearOrder);
    syncYearOrderButton();
    if (isYearPickerOpen()) renderYearPickerContent();
    showToast(yearOrder === 'asc' ? '年份已切換為順序（舊 → 新）' : '年份已切換為倒序（新 → 舊）');
  };

  const initMonthTabs = () => {
    const fragment = document.createDocumentFragment();
    SEASON_LIST.forEach(({ month, label }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `month-btn${month === currentMonth ? ' active' : ''}`;
      btn.dataset.month = String(month);
      btn.setAttribute('aria-pressed', String(month === currentMonth));

      const labelSpan = document.createElement('span');
      labelSpan.textContent = label;
      const countSpan = document.createElement('span');
      countSpan.className = 'month-count';
      btn.append(labelSpan, countSpan);

      btn.addEventListener('click', () => {
        if (btn.classList.contains('disabled') || currentMonth === month) return;
        currentMonth = month;
        syncMonthButtonsActive();
        renderBrowseResults();
        notifyStateChange();
      });

      fragment.appendChild(btn);
    });
    dom.monthTabs.replaceChildren(fragment);
  };

  const updateMonthStatuses = () => {
    const quarterCounts = getYearQuarterCounts(currentYear);

    dom.monthTabs.querySelectorAll('.month-btn').forEach((btn) => {
      const q = Number(btn.dataset.month);
      const count = quarterCounts[q] ?? 0;
      const isEmpty = count === 0 && !completeCatalogEnabled;
      btn.classList.toggle('disabled', isEmpty);
      btn.disabled = isEmpty;

      const countSpan = btn.querySelector('.month-count');
      if (countSpan) {
        countSpan.textContent = count > 0 ? String(count) : '';
      }
    });
  };

  const getActiveRegionKeys = () => {
    if (browseRegions.size === 0 || browseRegions.size >= ALL_REGIONS.length) {
      return ['all'];
    }
    return ALL_REGIONS.filter((r) => browseRegions.has(r));
  };

  const getActiveRegionLabel = () => {
    const keys = getActiveRegionKeys();
    if (keys.length === 1 && keys[0] === 'all') return REGION_LABELS.all;
    return keys.map((k) => REGION_LABELS[k]).join(' + ');
  };

  const syncRegionPills = () => {
    dom.regionPills?.querySelectorAll('.filter-pill').forEach((btn) => {
      const val = btn.dataset.region;
      const isActive = val === 'all' ? browseRegions.size === 0 : browseRegions.has(val);
      btn.classList.toggle('active', isActive);
    });
  };

  const initUI = () => {
    cleanupCorruptCache();
    const initialSeason = getCurrentYearAndQuarter();
    resolvedTodaySeason = initialSeason;
    currentYear = initialSeason.year;
    currentMonth = initialSeason.month;

    initYearSelect();
    initMonthTabs();
    syncRegionPills();
    syncWatchlistCounters();
    syncHideWatchedButtons();
    syncMultiSelectToggles();
    syncCompleteCatalogButton();
    syncBrowseViewButton();
    syncMobileColsButton();
    renderSearchHistory();
    updateSeasonStepButtons(false);
    initScrollObservers();
  };

  const setAnimeDatabase = (dbPayload, { preserveSelection = false, initialSeasonOverride = null } = {}) => {
    setDatabase(dbPayload);
    const seasons = getAvailableSeasons();
    const range = getYearRange();

    if (range && dom.headerSubtitle) {
      dom.headerSubtitle.textContent = `${range.minYear} ~ ${range.maxYear} 歷年新番與完整動畫瀏覽（Bangumi API）`;
    }

    if (seasons.length > 0) {
      resolvedTodaySeason = resolveDefaultSeason(seasons);
      if (initialSeasonOverride) {
        currentYear = initialSeasonOverride.year;
        currentMonth = initialSeasonOverride.month;
      } else if (!preserveSelection) {
        currentYear = resolvedTodaySeason.year;
        currentMonth = resolvedTodaySeason.month;
      }
    }

    rebuildYearSelect();
    updateMonthStatuses();
    syncMonthButtonsActive();

    if (currentMode === 'browse') {
      renderBrowseResults();
    }
  };

  const applySeasonChange = (year, month, { silent = false, scrollToTop = false, rebuildPicker = false } = {}) => {
    currentYear = Number(year);
    currentMonth = Number(month);
    if (rebuildPicker) rebuildYearSelect();
    else syncYearPickerLabel();
    updateMonthStatuses();
    syncMonthButtonsActive();
    if (currentMode === 'browse') renderBrowseResults();
    if (!silent) notifyStateChange();
    if (scrollToTop) window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const selectSeason = (year, month, { silent = false } = {}) => {
    const q = [1, 4, 7, 10].includes(Number(month)) ? Number(month) : 1;
    applySeasonChange(year, q, { silent, rebuildPicker: true });
  };

  const handleYearChange = (newYear) => {
    currentYear = Number(newYear);
    syncYearPickerLabel();
    updateMonthStatuses();

    const activeBtn = dom.monthTabs.querySelector('.month-btn.active');
    if (!activeBtn || activeBtn.classList.contains('disabled')) {
      const firstAvailableBtn = dom.monthTabs.querySelector('.month-btn:not(.disabled)');
      if (firstAvailableBtn) {
        currentMonth = Number(firstAvailableBtn.dataset.month);
      }
    }

    syncMonthButtonsActive();
    renderBrowseResults();
    notifyStateChange();
  };

  const stepSeason = (direction, { scrollToTop = false } = {}) => {
    const { prev, next } = getAdjacentSeasons(currentYear, currentMonth);
    const target = direction < 0 ? prev : next;
    if (target) applySeasonChange(target.year, target.month, { scrollToTop });
  };

  const goToCurrentSeason = ({ scrollToTop = false } = {}) => {
    if (getAvailableSeasons().length === 0) return;
    applySeasonChange(resolvedTodaySeason.year, resolvedTodaySeason.month, { scrollToTop });
  };

  // ============================================================================
  // Skeleton Grid & Search History UI
  // ============================================================================

  const renderSkeletonGrid = (count = 8) => {
    clearApiQueue();
    disconnectCardObserver();
    currentRenderedOpeners = [];
    dom.bottomSeasonNav.hidden = true;
    dom.loadMoreWrap.hidden = true;
    updateStickySeasonBar();

    const fragment = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const card = document.createElement('div');
      card.className = 'anime-card skeleton-card';
      card.setAttribute('aria-hidden', 'true');

      const img = document.createElement('div');
      img.className = 'image-wrapper skeleton';

      const info = document.createElement('div');
      info.className = 'anime-info';

      const lineTitle = document.createElement('div');
      lineTitle.className = 'skeleton-line title skeleton';
      const lineMeta = document.createElement('div');
      lineMeta.className = 'skeleton-line meta skeleton';
      const lineSum1 = document.createElement('div');
      lineSum1.className = 'skeleton-line skeleton';
      const lineSum2 = document.createElement('div');
      lineSum2.className = 'skeleton-line short skeleton';

      info.append(lineTitle, lineMeta, lineSum1, lineSum2);
      card.append(img, info);
      fragment.appendChild(card);
    }

    dom.animeGrid.replaceChildren(fragment);
  };

  const renderSearchHistory = (onSelectKeyword = null) => {
    if (!dom.searchHistory) return;
    const historyList = getSearchHistory();
    if (historyList.length === 0) {
      dom.searchHistory.replaceChildren();
      dom.searchHistory.hidden = true;
      return;
    }

    const fragment = document.createDocumentFragment();
    historyList.forEach((term) => {
      const chip = document.createElement('span');
      chip.className = 'history-chip';

      const termBtn = document.createElement('button');
      termBtn.type = 'button';
      termBtn.className = 'history-term-btn';
      termBtn.textContent = term;
      termBtn.addEventListener('click', () => {
        dom.searchInput.value = term;
        syncSearchClearBtn();
        if (typeof onSelectKeyword === 'function') {
          onSelectKeyword(term);
        } else {
          dom.searchBtn.click();
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'history-del-btn';
      delBtn.setAttribute('aria-label', `刪除搜尋紀錄「${term}」`);
      delBtn.textContent = '×';
      delBtn.addEventListener('click', () => {
        removeSearchHistory(term);
        renderSearchHistory(onSelectKeyword);
      });

      chip.append(termBtn, delBtn);
      fragment.appendChild(chip);
    });

    dom.searchHistory.replaceChildren(fragment);
    dom.searchHistory.hidden = false;
  };

  const syncSearchClearBtn = () => {
    if (!dom.searchClearBtn || !dom.searchInput) return;
    dom.searchClearBtn.hidden = dom.searchInput.value.length === 0;
  };

  // ============================================================================
  // Card Creation (Watch Status Buttons, Rating Badges & Gallery Hook)
  // ============================================================================

  const syncCardWatchVisual = (card, bgmId) => {
    if (!card || !bgmId) return;
    const status = getWatchStatus(bgmId);
    const isPlan = status === 'plan';
    const isWatched = status === 'watched';

    card.classList.toggle('is-watched', isWatched);

    const planBtn = card.querySelector('.js-plan-btn');
    if (planBtn) {
      planBtn.classList.toggle('active-plan', isPlan);
      planBtn.setAttribute('aria-pressed', String(isPlan));
      planBtn.textContent = isPlan ? '★' : '☆';
      planBtn.title = isPlan ? '取消想看' : '加入想看';
    }

    const watchedBtn = card.querySelector('.js-watched-btn');
    if (watchedBtn) {
      watchedBtn.classList.toggle('active-watched', isWatched);
      watchedBtn.setAttribute('aria-pressed', String(isWatched));
      watchedBtn.title = isWatched ? '取消已看過' : '標記已看過';
    }
  };

  const captureScrollAnchor = (excludeBgmId = null) => {
    const cards = dom.animeGrid?.querySelectorAll('.anime-card:not(.skeleton-card)');
    if (!cards || cards.length === 0) return null;

    let bestCard = null;
    for (const card of cards) {
      const id = card.dataset.bgmId;
      if (!id || (excludeBgmId && id === String(excludeBgmId))) continue;
      const rect = card.getBoundingClientRect();
      if (rect.bottom > 60 && rect.top < window.innerHeight) {
        bestCard = { id, top: rect.top };
        break;
      }
    }
    return bestCard;
  };

  const restoreScrollAnchor = (anchor) => {
    if (!anchor?.id) return;
    const cards = cardRegistry.get(anchor.id);
    if (!cards || cards.size === 0) return;
    const cardEl = cards.values().next().value;
    if (!cardEl || !cardEl.isConnected) return;
    const newTop = cardEl.getBoundingClientRect().top;
    const delta = newTop - anchor.top;
    if (Math.abs(delta) > 2) {
      window.scrollBy({ top: delta, behavior: 'instant' });
    }
  };

  /**
   * 僅原地移除單張卡片（不重繪整頁網格），避免 content-visibility 重算與畫面跳動
   */
  const removeCardInPlace = (bgmId) => {
    const key = String(bgmId || '');
    const cards = cardRegistry.get(key);
    if (!cards || cards.size === 0) return false;

    const anchor = captureScrollAnchor(key);

    cards.forEach((cardEl) => {
      if (cardObserver) cardObserver.unobserve(cardEl);
      const weekdaySection = cardEl.closest('.weekday-section');
      cardEl.remove();

      if (weekdaySection) {
        const remaining = weekdaySection.querySelectorAll('.anime-card').length;
        if (remaining === 0) {
          weekdaySection.remove();
        } else {
          const countEl = weekdaySection.querySelector('.weekday-count');
          if (countEl) countEl.textContent = `共 ${remaining} 部`;
        }
      }
    });
    cardRegistry.delete(key);

    for (let i = currentRenderedEntries.length - 1; i >= 0; i--) {
      if (getItemBgmId(currentRenderedEntries[i]?.item) === key) {
        currentRenderedEntries.splice(i, 1);
        currentRenderedOpeners.splice(i, 1);
      }
    }

    if (currentRenderedEntries.length === 0) {
      if (currentMode === 'watchlist') renderWatchlistResults();
      else if (currentMode === 'browse') renderBrowseGridFromMemory();
      else if (currentMode === 'discover') renderDiscoverGrid();
      return true;
    }

    // 同步更新狀態列顯示數量（不觸碰其餘卡片 DOM）
    if (currentMode === 'watchlist') {
      const filterName =
        watchlistFilter === 'plan'
          ? '⭐ 想看清單'
          : watchlistFilter === 'watched'
            ? '✅ 已看過紀錄'
            : '全部追番紀錄';
      setStatusMessage(`${filterName}：共 ${currentRenderedEntries.length} 部動畫`);
    } else if (currentMode === 'discover') {
      const totalPages = Math.max(1, Math.ceil((discoverState.total || 0) / PAGE_SIZE));
      const pageLabel = formatPageRangeLabel(discoverState.startPage, discoverState.endPage, totalPages);
      const pageHint = pageLabel ? ` · ${pageLabel}` : '';
      const regionText = REGION_LABELS[discoverRegion] ?? '日漫';
      const tagText =
        discoverTags.size > 0
          ? `題材「${[...discoverTags].map((t) => toTraditional(t)).join(' + ')}」`
          : '全題材';
      setStatusMessage(
        `✨ 找番探索（${regionText} · ${tagText}）：共找到 ${discoverState.total.toLocaleString()} 部，目前顯示 ${currentRenderedEntries.length} 部${pageHint}`
      );
    } else if (currentMode === 'browse') {
      const activeKeys = getActiveRegionKeys();
      const seasonName = SEASON_NAMES[currentMonth] ?? '';
      const regionLabel = getActiveRegionLabel();
      const rawMerged = getMergedSeasonEntries(currentYear, currentMonth);
      const singleCache =
        activeKeys.length === 1
          ? completeSeasonCache.get(getSeasonCacheKey(currentYear, currentMonth, activeKeys[0]))
          : null;
      const totalPages = singleCache ? Math.max(1, Math.ceil((singleCache.total || 0) / PAGE_SIZE)) : 1;
      const pageLabel = singleCache
        ? formatPageRangeLabel(singleCache.startPage ?? 1, singleCache.endPage ?? 1, totalPages)
        : '';
      const pageHint = pageLabel ? ` · ${pageLabel}` : '';
      const totalHint =
        singleCache && (singleCache.total || 0) > rawMerged.length
          ? `（Bangumi 該季${regionLabel}共 ${singleCache.total} 部）`
          : '';
      const filterNote =
        currentRenderedEntries.length !== rawMerged.length
          ? `，篩選後顯示 ${currentRenderedEntries.length} 部`
          : '';
      setStatusMessage(
        `${currentYear} 年 ${seasonName}季（${regionLabel}）：目前顯示 ${rawMerged.length} 部${filterNote}${pageHint}${totalHint}`
      );
    }

    restoreScrollAnchor(anchor);
    return true;
  };

  const handleGlobalWatchChange = (bgmId, nextStatus) => {
    syncWatchlistCounters();

    const cards = cardRegistry.get(String(bgmId));
    if (cards) {
      cards.forEach((card) => syncCardWatchVisual(card, bgmId));
    }

    spotlight.syncIfMatches(bgmId);

    // 原地移除單張卡片（不重建整頁 DOM），確保隱藏已看過與追番清單操作時畫面完全不跑位
    if (currentMode === 'watchlist') {
      const shouldRemove =
        !nextStatus || (watchlistFilter !== 'all' && nextStatus !== watchlistFilter);
      if (shouldRemove) {
        removeCardInPlace(bgmId);
      }
    } else if (hideWatched && nextStatus === 'watched') {
      if (currentMode === 'browse' || currentMode === 'discover') {
        removeCardInPlace(bgmId);
      }
    }
  };

  const applyImageToCard = (img, imgWrapper, src) => {
    const targetSrc = src || PLACEHOLDER_IMAGE;

    const markLoaded = () => {
      img.classList.add('loaded');
      imgWrapper.classList.remove('skeleton');
    };

    img.src = targetSrc;
    // 若已命中瀏覽器記憶體快取直接標記完成，免掛多餘監聽器
    if (img.complete && img.naturalWidth > 0) {
      markLoaded();
      return;
    }

    img.addEventListener('load', markLoaded, { once: true });
    img.addEventListener(
      'error',
      () => {
        if (img.src !== PLACEHOLDER_IMAGE) {
          img.src = PLACEHOLDER_IMAGE;
        } else {
          markLoaded();
        }
      },
      { once: true }
    );
  };

  const formatCardMeta = (dateStr, data, item) =>
    formatAnimeMeta(dateStr, data, item, {
      showAirTime: currentMode === 'browse' && browseViewMode === 'weekly',
    });

  const createAnimeCard = (item, initialDetails = null, galleryIndex = -1, { deferNetwork = false } = {}) => {
    const card = document.createElement('div');
    card.className = 'anime-card';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');

    const hasOfficialHant = Boolean(item.titleTranslate?.['zh-Hant']?.[0]);
    const title = getChineseTitle(item);
    const originalTitle = item.title && item.title !== title ? item.title : '';
    const dateStr = item._dateStr ?? (item.begin ? item.begin.slice(0, 10) : '不詳');
    const bgmId = getItemBgmId(item);

    if (bgmId) card.dataset.bgmId = bgmId;
    card.setAttribute('aria-label', `查看「${title}」詳細資訊`);

    // Image wrapper + watch status buttons + rating badge
    const imgWrapper = document.createElement('div');
    imgWrapper.className = 'image-wrapper skeleton';

    if (bgmId) {
      const actionsWrap = document.createElement('div');
      actionsWrap.className = 'card-status-actions';

      const planBtn = document.createElement('button');
      planBtn.type = 'button';
      planBtn.className = 'card-action-btn js-plan-btn';
      planBtn.textContent = '☆';
      planBtn.setAttribute('aria-label', `加入想看「${title}」`);

      const watchedBtn = document.createElement('button');
      watchedBtn.type = 'button';
      watchedBtn.className = 'card-action-btn js-watched-btn';
      watchedBtn.textContent = '✓';
      watchedBtn.setAttribute('aria-label', `標記已看過「${title}」`);

      actionsWrap.append(planBtn, watchedBtn);
      imgWrapper.appendChild(actionsWrap);

      if (!cardRegistry.has(bgmId)) cardRegistry.set(bgmId, new Set());
      cardRegistry.get(bgmId).add(card);
    }

    const ratingBadge = document.createElement('span');
    ratingBadge.className = 'rating-badge';
    ratingBadge.hidden = true;

    const img = document.createElement('img');
    img.alt = title;
    img.decoding = 'async';
    if (galleryIndex >= 0 && galleryIndex < 8) {
      img.loading = 'eager';
      img.fetchPriority = 'high';
    } else {
      img.loading = 'lazy';
    }
    imgWrapper.append(ratingBadge, img);

    // Info container
    const infoEl = document.createElement('div');
    infoEl.className = 'anime-info';

    const titleEl = document.createElement('h3');
    titleEl.className = 'anime-title';
    titleEl.textContent = title;
    titleEl.dataset.rawTitle =
      item.titleTranslate?.['zh-Hant']?.[0] ?? item.titleTranslate?.['zh-Hans']?.[0] ?? item.title ?? '';

    const metaEl = document.createElement('div');
    metaEl.className = 'anime-meta';
    metaEl.textContent = formatCardMeta(dateStr, initialDetails, item);

    const summaryEl = document.createElement('p');
    summaryEl.className = 'anime-summary';
    summaryEl.textContent = '正在載入簡介...';

    infoEl.append(titleEl, metaEl, summaryEl);

    const badgeFrag = createStreamingBadgesFragment(item.sites, getSiteMeta());
    if (badgeFrag) {
      const linksContainer = document.createElement('div');
      linksContainer.className = 'anime-links';
      linksContainer.appendChild(badgeFrag);
      infoEl.appendChild(linksContainer);
    }

    card.append(imgWrapper, infoEl);
    if (bgmId) syncCardWatchVisual(card, bgmId);

    let latestDetails = initialDetails;

    const openCardModal = (isGalleryStep = false) => {
      const currentTitle = titleEl.textContent || title;
      const loadedSrc = img.classList.contains('loaded') ? img.currentSrc || img.src : '';
      const liveIndex = currentRenderedOpeners.indexOf(openCardModal);
      const gallery =
        liveIndex >= 0 && currentRenderedOpeners.length > 1
          ? {
              index: liveIndex,
              total: currentRenderedOpeners.length,
              onNavigate: (nextIdx) => {
                const fn = currentRenderedOpeners[nextIdx];
                if (typeof fn === 'function') fn(true);
              },
            }
          : null;

      openDetailModal({
        bgmId,
        title: currentTitle,
        originalTitle,
        fallbackDate: dateStr,
        type: item.type || '',
        fallbackDetails: latestDetails,
        fallbackImageSrc: loadedSrc,
        sites: item.sites,
        triggerElement: card,
        gallery,
        onWatchChange: handleGlobalWatchChange,
        onTagClick: jumpToDiscoverWithTag,
        isGalleryStep,
      });
    };

    if (galleryIndex >= 0) {
      currentRenderedOpeners[galleryIndex] = openCardModal;
    }

    // 註冊至統一事件委派表（避免每張卡綁 4 個獨立監聽器）
    cardActionMap.set(card, {
      openModal: () => openCardModal(false),
      onQuickStatus: (targetStatus) => {
        if (!bgmId) return;
        const currentTitle = titleEl.textContent || title;
        const next = toggleWatchWithToast(
          {
            bgmId,
            title: currentTitle,
            originalTitle,
            begin: dateStr !== '不詳' ? dateStr : '',
            type: item.type || '',
            sites: item.sites,
          },
          targetStatus
        );
        handleGlobalWatchChange(bgmId, next);
      },
    });

    const applyDetails = (data) => {
      if (data) {
        latestDetails = data;

        if (!hasOfficialHant && data.title) {
          const nextTitle = toTraditional(data.title);
          titleEl.textContent = nextTitle;
          titleEl.dataset.rawTitle = data.title;
          img.alt = nextTitle;
          card.setAttribute('aria-label', `查看「${nextTitle}」詳細資訊`);
        }

        applyImageToCard(img, imgWrapper, data.image);
        metaEl.textContent = formatCardMeta(dateStr, data, item);

        if (typeof data.rating === 'number' && data.rating > 0) {
          ratingBadge.textContent = `★ ${data.rating.toFixed(1)}`;
          ratingBadge.hidden = false;
        } else {
          ratingBadge.hidden = true;
        }

        if (data.summary) {
          summaryEl.textContent = data.summary;
        } else if (data.needsTranslation) {
          summaryEl.textContent = '正在取得中文簡介...';
        } else {
          summaryEl.textContent = '目前暫無簡介資訊。';
        }
      } else {
        applyImageToCard(img, imgWrapper, PLACEHOLDER_IMAGE);
        summaryEl.textContent = '無法取得詳細資料。';
      }
    };

    if (!bgmId) {
      applyImageToCard(img, imgWrapper, PLACEHOLDER_IMAGE);
      summaryEl.textContent = '此動畫未關聯 Bangumi ID，無法取得簡介。';
      return card;
    }

    if (initialDetails) {
      applyDetails(initialDetails);
      if (initialDetails.needsTranslation && !deferNetwork) {
        observeLazyCard(card, (highPriority) =>
          queueFetchSubjectDetails(
            bgmId,
            (data) => {
              if (data) {
                latestDetails = data;
                summaryEl.textContent = data.summary || '目前暫無簡介資訊。';
              }
            },
            {
              existingData: initialDetails,
              highPriority,
              zhTitle: title,
              originalTitle,
            }
          )
        );
      }
      return card;
    }

    const cached = getCachedSubject(bgmId);
    if (cached && !cached.needsTranslation) {
      applyDetails(cached);
      return card;
    }

    // 若完整片單批次請求正在進行中，暫緩發送重複的單筆詳情 API 請求
    if (deferNetwork) {
      return card;
    }

    observeLazyCard(card, (highPriority) =>
      queueFetchSubjectDetails(
        bgmId,
        (data) => {
          applyDetails(data);
        },
        { highPriority, zhTitle: title, originalTitle }
      )
    );

    return card;
  };

  const refreshTitlesAfterOpenCC = () => {
    dom.animeGrid.querySelectorAll('.anime-title').forEach((el) => {
      if (el.dataset.rawTitle) {
        const converted = toTraditional(el.dataset.rawTitle);
        if (converted) el.textContent = converted;
      }
    });
    dom.animeGrid.querySelectorAll('.anime-summary').forEach((el) => {
      const text = el.textContent;
      if (text && text !== '正在載入簡介...' && text !== '正在取得中文簡介...') {
        el.textContent = toTraditional(text);
      }
    });
  };

  // ============================================================================
  // Browse Mode: Complete Catalog Merge, Filtering, Sorting & Random Pick
  // ============================================================================

  const getSeasonCacheKey = (year, month, regionKey) => `${year}-${month}-${regionKey}`;

  const getMergedSeasonEntries = (year, month) => {
    const activeKeys = getActiveRegionKeys();
    const includesJp = activeKeys.includes('all') || activeKeys.includes('jp');
    const includesNonJp = activeKeys.some((k) => k === 'cn' || k === 'west');

    const mergedMap = new Map();
    const noIdEntries = [];

    if (completeCatalogEnabled || includesNonJp) {
      activeKeys.forEach((regionKey, rIdx) => {
        const completeData = completeSeasonCache.get(getSeasonCacheKey(year, month, regionKey));
        if (!completeData || !Array.isArray(completeData.entries)) return;
        completeData.entries.forEach((entry, idx) => {
          const id = getItemBgmId(entry.item);
          const heatOrder = idx * 4 + rIdx;
          if (id) {
            if (!mergedMap.has(id)) {
              mergedMap.set(id, { ...entry, _heatOrder: heatOrder });
            }
          } else {
            noIdEntries.push({ ...entry, _heatOrder: heatOrder });
          }
        });
      });
    }

    // 僅在第 1 頁且選中「日漫」或「全部地區」時合併 bangumi-data（跳到第 2 頁以後純粹呈現該頁條目）
    const firstKeyCache = completeSeasonCache.get(getSeasonCacheKey(year, month, activeKeys[0]));
    const isOnFirstPage = !firstKeyCache || (firstKeyCache.startPage ?? 1) === 1;

    if (includesJp && isOnFirstPage) {
      const dbItems = getSeasonItems(year, month);
      dbItems.forEach((item, idx) => {
        const id = getItemBgmId(item);
        if (id && mergedMap.has(id)) {
          const existing = mergedMap.get(id);
          mergedMap.set(id, {
            item: { ...existing.item, ...item, sites: item.sites || existing.item.sites },
            previewDetails: existing.previewDetails,
            _heatOrder: existing._heatOrder,
          });
        } else {
          const cached = id ? getCachedSubject(id) : null;
          const entry = {
            item,
            previewDetails: cached && !cached.needsTranslation ? cached : null,
            _heatOrder: 10000 + idx,
          };
          if (id) mergedMap.set(id, entry);
          else noIdEntries.push(entry);
        }
      });
    }

    return [...mergedMap.values(), ...noIdEntries];
  };

  const sortBrowseEntries = (entries) => {
    const list = [...entries];
    if (browseSort === 'rating') {
      const scoreMap = new WeakMap();
      for (const entry of list) {
        const score =
          typeof entry.previewDetails?.rating === 'number'
            ? entry.previewDetails.rating
            : Number(getCachedSubject(getItemBgmId(entry.item))?.rating) || -1;
        scoreMap.set(entry, score);
      }
      list.sort((a, b) => {
        const diff = scoreMap.get(b) - scoreMap.get(a);
        return diff !== 0 ? diff : (a._heatOrder ?? 9999) - (b._heatOrder ?? 9999);
      });
    } else if (browseSort === 'heat') {
      list.sort((a, b) => (a._heatOrder ?? 9999) - (b._heatOrder ?? 9999));
    } else if (browseSort === 'title') {
      list.sort((a, b) => getChineseTitle(a.item).localeCompare(getChineseTitle(b.item), 'zh-Hant'));
    } else {
      list.sort((a, b) => (a.item._ts ?? Number.MAX_SAFE_INTEGER) - (b.item._ts ?? Number.MAX_SAFE_INTEGER));
    }
    return list;
  };

  const renderEntryGrid = (entries, { deferNetwork = false } = {}) => {
    clearApiQueue();
    disconnectCardObserver();
    dom.animeGrid.classList.remove('weekly-mode');
    currentRenderedEntries = entries;
    currentRenderedOpeners = new Array(entries.length);

    const fragment = document.createDocumentFragment();
    entries.forEach(({ item, previewDetails }, idx) => {
      fragment.appendChild(createAnimeCard(item, previewDetails, idx, { deferNetwork }));
    });
    dom.animeGrid.replaceChildren(fragment);
  };

  /**
   * 增量附加新卡片至網格尾端（載入更多時不重繪既有卡片，畫面完全不閃爍、不跑位）
   */
  const appendEntriesToGrid = (newEntries) => {
    if (!Array.isArray(newEntries) || newEntries.length === 0) return;
    const startIdx = currentRenderedEntries.length;
    currentRenderedEntries.push(...newEntries);
    currentRenderedOpeners.length = currentRenderedEntries.length;

    const fragment = document.createDocumentFragment();
    newEntries.forEach(({ item, previewDetails }, offsetIdx) => {
      fragment.appendChild(createAnimeCard(item, previewDetails, startIdx + offsetIdx));
    });
    dom.animeGrid.appendChild(fragment);
  };

  const renderWeekdayTabs = (groups) => {
    if (!dom.weekdayTabs) return;
    const todayDay = new Date().getDay();
    const frag = document.createDocumentFragment();

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = `filter-pill weekday-pill${selectedWeekday === 'all' ? ' active' : ''}`;
    allBtn.dataset.weekday = 'all';
    allBtn.textContent = '全部星期';
    frag.appendChild(allBtn);

    groups.forEach(({ day, label, entries }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isSelected = String(selectedWeekday) === String(day);
      btn.className = `filter-pill weekday-pill${isSelected ? ' active' : ''}`;
      btn.dataset.weekday = String(day);
      btn.append(document.createTextNode(`${label} (${entries.length})`));
      if (day === todayDay) {
        const dot = document.createElement('span');
        dot.className = 'today-dot';
        dot.textContent = '今天';
        btn.appendChild(dot);
      }
      frag.appendChild(btn);
    });

    dom.weekdayTabs.replaceChildren(frag);
    dom.weekdayTabs.hidden = false;
  };

  const renderWeeklyScheduleGrid = (entries, { deferNetwork = false } = {}) => {
    clearApiQueue();
    disconnectCardObserver();
    dom.animeGrid.classList.add('weekly-mode');

    const groups = groupEntriesByWeekday(entries);
    const validDays = new Set(groups.map((g) => String(g.day)));
    if (selectedWeekday !== 'all' && !validDays.has(String(selectedWeekday))) {
      selectedWeekday = 'all';
    }
    renderWeekdayTabs(groups);

    const visibleGroups =
      selectedWeekday === 'all'
        ? groups
        : groups.filter((g) => String(g.day) === String(selectedWeekday));

    const flattened = [];
    visibleGroups.forEach((g) => flattened.push(...g.entries));
    currentRenderedEntries = flattened;
    currentRenderedOpeners = new Array(flattened.length);

    const todayDay = new Date().getDay();
    const outerFrag = document.createDocumentFragment();
    let globalIdx = 0;

    visibleGroups.forEach(({ day, label, entries: dayEntries }) => {
      const section = document.createElement('section');
      section.className = 'weekday-section';

      const header = document.createElement('h3');
      header.className = `weekday-header${day === todayDay ? ' is-today' : ''}`;
      header.append(document.createTextNode(label));

      if (day === todayDay) {
        const dot = document.createElement('span');
        dot.className = 'today-dot';
        dot.textContent = '今天放送';
        header.appendChild(dot);
      }

      const countEl = document.createElement('span');
      countEl.className = 'weekday-count';
      countEl.textContent = `共 ${dayEntries.length} 部`;
      header.appendChild(countEl);

      const grid = document.createElement('div');
      grid.className = 'weekday-grid';
      dayEntries.forEach(({ item, previewDetails }) => {
        grid.appendChild(createAnimeCard(item, previewDetails, globalIdx++, { deferNetwork }));
      });

      section.append(header, grid);
      outerFrag.appendChild(section);
    });

    dom.animeGrid.replaceChildren(outerFrag);
  };

  const renderBrowseGridFromMemory = ({ isLoadingComplete = false } = {}) => {
    const activeKeys = getActiveRegionKeys();
    const seasonName = SEASON_NAMES[currentMonth] ?? '';
    const regionLabel = getActiveRegionLabel();
    const rawMerged = getMergedSeasonEntries(currentYear, currentMonth);
    const filtered = filterEntryList(rawMerged, {
      mediaTypes: browseMediaTypes,
      platforms: browsePlatforms,
      query: browseQuickQuery,
      hideWatched,
    });
    const sorted = sortBrowseEntries(filtered);

    if (sorted.length === 0) {
      clearApiQueue();
      disconnectCardObserver();
      currentRenderedEntries = [];
      currentRenderedOpeners = [];
      dom.animeGrid.replaceChildren();
      if (isLoadingComplete) {
        renderSkeletonGrid(8);
        setStatusMessage(`正在載入 ${currentYear} 年 ${seasonName}季（${regionLabel}）動畫清單...`);
      } else if (rawMerged.length > 0) {
        setStatusMessage(
          `${currentYear} 年 ${seasonName}季（${regionLabel}）共 ${rawMerged.length} 部動畫，目前篩選條件下無符合項目。`
        );
      } else {
        setStatusMessage(`${currentYear} 年 ${seasonName}季（${regionLabel}）暫無動畫記錄。`);
      }
      dom.loadMoreWrap.hidden = true;
      updateSeasonStepButtons(false);
      return;
    }

    if (browseViewMode === 'weekly') {
      renderWeeklyScheduleGrid(sorted, { deferNetwork: isLoadingComplete });
    } else {
      if (dom.weekdayTabs) dom.weekdayTabs.hidden = true;
      renderEntryGrid(sorted, { deferNetwork: isLoadingComplete });
    }

    const includesNonJp = activeKeys.some((k) => k === 'cn' || k === 'west');
    let remainingTotal = 0;
    let anyHasMore = false;
    let totalApiCount = 0;
    let singleCache = null;

    if (completeCatalogEnabled || includesNonJp) {
      activeKeys.forEach((rk) => {
        const cached = completeSeasonCache.get(getSeasonCacheKey(currentYear, currentMonth, rk));
        if (!cached) return;
        if (activeKeys.length === 1) singleCache = cached;
        totalApiCount += cached.total || 0;
        if (cached.hasMore) {
          anyHasMore = true;
          remainingTotal += Math.max(0, cached.total - cached.offset);
        }
      });
    }

    const totalPages = singleCache ? Math.max(1, Math.ceil((singleCache.total || 0) / PAGE_SIZE)) : 1;
    const pageLabel = singleCache
      ? formatPageRangeLabel(singleCache.startPage ?? 1, singleCache.endPage ?? 1, totalPages)
      : '';
    const pageHint = pageLabel ? ` · ${pageLabel}` : '';
    const totalHint =
      activeKeys.length === 1 && totalApiCount > rawMerged.length
        ? `（Bangumi 該季${regionLabel}共 ${totalApiCount} 部）`
        : '';
    const filterNote =
      sorted.length !== rawMerged.length ? `，篩選後顯示 ${sorted.length} 部` : '';
    const loadingNote = isLoadingComplete ? ' · 正在補齊完整片單...' : '';

    setStatusMessage(
      `${currentYear} 年 ${seasonName}季（${regionLabel}）：目前顯示 ${rawMerged.length} 部${filterNote}${pageHint}${totalHint}${loadingNote}`
    );

    const canPaginate = Boolean(completeCatalogEnabled || includesNonJp);
    renderPaginationBar({
      startPage: singleCache?.startPage ?? 1,
      endPage: singleCache?.endPage ?? 1,
      totalItems: singleCache?.total ?? 0,
      hasMore: canPaginate && anyHasMore,
      loadMoreLabel: `＋ 載入更多 (+${PAGE_SIZE} 部，尚有約 ${remainingTotal} 部)`,
      showPages: canPaginate && activeKeys.length === 1 && Boolean(singleCache),
      onPageSelect: (page) => {
        loadCompleteSeasonData({ targetPage: page });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      },
    });

    updateSeasonStepButtons(true);
  };

  const loadCompleteSeasonData = async ({ append = false, targetPage = null } = {}) => {
    const targetYear = currentYear;
    const targetMonth = currentMonth;
    const targetKeys = getActiveRegionKeys();
    const targetSig = targetKeys.join(',');

    const keysToFetch = targetPage
      ? targetKeys
      : targetKeys.filter((rk) => {
          const existing = completeSeasonCache.get(getSeasonCacheKey(targetYear, targetMonth, rk));
          return append ? Boolean(existing?.hasMore) : !existing;
        });

    if (keysToFetch.length === 0) {
      renderBrowseGridFromMemory();
      return;
    }

    if (seasonFetchController) {
      seasonFetchController.abort();
    }
    const controller = new AbortController();
    seasonFetchController = controller;

    if (targetPage) {
      renderSkeletonGrid(8);
      setStatusMessage(`正在載入第 ${targetPage} 頁動畫...`);
    } else if (append && dom.loadMoreBtn) {
      dom.loadMoreBtn.disabled = true;
      dom.loadMoreBtn.textContent = `正在載入 +${PAGE_SIZE} 部...`;
    }

    try {
      const results = await Promise.all(
        keysToFetch.map(async (rk) => {
          const cacheKey = getSeasonCacheKey(targetYear, targetMonth, rk);
          const existing = completeSeasonCache.get(cacheKey);
          const offset = targetPage
            ? (targetPage - 1) * PAGE_SIZE
            : append && existing
              ? existing.offset
              : 0;
          const res = await fetchSeasonCompleteFromBangumi(targetYear, targetMonth, {
            offset,
            batchSize: PAGE_SIZE,
            sort: 'heat',
            region: rk,
            signal: controller.signal,
          });
          return { cacheKey, existing, res };
        })
      );

      if (controller.signal.aborted || currentMode !== 'browse') return;
      if (
        currentYear !== targetYear ||
        currentMonth !== targetMonth ||
        getActiveRegionKeys().join(',') !== targetSig
      ) {
        return;
      }

      results.forEach(({ cacheKey, existing, res }) => {
        if (targetPage) {
          setSeasonCacheEntry(cacheKey, {
            entries: res.entries,
            offset: res.nextOffset,
            total: res.total,
            hasMore: res.hasMore,
            startPage: targetPage,
            endPage: targetPage,
          });
        } else {
          const prevEntries = append && existing ? existing.entries : [];
          const prevStart = append && existing ? existing.startPage ?? 1 : 1;
          const nextEnd = append && existing ? (existing.endPage ?? 1) + 1 : 1;
          setSeasonCacheEntry(cacheKey, {
            entries: [...prevEntries, ...res.entries],
            offset: res.nextOffset,
            total: res.total,
            hasMore: res.hasMore,
            startPage: prevStart,
            endPage: nextEnd,
          });
        }
      });

      const anchor = append && !targetPage ? captureScrollAnchor() : null;
      renderBrowseGridFromMemory();
      if (anchor) restoreScrollAnchor(anchor);
    } catch (err) {
      if (controller.signal.aborted) return;
      console.warn('完整片單補齊失敗（保留既有清單）:', err);
      if (
        currentMode === 'browse' &&
        currentYear === targetYear &&
        currentMonth === targetMonth &&
        getActiveRegionKeys().join(',') === targetSig
      ) {
        renderBrowseGridFromMemory();
      }
    } finally {
      if (seasonFetchController === controller) {
        seasonFetchController = null;
      }
    }
  };

  const renderBrowseResults = () => {
    spotlight.hide();
    if (seasonFetchController) {
      seasonFetchController.abort();
      seasonFetchController = null;
    }

    const activeKeys = getActiveRegionKeys();
    const includesNonJp = activeKeys.some((k) => k === 'cn' || k === 'west');
    const needsCompleteFetch =
      (completeCatalogEnabled || includesNonJp) &&
      activeKeys.some((rk) => !completeSeasonCache.has(getSeasonCacheKey(currentYear, currentMonth, rk)));

    renderBrowseGridFromMemory({ isLoadingComplete: needsCompleteFetch });

    if (needsCompleteFetch) {
      loadCompleteSeasonData({ append: false });
    }
  };

  // ============================================================================
  // Discover Mode (✨ 找番探索：題材 + 年代 + 評分 + 隱藏已看過 + 隨機抽番)
  // ============================================================================

  const renderDiscoverGrid = ({ appendedEntries = null } = {}) => {
    const isIncremental = Array.isArray(appendedEntries) && currentRenderedEntries.length > 0;
    let visibleCount = 0;

    if (isIncremental) {
      const filteredNew = filterEntryList(appendedEntries, {
        mediaType: discoverMediaType,
        hideWatched,
      });
      appendEntriesToGrid(filteredNew);
      visibleCount = currentRenderedEntries.length;
    } else {
      const filtered = filterEntryList(discoverState.entries, {
        mediaType: discoverMediaType,
        hideWatched,
      });
      visibleCount = filtered.length;
      if (visibleCount > 0) {
        renderEntryGrid(filtered);
      } else {
        clearApiQueue();
        disconnectCardObserver();
        currentRenderedEntries = [];
        currentRenderedOpeners = [];
        dom.animeGrid.replaceChildren();
      }
    }

    const totalPages = Math.max(1, Math.ceil((discoverState.total || 0) / PAGE_SIZE));
    const pageLabel = formatPageRangeLabel(discoverState.startPage, discoverState.endPage, totalPages);
    const pageHint = pageLabel ? ` · ${pageLabel}` : '';

    if (visibleCount === 0) {
      setStatusMessage(
        discoverState.entries.length > 0
          ? '目前篩選條件（如隱藏已看過／類型）下無符合項目，可嘗試載入更多或放寬條件。'
          : '找不到符合條件的動畫，請嘗試調整題材或評分門檻。'
      );
    } else {
      const regionText = REGION_LABELS[discoverRegion] ?? '日漫';
      const tagText =
        discoverTags.size > 0
          ? `題材「${[...discoverTags].map((t) => toTraditional(t)).join(' + ')}」`
          : '全題材';
      setStatusMessage(
        `✨ 找番探索（${regionText} · ${tagText}）：共找到 ${discoverState.total.toLocaleString()} 部，目前顯示 ${visibleCount} 部${pageHint}`
      );
    }

    dom.bottomSeasonNav.hidden = true;
    const remaining = Math.max(0, discoverState.total - discoverState.offset);
    renderPaginationBar({
      startPage: discoverState.startPage,
      endPage: discoverState.endPage,
      totalItems: discoverState.total,
      hasMore: discoverState.hasMore,
      loadMoreLabel: `＋ 載入更多 (+${PAGE_SIZE} 部，尚有約 ${remaining.toLocaleString()} 部)`,
      showPages: true,
      onPageSelect: (page) => {
        runDiscoverQuery({ targetPage: page });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      },
    });
    updateStickySeasonBar();
  };

  const runDiscoverQuery = async ({ append = false, targetPage = null } = {}) => {
    if (discoverController) {
      discoverController.abort();
    }
    const controller = new AbortController();
    discoverController = controller;

    const offset = targetPage
      ? (targetPage - 1) * PAGE_SIZE
      : append
        ? discoverState.offset
        : 0;
    if (!append) {
      renderSkeletonGrid(8);
      setStatusMessage(targetPage ? `✨ 正在載入第 ${targetPage} 頁推薦動畫...` : '✨ 正在探索高分動畫...');
    } else if (dom.loadMoreBtn) {
      dom.loadMoreBtn.disabled = true;
      dom.loadMoreBtn.textContent = `正在載入 +${PAGE_SIZE} 部...`;
    }

    try {
      const res = await discoverAnimeSubjects({
        tags: [...discoverTags],
        minRating: discoverMinRating,
        yearRange: discoverYearRange,
        sort: discoverSort,
        region: discoverRegion,
        offset,
        batchSize: PAGE_SIZE,
        signal: controller.signal,
      });

      if (controller.signal.aborted || currentMode !== 'discover') return;

      if (targetPage) {
        discoverState = {
          entries: res.entries,
          offset: res.nextOffset,
          total: res.total,
          hasMore: res.hasMore,
          startPage: targetPage,
          endPage: targetPage,
          loaded: true,
        };
      } else {
        const prevEntries = append ? discoverState.entries : [];
        discoverState = {
          entries: [...prevEntries, ...res.entries],
          offset: res.nextOffset,
          total: res.total,
          hasMore: res.hasMore,
          startPage: append ? discoverState.startPage : 1,
          endPage: append ? discoverState.endPage + 1 : 1,
          loaded: true,
        };
      }

      renderDiscoverGrid({ appendedEntries: append && !targetPage ? res.entries : null });
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error('找番探索失敗:', err);
      dom.animeGrid.replaceChildren();
      setStatusMessage(`探索失敗：${err.message}`);
      hidePaginationBar();
    } finally {
      if (discoverController === controller) {
        discoverController = null;
      }
    }
  };

  // ============================================================================
  // Search & Watchlist Modes
  // ============================================================================

  const renderSearchResults = (
    keyword,
    results,
    {
      isLocalFallback = false,
      total = null,
      hasMore = false,
      startPage = 1,
      endPage = 1,
      appendedEntries = null,
    } = {}
  ) => {
    const resolvedTotal = total ?? (Array.isArray(results) ? results.length : 0);
    lastSearchState = {
      keyword,
      results,
      total: resolvedTotal,
      hasMore,
      startPage,
      endPage,
      isLocalFallback,
    };
    dom.bottomSeasonNav.hidden = true;
    addSearchHistory(keyword);
    renderSearchHistory();
    syncSearchClearBtn();

    if (!results || results.length === 0) {
      clearApiQueue();
      disconnectCardObserver();
      currentRenderedOpeners = [];
      dom.animeGrid.replaceChildren();
      hidePaginationBar();
      setStatusMessage(`找不到與「${keyword}」符合的動畫。`);
      return;
    }

    const totalPages = Math.max(1, Math.ceil(resolvedTotal / PAGE_SIZE));
    const pageLabel = formatPageRangeLabel(startPage, endPage, totalPages);
    const pageHint = pageLabel ? ` · ${pageLabel}` : '';
    const fallbackHint = isLocalFallback ? '（API 忙碌，已自動切換為本機資料庫搜尋）' : '';
    const totalHint =
      resolvedTotal > results.length ? `（共找到 ${resolvedTotal.toLocaleString()} 筆）` : '';

    setStatusMessage(
      `「${keyword}」目前顯示 ${results.length} 筆搜尋結果${totalHint}${pageHint}${fallbackHint}：`
    );
    if (Array.isArray(appendedEntries) && currentRenderedEntries.length > 0) {
      appendEntriesToGrid(appendedEntries);
    } else {
      renderEntryGrid(results);
    }

    const remaining = Math.max(0, resolvedTotal - endPage * PAGE_SIZE);
    renderPaginationBar({
      startPage,
      endPage,
      totalItems: resolvedTotal,
      hasMore: !isLocalFallback && hasMore,
      loadMoreLabel: `＋ 載入更多 (+${PAGE_SIZE} 部，尚有約 ${remaining.toLocaleString()} 部)`,
      showPages: !isLocalFallback && totalPages > 1,
      onPageSelect: (page) => {
        if (onSearchPageRequestCallback) {
          onSearchPageRequestCallback({ page, append: false });
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      },
    });
    notifyStateChange();
  };

  const renderWatchlistResults = () => {
    dom.bottomSeasonNav.hidden = true;
    dom.loadMoreWrap.hidden = true;
    syncWatchlistCounters();

    const list = getWatchlist(watchlistFilter);
    if (list.length === 0) {
      clearApiQueue();
      disconnectCardObserver();
      currentRenderedOpeners = [];
      dom.animeGrid.replaceChildren();
      const emptyLabel =
        watchlistFilter === 'plan'
          ? '目前尚未加入任何「⭐ 想看」的動畫，可在卡片左上角點 ☆ 收藏！'
          : watchlistFilter === 'watched'
            ? '目前尚未標記任何「✅ 已看過」的動畫，可在卡片左上角點 ✓ 紀錄！'
            : '您的追番清單目前是空的，逛新番時點卡片左上角的 ☆ 或 ✓ 即可輕鬆紀錄！';
      setStatusMessage(emptyLabel);
      return;
    }

    const entries = list.map((snapshot) => {
      const dbMatch = getDbItemByBgmId(snapshot.bgmId);
      const item = dbMatch
        ? dbMatch
        : enrichAnimeItem({
            title: snapshot.originalTitle || snapshot.title,
            type: snapshot.type || '',
            titleTranslate: { 'zh-Hant': [snapshot.title] },
            begin: snapshot.begin || '',
            sites: snapshot.sites,
          });
      const cached = getCachedSubject(snapshot.bgmId);
      return {
        item,
        previewDetails: cached && !cached.needsTranslation ? cached : null,
      };
    });

    const filterName =
      watchlistFilter === 'plan' ? '⭐ 想看清單' : watchlistFilter === 'watched' ? '✅ 已看過紀錄' : '全部追番紀錄';
    setStatusMessage(`${filterName}：共 ${entries.length} 部動畫`);
    renderEntryGrid(entries);
  };

  const jumpToDiscoverWithTag = (tag) => {
    const cleanTag = String(tag || '').trim();
    if (!cleanTag) return;

    discoverTags.clear();
    const pillsWrap = dom.discoverTagPills;
    if (pillsWrap) {
      pillsWrap.querySelectorAll('.js-custom-tag-pill').forEach((el) => el.remove());
      let matchedBtn = [...pillsWrap.querySelectorAll('.filter-pill')].find(
        (b) => b.dataset.tag === cleanTag || b.textContent.trim() === cleanTag
      );
      if (!matchedBtn) {
        matchedBtn = document.createElement('button');
        matchedBtn.type = 'button';
        matchedBtn.className = 'filter-pill js-custom-tag-pill';
        matchedBtn.dataset.tag = cleanTag;
        matchedBtn.textContent = `# ${cleanTag}`;
        pillsWrap.appendChild(matchedBtn);
        discoverTags.add(cleanTag);
      } else {
        const mapped = matchedBtn.dataset.tag ?? cleanTag;
        if (mapped) discoverTags.add(mapped);
      }
      pillsWrap.querySelectorAll('.filter-pill').forEach((b) => {
        b.classList.toggle('active', b === matchedBtn);
      });
    } else {
      discoverTags.add(cleanTag);
    }

    discoverState.loaded = false;
    switchMode('discover', { restoreScroll: false });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast(`✨ 正在探索「${cleanTag}」高分動畫`);
  };

  const clearGrid = () => {
    clearApiQueue();
    disconnectCardObserver();
    spotlight.hide();
    currentRenderedEntries = [];
    currentRenderedOpeners = [];
    dom.animeGrid.replaceChildren();
    dom.bottomSeasonNav.hidden = true;
    dom.loadMoreWrap.hidden = true;
    updateStickySeasonBar();
  };

  const switchMode = (mode, { silent = false, restoreScroll = true } = {}) => {
    if (currentMode === mode) return false;
    spotlight.hide();
    scrollPositions[currentMode] = window.scrollY;
    currentMode = mode;

    const tabs = [
      { id: 'browse', btn: dom.tabBrowseBtn, pane: dom.paneBrowse },
      { id: 'discover', btn: dom.tabDiscoverBtn, pane: dom.paneDiscover },
      { id: 'search', btn: dom.tabSearchBtn, pane: dom.paneSearch },
      { id: 'watchlist', btn: dom.tabWatchlistBtn, pane: dom.paneWatchlist },
    ];

    tabs.forEach(({ id, btn, pane }) => {
      const active = id === mode;
      btn?.classList.toggle('active', active);
      btn?.setAttribute('aria-selected', String(active));
      pane?.classList.toggle('active', active);
      if (pane) pane.hidden = !active;
    });

    if (mode === 'browse') {
      updateMonthStatuses();
      renderBrowseResults();
    } else if (mode === 'discover') {
      if (discoverState.loaded) {
        renderDiscoverGrid();
      } else {
        runDiscoverQuery({ append: false });
      }
    } else if (mode === 'search') {
      dom.bottomSeasonNav.hidden = true;
      dom.loadMoreWrap.hidden = true;
      updateStickySeasonBar();
      renderSearchHistory();
      if (lastSearchState) {
        dom.searchInput.value = lastSearchState.keyword;
        syncSearchClearBtn();
        renderSearchResults(lastSearchState.keyword, lastSearchState.results, {
          isLocalFallback: lastSearchState.isLocalFallback,
          total: lastSearchState.total,
          hasMore: lastSearchState.hasMore,
          startPage: lastSearchState.startPage,
          endPage: lastSearchState.endPage,
        });
      } else {
        clearGrid();
        setStatusMessage('在上方搜尋欄輸入名稱進行搜尋。');
      }
    } else if (mode === 'watchlist') {
      updateStickySeasonBar();
      renderWatchlistResults();
    }

    if (restoreScroll && scrollPositions[mode] > 0) {
      requestAnimationFrame(() => window.scrollTo(0, scrollPositions[mode]));
    }
    if (!silent) notifyStateChange();
    return true;
  };

  // ============================================================================
  // Filter, Discover, Watchlist IO & Load-More Event Bindings
  // ============================================================================

  const bindPillGroup = (container, dataKey, getCurrent, onChange) => {
    container?.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-pill');
      if (!btn) return;
      const nextVal = btn.dataset[dataKey] ?? '';
      if (String(nextVal) === String(getCurrent())) return;
      container.querySelectorAll('.filter-pill').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      onChange(nextVal, btn);
    });
  };

  const bindMultiPillGroup = (container, dataKey, allVal, selectedSet, onChange) => {
    const syncActive = () => {
      container?.querySelectorAll('.filter-pill').forEach((btn) => {
        const val = btn.dataset[dataKey] ?? '';
        const isActive = val === allVal ? selectedSet.size === 0 : selectedSet.has(val);
        btn.classList.toggle('active', isActive);
      });
    };

    container?.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-pill');
      if (!btn) return;
      const val = btn.dataset[dataKey] ?? '';

      if (val === allVal) {
        if (selectedSet.size === 0) return;
        selectedSet.clear();
      } else if (multiSelectEnabled) {
        if (selectedSet.has(val)) selectedSet.delete(val);
        else selectedSet.add(val);
      } else {
        // 單選模式（預設）：點同一個不重繪，點別的直接切換
        if (selectedSet.size === 1 && selectedSet.has(val)) return;
        selectedSet.clear();
        selectedSet.add(val);
      }

      syncActive();
      onChange();
    });

    return syncActive;
  };

  let syncMediaTypePills = () => {};
  let syncPlatformPills = () => {};
  let syncDiscoverTagPills = () => {};

  const resetBrowseFilters = () => {
    browseMediaTypes.clear();
    browsePlatforms.clear();
    browseQuickQuery = '';
    hideWatched = false;
    writePref(PREF_HIDE_WATCHED_KEY, false);
    if (dom.quickFilterInput) dom.quickFilterInput.value = '';

    syncMediaTypePills();
    syncPlatformPills();
    syncHideWatchedButtons();
    renderBrowseGridFromMemory();
    showToast('↺ 已重設所有篩選條件');
  };

  const bindInternalControlEvents = () => {
    // 連結獨立的頁內精選推薦卡模組
    spotlight.configure({
      getEntries: () => currentRenderedEntries,
      openByIndex: (idx) => {
        const opener = currentRenderedOpeners[idx];
        if (typeof opener === 'function') opener(false);
      },
      onWatchChange: handleGlobalWatchChange,
    });

    // 卡片網格統一事件委派（點擊卡片／☆ 想看／✓ 已看過／鍵盤 Enter）
    dom.animeGrid?.addEventListener('click', (e) => {
      if (e.target.closest('.link-badge')) return;
      const card = e.target.closest('.anime-card:not(.skeleton-card)');
      if (!card) return;
      const actions = cardActionMap.get(card);
      if (!actions) return;

      const planBtn = e.target.closest('.js-plan-btn');
      if (planBtn) {
        e.stopPropagation();
        actions.onQuickStatus('plan');
        return;
      }
      const watchedBtn = e.target.closest('.js-watched-btn');
      if (watchedBtn) {
        e.stopPropagation();
        actions.onQuickStatus('watched');
        return;
      }
      actions.openModal();
    });

    dom.animeGrid?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target;
      if (!card || !card.classList?.contains('anime-card')) return;
      const actions = cardActionMap.get(card);
      if (!actions) return;
      e.preventDefault();
      actions.openModal();
    });

    // 年份彈出面板（年代分頁 ＋ 格狀年份選擇 ＋ 順／倒序）
    dom.yearPickerBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleYearPicker();
    });

    // 阻止面板內任何點擊（特別是重繪後脫離 DOM 的年代按鈕）冒泡觸發外部關閉
    dom.yearPickerPopover?.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    dom.decadeTabs?.addEventListener('click', (e) => {
      const btn = e.target.closest('.decade-btn');
      if (!btn) return;
      const nextDecade = btn.dataset.decade;
      if (!nextDecade || nextDecade === activeDecadeKey) return;
      activeDecadeKey = nextDecade;
      renderYearPickerContent();
    });

    dom.yearGrid?.addEventListener('click', (e) => {
      const cell = e.target.closest('.year-cell');
      if (!cell) return;
      const nextYear = Number(cell.dataset.year);
      closeYearPicker();
      if (nextYear === currentYear) return;
      handleYearChange(nextYear);
    });

    document.addEventListener('click', (e) => {
      if (isYearPickerOpen() && !dom.yearPicker?.contains(e.target)) {
        closeYearPicker();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isYearPickerOpen()) {
        closeYearPicker();
        dom.yearPickerBtn?.focus();
      }
    });

    dom.yearOrderToggleBtn?.addEventListener('click', toggleYearOrder);

    // 複選 Pill 群組（地區／類型／串流平台）
    bindMultiPillGroup(dom.regionPills, 'region', 'all', browseRegions, () => {
      if (browseRegions.size >= ALL_REGIONS.length) {
        browseRegions.clear();
        syncRegionPills();
      }
      writePref(PREF_REGION_KEY, JSON.stringify([...browseRegions]));
      renderBrowseResults();
    });

    syncMediaTypePills = bindMultiPillGroup(
      dom.mediaTypePills,
      'type',
      'all',
      browseMediaTypes,
      () => {
        syncResetBrowseFiltersBtn();
        renderBrowseGridFromMemory();
      }
    );

    syncPlatformPills = bindMultiPillGroup(
      dom.platformPills,
      'platform',
      'all',
      browsePlatforms,
      () => {
        syncResetBrowseFiltersBtn();
        renderBrowseGridFromMemory();
      }
    );

    bindPillGroup(dom.weekdayTabs, 'weekday', () => selectedWeekday, (nextDay) => {
      selectedWeekday = nextDay || 'all';
      renderBrowseGridFromMemory();
    });

    bindPillGroup(dom.watchlistFilterPills, 'watchFilter', () => watchlistFilter, (nextFilter) => {
      watchlistFilter = nextFilter || 'all';
      renderWatchlistResults();
    });

    // 本季快篩輸入框（輕量防抖）
    let quickTimer = null;
    dom.quickFilterInput?.addEventListener('input', (e) => {
      clearTimeout(quickTimer);
      quickTimer = setTimeout(() => {
        browseQuickQuery = e.target.value || '';
        syncResetBrowseFiltersBtn();
        renderBrowseGridFromMemory();
      }, 150);
    });

    // 一鍵重設篩選
    dom.resetBrowseFiltersBtn?.addEventListener('click', resetBrowseFilters);

    // 排序選單（Browse）
    dom.browseSortSelect?.addEventListener('change', (e) => {
      browseSort = e.target.value;
      renderBrowseGridFromMemory();
    });

    // 週曆視角切換
    dom.browseViewToggle?.addEventListener('click', () => {
      browseViewMode = browseViewMode === 'grid' ? 'weekly' : 'grid';
      selectedWeekday = 'all';
      syncBrowseViewButton();
      renderBrowseGridFromMemory();
      showToast(browseViewMode === 'weekly' ? '📆 已切換為每週放送時間表' : '⊞ 已切換為網格總覽');
    });

    // 手機單欄 / 雙欄密度切換
    dom.mobileColsToggleBtn?.addEventListener('click', () => {
      mobileSingleCol = !mobileSingleCol;
      writePref(PREF_MOBILE_COLS_KEY, mobileSingleCol ? '1' : '0');
      syncMobileColsButton();
      showToast(mobileSingleCol ? '▭ 已切換為手機單欄大圖' : '⊞ 已切換為手機雙欄緊湊');
    });

    // 完整片單開關
    dom.completeCatalogToggle?.addEventListener('click', () => {
      completeCatalogEnabled = !completeCatalogEnabled;
      writePref(PREF_COMPLETE_CATALOG_KEY, completeCatalogEnabled);
      syncCompleteCatalogButton();
      updateMonthStatuses();
      showToast(completeCatalogEnabled ? '📚 已開啟 Bangumi 完整片單合併' : '已切換為僅顯示主流新番 (bangumi-data)');
      renderBrowseResults();
    });

    // 隱藏已看過開關（Browse & Discover 同步）
    const onToggleHideWatched = () => {
      hideWatched = !hideWatched;
      writePref(PREF_HIDE_WATCHED_KEY, hideWatched);
      syncHideWatchedButtons();
      showToast(hideWatched ? '🙈 已隱藏標記看過的動畫' : '👁️ 已顯示全部動畫（含已看過）');
      if (currentMode === 'browse') renderBrowseGridFromMemory();
      else if (currentMode === 'discover') renderDiscoverGrid();
    };
    dom.hideWatchedToggle?.addEventListener('click', onToggleHideWatched);
    dom.discoverHideWatchedToggle?.addEventListener('click', onToggleHideWatched);

    // 複選模式勾選開關（Browse & Discover 同步，預設關閉＝單選）
    const trimSetToSingle = (set) => {
      if (set.size <= 1) return false;
      const first = set.values().next().value;
      set.clear();
      set.add(first);
      return true;
    };

    const onToggleMultiSelect = (e) => {
      multiSelectEnabled = Boolean(e.target.checked);
      writePref(PREF_MULTI_SELECT_KEY, multiSelectEnabled);
      syncMultiSelectToggles();

      if (!multiSelectEnabled) {
        const trimmedRegion = trimSetToSingle(browseRegions);
        const trimmedType = trimSetToSingle(browseMediaTypes);
        const trimmedPlat = trimSetToSingle(browsePlatforms);
        const trimmedTags = trimSetToSingle(discoverTags);

        if (trimmedRegion) {
          writePref(PREF_REGION_KEY, JSON.stringify([...browseRegions]));
          syncRegionPills();
        }
        if (trimmedType) syncMediaTypePills();
        if (trimmedPlat) syncPlatformPills();
        if (trimmedTags) syncDiscoverTagPills();

        if (currentMode === 'browse' && trimmedRegion) renderBrowseResults();
        else if (currentMode === 'browse' && (trimmedType || trimmedPlat)) renderBrowseGridFromMemory();
        else if (currentMode === 'discover' && trimmedTags) runDiscoverQuery({ append: false });
      }

      showToast(multiSelectEnabled ? '☑️ 已開啟複選篩選模式' : '已切換回單選篩選模式');
    };
    dom.multiSelectToggle?.addEventListener('change', onToggleMultiSelect);
    dom.discoverMultiSelectToggle?.addEventListener('change', onToggleMultiSelect);

    // 隨機抽番按鈕（交由 spotlight 模組原地展開）
    dom.browseRandomBtn?.addEventListener('click', () => spotlight.pickRandom());
    dom.discoverRandomBtn?.addEventListener('click', () => spotlight.pickRandom());
    dom.watchlistRandomBtn?.addEventListener('click', () => spotlight.pickRandom());
    dom.stickyRandomBtn?.addEventListener('click', () =>
      spotlight.pickRandom({ scrollIntoViewIfHidden: true })
    );

    // 黏性導覽列 & 懸浮回頂部
    dom.stickyPrevBtn?.addEventListener('click', () => stepSeason(-1, { scrollToTop: true }));
    dom.stickyNextBtn?.addEventListener('click', () => stepSeason(1, { scrollToTop: true }));
    dom.stickyTopBtn?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    dom.floatingTopBtn?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

    // 找番探索控制項（題材標籤支援複選交集）
    syncDiscoverTagPills = bindMultiPillGroup(dom.discoverTagPills, 'tag', '', discoverTags, () => {
      runDiscoverQuery({ append: false });
    });

    dom.discoverRegion?.addEventListener('change', (e) => {
      const nextRegion = e.target.value || 'jp';
      if (nextRegion === discoverRegion && discoverState.loaded) return;
      discoverRegion = nextRegion;
      runDiscoverQuery({ append: false });
    });

    dom.discoverYearRange?.addEventListener('change', (e) => {
      discoverYearRange = e.target.value;
      runDiscoverQuery({ append: false });
    });

    dom.discoverMinRating?.addEventListener('change', (e) => {
      discoverMinRating = Number(e.target.value) || 0;
      runDiscoverQuery({ append: false });
    });

    dom.discoverMediaType?.addEventListener('change', (e) => {
      discoverMediaType = e.target.value || 'all';
      renderDiscoverGrid();
    });

    dom.discoverSort?.addEventListener('change', (e) => {
      discoverSort = e.target.value || 'heat';
      runDiscoverQuery({ append: false });
    });

    // 載入更多按鈕（完整片單／找番探索／搜尋共用）
    dom.loadMoreBtn?.addEventListener('click', () => {
      if (currentMode === 'browse') loadCompleteSeasonData({ append: true });
      else if (currentMode === 'discover') runDiscoverQuery({ append: true });
      else if (currentMode === 'search' && onSearchPageRequestCallback && lastSearchState) {
        onSearchPageRequestCallback({ page: lastSearchState.endPage + 1, append: true });
      }
    });

    // 我的追番匯出／匯入 JSON

    dom.exportWatchlistBtn?.addEventListener('click', () => {
      const counts = getWatchlistCounts();
      if (counts.all === 0) {
        showToast('目前沒有可匯出的追番紀錄');
        return;
      }
      const blob = new Blob([exportWatchlist()], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `nani-anime-watchlist-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(`📤 已匯出 ${counts.all} 筆追番紀錄`);
    });

    dom.importWatchlistBtn?.addEventListener('click', () => {
      dom.importWatchlistFile?.click();
    });

    dom.importWatchlistFile?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const count = importWatchlist(text);
        syncWatchlistCounters();
        renderWatchlistResults();
        showToast(`📥 成功匯入 ${count} 筆追番紀錄`);
      } catch (err) {
        showToast(`匯入失敗：${err.message}`);
      } finally {
        e.target.value = '';
      }
    });

    // 搜尋清除鈕同步
    dom.searchInput?.addEventListener('input', syncSearchClearBtn);
    dom.searchClearBtn?.addEventListener('click', () => {
      dom.searchInput.value = '';
      syncSearchClearBtn();
      dom.searchInput.focus();
    });
  };

  const getLastSearchKeyword = () => lastSearchState?.keyword || '';

  window.NaniAnime = window.NaniAnime || {};
  window.NaniAnime.ui = {
    dom,
    setStatusMessage,
    getCurrentMode,
    getLastSearchKeyword,
    getLastSearchState,
    setOnStateChange,
    setOnSearchPageRequest,
    initUI,
    bindInternalControlEvents,
    setAnimeDatabase,
    selectSeason,
    stepSeason,
    goToCurrentSeason,
    renderSkeletonGrid,
    renderBrowseResults,
    renderSearchResults,
    refreshTitlesAfterOpenCC,
    switchMode,
    isModalOpen,
    closeDetailModal,
    openDetailModal,
  };
})();
