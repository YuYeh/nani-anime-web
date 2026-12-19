(() => {
  'use strict';

  const {
    clearApiQueue,
    discoverAnimeSubjects,
    fetchSeasonCompleteFromBangumi,
    fetchSubjectDetailsLive,
    prioritizeSubjectDetails,
    queueFetchSubjectDetails,
  } = window.NaniAnime.api;
  const {
    closeDetailModal,
    isModalOpen,
    openDetailModal,
    showToast,
    toggleWatchWithToast,
  } = window.NaniAnime.modal;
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
    buildStreamingLinks,
    cleanupCorruptCache,
    enrichAnimeItem,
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
  const PREF_REGION_KEY = 'nani_region';

  const REGION_LABELS = {
    jp: '日漫',
    cn: '國漫',
    west: '歐美',
    all: '全部地區',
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

  const dom = {
    headerSubtitle: document.getElementById('headerSubtitle'),
    stickySeasonBar: document.getElementById('stickySeasonBar'),
    stickyPrevBtn: document.getElementById('stickyPrevBtn'),
    stickySeasonLabel: document.getElementById('stickySeasonLabel'),
    stickyNextBtn: document.getElementById('stickyNextBtn'),
    stickyRandomBtn: document.getElementById('stickyRandomBtn'),
    stickyTopBtn: document.getElementById('stickyTopBtn'),
    tabBrowseBtn: document.getElementById('tabBrowseBtn'),
    tabDiscoverBtn: document.getElementById('tabDiscoverBtn'),
    tabSearchBtn: document.getElementById('tabSearchBtn'),
    tabWatchlistBtn: document.getElementById('tabWatchlistBtn'),
    watchlistCount: document.getElementById('watchlistCount'),
    paneBrowse: document.getElementById('paneBrowse'),
    paneDiscover: document.getElementById('paneDiscover'),
    paneSearch: document.getElementById('paneSearch'),
    paneWatchlist: document.getElementById('paneWatchlist'),
    browseControls: document.getElementById('browseControls'),
    yearSelect: document.getElementById('yearSelect'),
    yearOrderToggleBtn: document.getElementById('yearOrderToggleBtn'),
    monthTabs: document.getElementById('monthTabs'),
    prevSeasonBtn: document.getElementById('prevSeasonBtn'),
    nextSeasonBtn: document.getElementById('nextSeasonBtn'),
    currentSeasonBtn: document.getElementById('currentSeasonBtn'),
    regionPills: document.getElementById('regionPills'),
    mediaTypePills: document.getElementById('mediaTypePills'),
    platformPills: document.getElementById('platformPills'),
    quickFilterInput: document.getElementById('quickFilterInput'),
    browseSortSelect: document.getElementById('browseSortSelect'),
    browseViewToggle: document.getElementById('browseViewToggle'),
    mobileColsToggleBtn: document.getElementById('mobileColsToggleBtn'),
    completeCatalogToggle: document.getElementById('completeCatalogToggle'),
    hideWatchedToggle: document.getElementById('hideWatchedToggle'),
    browseRandomBtn: document.getElementById('browseRandomBtn'),
    weekdayTabs: document.getElementById('weekdayTabs'),
    discoverTagPills: document.getElementById('discoverTagPills'),
    discoverRegion: document.getElementById('discoverRegion'),
    discoverYearRange: document.getElementById('discoverYearRange'),
    discoverMinRating: document.getElementById('discoverMinRating'),
    discoverMediaType: document.getElementById('discoverMediaType'),
    discoverSort: document.getElementById('discoverSort'),
    discoverHideWatchedToggle: document.getElementById('discoverHideWatchedToggle'),
    discoverRandomBtn: document.getElementById('discoverRandomBtn'),
    searchInput: document.getElementById('searchInput'),
    searchClearBtn: document.getElementById('searchClearBtn'),
    searchBtn: document.getElementById('searchBtn'),
    searchHistory: document.getElementById('searchHistory'),
    watchlistFilterPills: document.getElementById('watchlistFilterPills'),
    wlCountAll: document.getElementById('wlCountAll'),
    wlCountPlan: document.getElementById('wlCountPlan'),
    wlCountWatched: document.getElementById('wlCountWatched'),
    watchlistRandomBtn: document.getElementById('watchlistRandomBtn'),
    exportWatchlistBtn: document.getElementById('exportWatchlistBtn'),
    importWatchlistBtn: document.getElementById('importWatchlistBtn'),
    importWatchlistFile: document.getElementById('importWatchlistFile'),
    animeGrid: document.getElementById('animeGrid'),
    statusMessage: document.getElementById('statusMessage'),
    randomSpotlight: document.getElementById('randomSpotlight'),
    spotlightRerollBtn: document.getElementById('spotlightRerollBtn'),
    spotlightCloseBtn: document.getElementById('spotlightCloseBtn'),
    spotlightImg: document.getElementById('spotlightImg'),
    spotlightTitle: document.getElementById('spotlightTitle'),
    spotlightMeta: document.getElementById('spotlightMeta'),
    spotlightSummary: document.getElementById('spotlightSummary'),
    spotlightLinks: document.getElementById('spotlightLinks'),
    spotlightPlanBtn: document.getElementById('spotlightPlanBtn'),
    spotlightWatchedBtn: document.getElementById('spotlightWatchedBtn'),
    spotlightDetailBtn: document.getElementById('spotlightDetailBtn'),
    loadMoreWrap: document.getElementById('loadMoreWrap'),
    loadMoreBtn: document.getElementById('loadMoreBtn'),
    bottomSeasonNav: document.getElementById('bottomSeasonNav'),
    bottomPrevSeasonBtn: document.getElementById('bottomPrevSeasonBtn'),
    backToTopBtn: document.getElementById('backToTopBtn'),
    bottomNextSeasonBtn: document.getElementById('bottomNextSeasonBtn'),
    floatingTopBtn: document.getElementById('floatingTopBtn'),
  };

  // ============================================================================
  // View State
  // ============================================================================

  let resolvedTodaySeason = getCurrentYearAndQuarter();
  let currentMode = 'browse'; // 'browse' | 'discover' | 'search' | 'watchlist'
  let currentYear = resolvedTodaySeason.year;
  let currentMonth = resolvedTodaySeason.month;
  let yearOrder = localStorage.getItem(PREF_YEAR_ORDER_KEY) === 'asc' ? 'asc' : 'desc';

  // Browse filter, region, weekly schedule & complete catalog state
  const savedRegion = localStorage.getItem(PREF_REGION_KEY);
  let browseRegion = ['jp', 'cn', 'west', 'all'].includes(savedRegion) ? savedRegion : 'jp';
  let browseMediaType = 'all';
  let browsePlatform = 'all';
  let browseQuickQuery = '';
  let browseSort = 'date';
  let browseViewMode = 'grid'; // 'grid' | 'weekly'
  let selectedWeekday = 'all'; // 'all' | 0..6 | -1
  let mobileSingleCol = localStorage.getItem(PREF_MOBILE_COLS_KEY) === '1';
  let completeCatalogEnabled = readBoolPref(PREF_COMPLETE_CATALOG_KEY, true);
  let hideWatched = readBoolPref(PREF_HIDE_WATCHED_KEY, false);

  // Per-season+region merged complete catalog cache: "YYYY-Q-region" -> { entries, offset, total, hasMore }
  const completeSeasonCache = new Map();
  let seasonFetchController = null;

  // Discover state
  let discoverTag = '';
  let discoverRegion = 'jp';
  let discoverYearRange = '';
  let discoverMinRating = 7.5;
  let discoverMediaType = 'all';
  let discoverSort = 'heat';
  let discoverState = { entries: [], offset: 0, total: 0, hasMore: false, loaded: false };
  let discoverController = null;

  // Search & Watchlist state
  let lastSearchState = null; // { keyword, results, isLocalFallback }
  let watchlistFilter = 'all';

  // Scroll restoration, gallery list & inline spotlight state
  const scrollPositions = { browse: 0, discover: 0, search: 0, watchlist: 0 };
  let currentRenderedEntries = [];
  let currentRenderedOpeners = []; // Array<() => void> for modal gallery navigation
  let lastSpotlightIndex = -1;
  let activeSpotlightItem = null; // { index, bgmId, title, originalTitle, dateStr, item }
  let spotlightController = null;
  let controlsOutOfView = false;
  let onStateChangeCallback = null;

  // 視窗驅動懶佇列
  let cardObserver = null;
  let cardPendingMap = new WeakMap();
  let cardTaskMap = new WeakMap();
  const cardRegistry = new Map(); // bgmId -> Set<cardEl>

  const disconnectCardObserver = () => {
    if (cardObserver) {
      cardObserver.disconnect();
      cardObserver = null;
    }
    cardPendingMap = new WeakMap();
    cardTaskMap = new WeakMap();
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
          const existingTask = cardTaskMap.get(card);
          if (existingTask) {
            prioritizeSubjectDetails(existingTask);
            cardObserver?.unobserve(card);
            return;
          }
          const enqueue = cardPendingMap.get(card);
          if (typeof enqueue === 'function') {
            cardPendingMap.delete(card);
            const task = enqueue(true);
            if (task) {
              cardTaskMap.set(card, task);
            }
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

  const getBrowseSelection = () => ({ year: currentYear, month: currentMonth });

  const syncWatchlistCounters = () => {
    const counts = getWatchlistCounts();
    if (dom.watchlistCount) dom.watchlistCount.textContent = String(counts.all);
    if (dom.wlCountAll) dom.wlCountAll.textContent = String(counts.all);
    if (dom.wlCountPlan) dom.wlCountPlan.textContent = String(counts.plan);
    if (dom.wlCountWatched) dom.wlCountWatched.textContent = String(counts.watched);
  };

  const syncHideWatchedButtons = () => {
    [dom.hideWatchedToggle, dom.discoverHideWatchedToggle].forEach((btn) => {
      if (!btn) return;
      btn.classList.toggle('active', hideWatched);
      btn.setAttribute('aria-pressed', String(hideWatched));
    });
  };

  const syncCompleteCatalogButton = () => {
    if (!dom.completeCatalogToggle) return;
    dom.completeCatalogToggle.classList.toggle('active', completeCatalogEnabled);
    dom.completeCatalogToggle.setAttribute('aria-pressed', String(completeCatalogEnabled));
  };

  const syncYearOrderButton = () => {
    if (!dom.yearOrderToggleBtn) return;
    dom.yearOrderToggleBtn.textContent = yearOrder === 'asc' ? '↑ 舊→新' : '↓ 新→舊';
  };

  const syncBrowseViewButton = () => {
    if (!dom.browseViewToggle) return;
    const isWeekly = browseViewMode === 'weekly';
    dom.browseViewToggle.classList.toggle('active', isWeekly);
    dom.browseViewToggle.setAttribute('aria-pressed', String(isWeekly));
    dom.browseViewToggle.textContent = isWeekly ? '⊞ 網格總覽' : '📆 週曆視角';
    if (dom.weekdayTabs) dom.weekdayTabs.hidden = !isWeekly;
  };

  const syncMobileColsButton = () => {
    dom.animeGrid?.classList.toggle('single-col', mobileSingleCol);
    if (!dom.mobileColsToggleBtn) return;
    dom.mobileColsToggleBtn.classList.toggle('active', mobileSingleCol);
    dom.mobileColsToggleBtn.setAttribute('aria-pressed', String(mobileSingleCol));
    dom.mobileColsToggleBtn.textContent = mobileSingleCol ? '⊞ 切換雙欄' : '▭ 單欄大圖';
  };

  const updateStickySeasonBar = () => {
    if (!dom.stickySeasonBar) return;
    const shouldShow = currentMode === 'browse' && controlsOutOfView && currentRenderedOpeners.length > 0;
    dom.stickySeasonBar.hidden = !shouldShow;
    if (shouldShow && dom.stickySeasonLabel) {
      dom.stickySeasonLabel.textContent = `${currentYear} ${SEASON_NAMES[currentMonth] ?? ''} (${currentRenderedOpeners.length})`;
    }
  };

  const updateFloatingTopButton = () => {
    if (!dom.floatingTopBtn) return;
    dom.floatingTopBtn.hidden = window.scrollY < 420;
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

    window.addEventListener('scroll', updateFloatingTopButton, { passive: true });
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

  const buildDecadeGroupedYearOptions = (years) => {
    const sorted = [...years].sort((a, b) => (yearOrder === 'asc' ? a - b : b - a));
    const fragment = document.createDocumentFragment();
    const groups = new Map();

    for (const y of sorted) {
      const decade = Math.floor(y / 10) * 10;
      const label = decade >= 1970 ? `${decade}s` : '1960s 及更早';
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(y);
    }

    for (const [label, list] of groups.entries()) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = label;
      for (const y of list) {
        const opt = document.createElement('option');
        opt.value = String(y);
        opt.textContent = `${y} 年`;
        if (y === currentYear) opt.selected = true;
        optgroup.appendChild(opt);
      }
      fragment.appendChild(optgroup);
    }

    dom.yearSelect.replaceChildren(fragment);
    dom.yearSelect.value = String(currentYear);
  };

  const initYearSelect = () => {
    const maxYear = new Date().getFullYear() + 1;
    const years = [];
    for (let y = maxYear; y >= 1970; y--) years.push(y);
    buildDecadeGroupedYearOptions(years);
    syncYearOrderButton();
  };

  const rebuildYearSelect = () => {
    const seasons = getAvailableSeasons();
    const uniqueYears = [...new Set(seasons.map((s) => s.year))];
    if (uniqueYears.length === 0) return;

    if (!uniqueYears.includes(currentYear)) {
      currentYear = Math.max(...uniqueYears);
    }
    buildDecadeGroupedYearOptions(uniqueYears);
  };

  const toggleYearOrder = () => {
    yearOrder = yearOrder === 'desc' ? 'asc' : 'desc';
    writePref(PREF_YEAR_ORDER_KEY, yearOrder);
    syncYearOrderButton();
    rebuildYearSelect();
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

  const syncRegionPills = () => {
    dom.regionPills?.querySelectorAll('.filter-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.region === browseRegion);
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

  const selectSeason = (year, month, { silent = false } = {}) => {
    const q = [1, 4, 7, 10].includes(Number(month)) ? Number(month) : 1;
    currentYear = Number(year);
    currentMonth = q;
    rebuildYearSelect();
    updateMonthStatuses();
    syncMonthButtonsActive();
    if (currentMode === 'browse') {
      renderBrowseResults();
    }
    if (!silent) notifyStateChange();
  };

  const handleYearChange = (newYear) => {
    currentYear = Number(newYear);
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
    if (!target) return;

    currentYear = target.year;
    currentMonth = target.month;
    dom.yearSelect.value = String(currentYear);
    updateMonthStatuses();
    syncMonthButtonsActive();
    renderBrowseResults();
    notifyStateChange();

    if (scrollToTop) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const goToCurrentSeason = ({ scrollToTop = false } = {}) => {
    if (getAvailableSeasons().length === 0) return;

    currentYear = resolvedTodaySeason.year;
    currentMonth = resolvedTodaySeason.month;
    dom.yearSelect.value = String(currentYear);
    updateMonthStatuses();
    syncMonthButtonsActive();
    renderBrowseResults();
    notifyStateChange();

    if (scrollToTop) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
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

  const handleGlobalWatchChange = (bgmId, nextStatus) => {
    syncWatchlistCounters();

    const cards = cardRegistry.get(String(bgmId));
    if (cards) {
      cards.forEach((card) => syncCardWatchVisual(card, bgmId));
    }

    if (activeSpotlightItem && String(activeSpotlightItem.bgmId) === String(bgmId)) {
      syncSpotlightWatchButtons(bgmId);
    }

    // 若開啟了「隱藏已看過」且標記為已看過，或正在「我的追番」頁籤，即時重繪清單
    if (currentMode === 'watchlist') {
      renderWatchlistResults();
    } else if (hideWatched && nextStatus === 'watched') {
      if (currentMode === 'browse') renderBrowseGridFromMemory();
      else if (currentMode === 'discover') renderDiscoverGrid();
    }
  };

  const applyImageToCard = (img, imgWrapper, src) => {
    const targetSrc = src || PLACEHOLDER_IMAGE;

    const markLoaded = () => {
      img.classList.add('loaded');
      imgWrapper.classList.remove('skeleton');
    };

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

    img.src = targetSrc;
    if (img.complete && img.naturalWidth > 0) {
      markLoaded();
    }
  };

  const formatCardMeta = (dateStr, data, item) => {
    const parts = [];
    if (currentMode === 'browse' && browseViewMode === 'weekly' && item?._airTime) {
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

  const buildStreamingBadgeFragment = (sites) => {
    const links = buildStreamingLinks(sites, getSiteMeta());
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

      const onQuickStatus = (targetStatus, e) => {
        e.stopPropagation();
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
      };

      planBtn.addEventListener('click', (e) => onQuickStatus('plan', e));
      watchedBtn.addEventListener('click', (e) => onQuickStatus('watched', e));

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

    const badgeFrag = buildStreamingBadgeFragment(item.sites);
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
      const gallery =
        galleryIndex >= 0 && currentRenderedOpeners.length > 1
          ? {
              index: galleryIndex,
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
        isGalleryStep,
      });
    };

    if (galleryIndex >= 0) {
      currentRenderedOpeners[galleryIndex] = openCardModal;
    }

    card.addEventListener('click', (e) => {
      if (e.target.closest('.link-badge') || e.target.closest('.card-action-btn')) return;
      openCardModal(false);
    });

    card.addEventListener('keydown', (e) => {
      if (e.target !== card) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openCardModal(false);
      }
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
      if (initialDetails.needsTranslation) {
        // 若完整片單批次請求正在進行中，暫緩發送重複的單筆詳情 API 請求
    if (deferNetwork) {
      return card;
    }

    observeLazyCard(card, (highPriority) =>
          queueFetchSubjectDetails(
            bgmId,
            (data) => {
              if (data) {
                latestDetails = data;
                summaryEl.textContent = data.summary || '目前暫無簡介資訊。';
              }
              cardTaskMap.delete(card);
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
          cardTaskMap.delete(card);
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

  const getSeasonCacheKey = (year, month, region = browseRegion) => `${year}-${month}-${region}`;

  const getMergedSeasonEntries = (year, month) => {
    const key = getSeasonCacheKey(year, month, browseRegion);
    const isNonJpRegion = browseRegion === 'cn' || browseRegion === 'west';
    const completeData =
      completeCatalogEnabled || isNonJpRegion ? completeSeasonCache.get(key) : null;

    const mergedMap = new Map();
    const noIdEntries = [];

    if (completeData && Array.isArray(completeData.entries)) {
      completeData.entries.forEach((entry, idx) => {
        const id = getItemBgmId(entry.item);
        const enriched = { ...entry, _heatOrder: idx };
        if (id) mergedMap.set(id, enriched);
        else noIdEntries.push(enriched);
      });
    }

    // 國漫 / 歐美專區直接採用 Bangumi 官方地區標籤結果，不混入日本 bangumi-data
    if (isNonJpRegion) {
      return [...mergedMap.values(), ...noIdEntries];
    }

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
    const key = getSeasonCacheKey(currentYear, currentMonth, browseRegion);
    const seasonName = SEASON_NAMES[currentMonth] ?? '';
    const regionLabel = REGION_LABELS[browseRegion] ?? '日漫';
    const rawMerged = getMergedSeasonEntries(currentYear, currentMonth);
    const filtered = filterEntryList(rawMerged, {
      mediaType: browseMediaType,
      platform: browsePlatform,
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

    const isNonJpRegion = browseRegion === 'cn' || browseRegion === 'west';
    const completeData =
      completeCatalogEnabled || isNonJpRegion ? completeSeasonCache.get(key) : null;
    const totalHint =
      completeData && completeData.total > rawMerged.length
        ? `（Bangumi 該季${regionLabel}共 ${completeData.total} 部，已載入 ${rawMerged.length} 部）`
        : '';
    const filterNote =
      sorted.length !== rawMerged.length ? `，篩選後顯示 ${sorted.length} 部` : '';
    const loadingNote = isLoadingComplete ? ' · 正在補齊完整片單...' : '';

    setStatusMessage(
      `${currentYear} 年 ${seasonName}季（${regionLabel}）：已收錄 ${rawMerged.length} 部${filterNote}${totalHint}${loadingNote}`
    );

    const canLoadMore = Boolean((completeCatalogEnabled || isNonJpRegion) && completeData?.hasMore);
    dom.loadMoreWrap.hidden = !canLoadMore;
    if (canLoadMore) {
      dom.loadMoreBtn.disabled = false;
      dom.loadMoreBtn.textContent = `載入更多該季${regionLabel}條目（尚有 ${Math.max(0, completeData.total - completeData.offset)} 部）`;
    }

    updateSeasonStepButtons(true);
  };

  const loadCompleteSeasonData = async ({ append = false } = {}) => {
    const targetYear = currentYear;
    const targetMonth = currentMonth;
    const targetRegion = browseRegion;
    const key = getSeasonCacheKey(targetYear, targetMonth, targetRegion);
    const existing = completeSeasonCache.get(key);

    if (!append && existing) {
      renderBrowseGridFromMemory();
      return;
    }

    if (seasonFetchController) {
      seasonFetchController.abort();
    }
    const controller = new AbortController();
    seasonFetchController = controller;

    const offset = append && existing ? existing.offset : 0;
    if (append && dom.loadMoreBtn) {
      dom.loadMoreBtn.disabled = true;
      dom.loadMoreBtn.textContent = '正在載入更多...';
    }

    try {
      const res = await fetchSeasonCompleteFromBangumi(targetYear, targetMonth, {
        offset,
        limit: 50,
        sort: 'heat',
        region: targetRegion,
        signal: controller.signal,
      });
      if (controller.signal.aborted || currentMode !== 'browse') return;
      if (currentYear !== targetYear || currentMonth !== targetMonth || browseRegion !== targetRegion) {
        return;
      }

      const prevEntries = append && existing ? existing.entries : [];
      completeSeasonCache.set(key, {
        entries: [...prevEntries, ...res.entries],
        offset: offset + res.entries.length,
        total: res.total,
        hasMore: res.hasMore,
      });

      renderBrowseGridFromMemory();
    } catch (err) {
      if (controller.signal.aborted) return;
      console.warn('完整片單補齊失敗（保留 bangumi-data 清單）:', err);
      if (
        currentMode === 'browse' &&
        currentYear === targetYear &&
        currentMonth === targetMonth &&
        browseRegion === targetRegion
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
    hideRandomSpotlight();
    if (seasonFetchController) {
      seasonFetchController.abort();
      seasonFetchController = null;
    }

    const key = getSeasonCacheKey(currentYear, currentMonth, browseRegion);
    const isNonJpRegion = browseRegion === 'cn' || browseRegion === 'west';
    const needsCompleteFetch =
      (completeCatalogEnabled || isNonJpRegion) && !completeSeasonCache.has(key);

    renderBrowseGridFromMemory({ isLoadingComplete: needsCompleteFetch });

    if (needsCompleteFetch) {
      loadCompleteSeasonData({ append: false });
    }
  };

  // ============================================================================
  // Discover Mode (✨ 找番探索：題材 + 年代 + 評分 + 隱藏已看過 + 隨機抽番)
  // ============================================================================

  const renderDiscoverGrid = () => {
    const filtered = filterEntryList(discoverState.entries, {
      mediaType: discoverMediaType,
      hideWatched,
    });

    if (filtered.length === 0) {
      clearApiQueue();
      disconnectCardObserver();
      currentRenderedOpeners = [];
      dom.animeGrid.replaceChildren();
      setStatusMessage(
        discoverState.entries.length > 0
          ? '目前篩選條件（如隱藏已看過／類型）下無符合項目，可嘗試載入更多或放寬條件。'
          : '找不到符合條件的動畫，請嘗試調整題材或評分門檻。'
      );
    } else {
      renderEntryGrid(filtered);
      const regionText = REGION_LABELS[discoverRegion] ?? '日漫';
      const tagText = discoverTag ? `題材「${toTraditional(discoverTag)}」` : '全題材';
      setStatusMessage(
        `✨ 找番探索（${regionText} · ${tagText}）：共找到 ${discoverState.total.toLocaleString()} 部，目前顯示 ${filtered.length} 部`
      );
    }

    dom.bottomSeasonNav.hidden = true;
    dom.loadMoreWrap.hidden = !discoverState.hasMore;
    if (discoverState.hasMore) {
      dom.loadMoreBtn.disabled = false;
      dom.loadMoreBtn.textContent = '載入更多推薦動畫';
    }
    updateStickySeasonBar();
  };

  const runDiscoverQuery = async ({ append = false } = {}) => {
    if (discoverController) {
      discoverController.abort();
    }
    const controller = new AbortController();
    discoverController = controller;

    const offset = append ? discoverState.offset : 0;
    if (!append) {
      renderSkeletonGrid(8);
      setStatusMessage('✨ 正在探索高分動畫...');
    } else if (dom.loadMoreBtn) {
      dom.loadMoreBtn.disabled = true;
      dom.loadMoreBtn.textContent = '載入中...';
    }

    try {
      const res = await discoverAnimeSubjects({
        tags: discoverTag ? [discoverTag] : [],
        minRating: discoverMinRating,
        yearRange: discoverYearRange,
        sort: discoverSort,
        region: discoverRegion,
        offset,
        limit: 30,
        signal: controller.signal,
      });

      if (controller.signal.aborted || currentMode !== 'discover') return;

      const prevEntries = append ? discoverState.entries : [];
      discoverState = {
        entries: [...prevEntries, ...res.entries],
        offset: offset + res.entries.length,
        total: res.total,
        hasMore: res.hasMore,
        loaded: true,
      };

      renderDiscoverGrid();
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error('找番探索失敗:', err);
      dom.animeGrid.replaceChildren();
      setStatusMessage(`探索失敗：${err.message}`);
      dom.loadMoreWrap.hidden = true;
    } finally {
      if (discoverController === controller) {
        discoverController = null;
      }
    }
  };

  // ============================================================================
  // Search & Watchlist Modes
  // ============================================================================

  const renderSearchResults = (keyword, results, { isLocalFallback = false } = {}) => {
    lastSearchState = { keyword, results, isLocalFallback };
    dom.bottomSeasonNav.hidden = true;
    dom.loadMoreWrap.hidden = true;
    addSearchHistory(keyword);
    renderSearchHistory();
    syncSearchClearBtn();

    if (!results || results.length === 0) {
      clearApiQueue();
      disconnectCardObserver();
      currentRenderedOpeners = [];
      dom.animeGrid.replaceChildren();
      setStatusMessage(`找不到與「${keyword}」符合的動畫。`);
      return;
    }

    const fallbackHint = isLocalFallback ? '（API 忙碌，已自動切換為本機資料庫搜尋）' : '';
    setStatusMessage(`「${keyword}」找到 ${results.length} 筆搜尋結果${fallbackHint}：`);
    renderEntryGrid(results);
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

  const hideRandomSpotlight = () => {
    if (spotlightController) {
      spotlightController.abort();
      spotlightController = null;
    }
    activeSpotlightItem = null;
    lastSpotlightIndex = -1;
    if (dom.randomSpotlight) dom.randomSpotlight.hidden = true;
  };

  const syncSpotlightWatchButtons = (bgmId) => {
    if (!dom.spotlightPlanBtn || !dom.spotlightWatchedBtn) return;
    if (!bgmId) {
      dom.spotlightPlanBtn.hidden = true;
      dom.spotlightWatchedBtn.hidden = true;
      return;
    }
    dom.spotlightPlanBtn.hidden = false;
    dom.spotlightWatchedBtn.hidden = false;

    const status = getWatchStatus(bgmId);
    const isPlan = status === 'plan';
    const isWatched = status === 'watched';

    dom.spotlightPlanBtn.classList.toggle('active-plan', isPlan);
    dom.spotlightPlanBtn.textContent = isPlan ? '★ 已列想看' : '☆ 加入想看';

    dom.spotlightWatchedBtn.classList.toggle('active-watched', isWatched);
    dom.spotlightWatchedBtn.textContent = isWatched ? '✅ 已看過' : '✓ 標記已看過';
  };

  const applyDetailsToSpotlight = (data, dateStr, item) => {
    if (!dom.randomSpotlight || dom.randomSpotlight.hidden) return;
    if (data?.image) dom.spotlightImg.src = data.image;

    const metaParts = [formatCardMeta(dateStr, data, item)];
    if (typeof data?.rating === 'number' && data.rating > 0) {
      metaParts.unshift(`★ ${data.rating.toFixed(1)}`);
    }
    dom.spotlightMeta.textContent = metaParts.join(' · ');
    dom.spotlightSummary.textContent =
      data?.summary || (data?.needsTranslation ? '正在取得中文簡介...' : '目前暫無簡介資訊。');
  };

  const pickRandomFromCurrentView = async ({ scrollIntoViewIfHidden = false } = {}) => {
    if (currentRenderedEntries.length === 0) {
      showToast('目前清單沒有可抽的動畫喔！');
      return;
    }

    if (spotlightController) {
      spotlightController.abort();
      spotlightController = null;
    }

    let randomIdx = Math.floor(Math.random() * currentRenderedEntries.length);
    if (currentRenderedEntries.length > 1) {
      for (let i = 0; i < 5 && randomIdx === lastSpotlightIndex; i++) {
        randomIdx = Math.floor(Math.random() * currentRenderedEntries.length);
      }
    }
    lastSpotlightIndex = randomIdx;

    const { item, previewDetails } = currentRenderedEntries[randomIdx];
    const title = getChineseTitle(item);
    const originalTitle = item.title && item.title !== title ? item.title : '';
    const dateStr = item._dateStr ?? (item.begin ? item.begin.slice(0, 10) : '不詳');
    const bgmId = getItemBgmId(item);

    activeSpotlightItem = { index: randomIdx, bgmId, title, originalTitle, dateStr, item };

    dom.spotlightTitle.textContent = title;
    dom.spotlightImg.alt = title;
    dom.spotlightImg.src = previewDetails?.image || PLACEHOLDER_IMAGE;
    dom.spotlightMeta.textContent = formatCardMeta(dateStr, previewDetails, item);
    dom.spotlightSummary.textContent = previewDetails?.summary || '正在載入簡介...';

    const spotBadgeFrag = buildStreamingBadgeFragment(item.sites);
    if (spotBadgeFrag) {
      dom.spotlightLinks.replaceChildren(spotBadgeFrag);
      dom.spotlightLinks.hidden = false;
    } else {
      dom.spotlightLinks.replaceChildren();
      dom.spotlightLinks.hidden = true;
    }

    syncSpotlightWatchButtons(bgmId);
    dom.randomSpotlight.hidden = false;

    if (scrollIntoViewIfHidden) {
      const rect = dom.randomSpotlight.getBoundingClientRect();
      if (rect.top < 50 || rect.top > window.innerHeight - 100) {
        dom.randomSpotlight.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }

    if (!bgmId) {
      dom.spotlightSummary.textContent = '此動畫未關聯 Bangumi ID，暫無詳細簡介。';
      return;
    }

    const cached = getCachedSubject(bgmId);
    if (cached && !cached.needsTranslation) {
      applyDetailsToSpotlight(cached, dateStr, item);
      return;
    }

    if (previewDetails && !previewDetails.needsTranslation) {
      applyDetailsToSpotlight(previewDetails, dateStr, item);
      return;
    }

    const controller = new AbortController();
    spotlightController = controller;
    try {
      const liveData = await fetchSubjectDetailsLive(bgmId, dateStr, {
        signal: controller.signal,
        zhTitle: title,
        originalTitle,
      });
      if (controller.signal.aborted) return;
      applyDetailsToSpotlight(liveData, dateStr, item);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (!previewDetails?.summary) {
        dom.spotlightSummary.textContent = '暫無法載入詳細簡介。';
      }
    } finally {
      if (spotlightController === controller) {
        spotlightController = null;
      }
    }
  };

  const clearGrid = () => {
    clearApiQueue();
    disconnectCardObserver();
    hideRandomSpotlight();
    currentRenderedEntries = [];
    currentRenderedOpeners = [];
    dom.animeGrid.replaceChildren();
    dom.bottomSeasonNav.hidden = true;
    dom.loadMoreWrap.hidden = true;
    updateStickySeasonBar();
  };

  const switchMode = (mode, { silent = false, restoreScroll = true } = {}) => {
    if (currentMode === mode) return false;
    hideRandomSpotlight();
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

  const bindInternalControlEvents = () => {
    // 年份順／倒序切換
    dom.yearOrderToggleBtn?.addEventListener('click', toggleYearOrder);

    // 地區分類 Pills（Browse，預設日漫）
    dom.regionPills?.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-pill');
      if (!btn) return;
      const nextRegion = btn.dataset.region || 'jp';
      if (nextRegion === browseRegion) return;
      browseRegion = nextRegion;
      writePref(PREF_REGION_KEY, browseRegion);
      syncRegionPills();
      renderBrowseResults();
    });

    // 類型篩選 Pills（Browse）
    dom.mediaTypePills?.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-pill');
      if (!btn) return;
      const nextType = btn.dataset.type || 'all';
      if (nextType === browseMediaType) return;
      browseMediaType = nextType;
      dom.mediaTypePills.querySelectorAll('.filter-pill').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderBrowseGridFromMemory();
    });

    // 串流平台篩選 Pills（Browse）
    dom.platformPills?.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-pill');
      if (!btn) return;
      const nextPlatform = btn.dataset.platform || 'all';
      if (nextPlatform === browsePlatform) return;
      browsePlatform = nextPlatform;
      dom.platformPills.querySelectorAll('.filter-pill').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderBrowseGridFromMemory();
    });

    // 本季快篩輸入框（輕量防抖）
    let quickTimer = null;
    dom.quickFilterInput?.addEventListener('input', (e) => {
      clearTimeout(quickTimer);
      quickTimer = setTimeout(() => {
        browseQuickQuery = e.target.value || '';
        renderBrowseGridFromMemory();
      }, 150);
    });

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

    // 週曆星期篩選列
    dom.weekdayTabs?.addEventListener('click', (e) => {
      const btn = e.target.closest('.weekday-pill');
      if (!btn) return;
      const nextDay = btn.dataset.weekday ?? 'all';
      if (String(nextDay) === String(selectedWeekday)) return;
      selectedWeekday = nextDay;
      renderBrowseGridFromMemory();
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

    // 隨機抽番按鈕（頁內直接展開推薦卡，不跳彈窗）
    dom.browseRandomBtn?.addEventListener('click', () => pickRandomFromCurrentView());
    dom.discoverRandomBtn?.addEventListener('click', () => pickRandomFromCurrentView());
    dom.watchlistRandomBtn?.addEventListener('click', () => pickRandomFromCurrentView());
    dom.stickyRandomBtn?.addEventListener('click', () =>
      pickRandomFromCurrentView({ scrollIntoViewIfHidden: true })
    );
    dom.spotlightRerollBtn?.addEventListener('click', () => pickRandomFromCurrentView());
    dom.spotlightCloseBtn?.addEventListener('click', hideRandomSpotlight);
    dom.spotlightDetailBtn?.addEventListener('click', () => {
      if (!activeSpotlightItem) return;
      const opener = currentRenderedOpeners[activeSpotlightItem.index];
      if (typeof opener === 'function') opener(false);
    });

    const onSpotlightWatchToggle = (targetStatus) => {
      if (!activeSpotlightItem?.bgmId) return;
      const { bgmId, title, originalTitle, dateStr, item } = activeSpotlightItem;
      const next = toggleWatchWithToast(
        {
          bgmId,
          title,
          originalTitle,
          begin: dateStr !== '不詳' ? dateStr : '',
          type: item.type || '',
          sites: item.sites,
        },
        targetStatus
      );
      handleGlobalWatchChange(bgmId, next);
    };
    dom.spotlightPlanBtn?.addEventListener('click', () => onSpotlightWatchToggle('plan'));
    dom.spotlightWatchedBtn?.addEventListener('click', () => onSpotlightWatchToggle('watched'));

    // 黏性導覽列 & 懸浮回頂部
    dom.stickyPrevBtn?.addEventListener('click', () => stepSeason(-1, { scrollToTop: true }));
    dom.stickyNextBtn?.addEventListener('click', () => stepSeason(1, { scrollToTop: true }));
    dom.stickyTopBtn?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    dom.floatingTopBtn?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

    // 找番探索控制項
    dom.discoverTagPills?.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-pill');
      if (!btn) return;
      const nextTag = btn.dataset.tag ?? '';
      if (nextTag === discoverTag && discoverState.loaded) return;
      discoverTag = nextTag;
      dom.discoverTagPills.querySelectorAll('.filter-pill').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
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

    // 載入更多按鈕（完整片單／找番探索共用）
    dom.loadMoreBtn?.addEventListener('click', () => {
      if (currentMode === 'browse') loadCompleteSeasonData({ append: true });
      else if (currentMode === 'discover') runDiscoverQuery({ append: true });
    });

    // 我的追番子篩選 & 匯出／匯入 JSON
    dom.watchlistFilterPills?.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-pill');
      if (!btn) return;
      const nextFilter = btn.dataset.watchFilter || 'all';
      if (nextFilter === watchlistFilter) return;
      watchlistFilter = nextFilter;
      dom.watchlistFilterPills.querySelectorAll('.filter-pill').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderWatchlistResults();
    });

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
    setOnStateChange,
    initUI,
    bindInternalControlEvents,
    setAnimeDatabase,
    selectSeason,
    handleYearChange,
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
