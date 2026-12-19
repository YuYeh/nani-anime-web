(() => {
  'use strict';

  const {
    clearApiQueue,
    fetchSubjectDetailsLive,
    prioritizeSubjectDetails,
    queueFetchSubjectDetails,
  } = window.NaniAnime.api;
  const {
    PLACEHOLDER_IMAGE,
    SEASON_LIST,
    SEASON_NAMES,
    cleanupCorruptCache,
    getCachedSubject,
    getChineseTitle,
    getCurrentYearAndQuarter,
    parseSummaryAndOriginal,
    sanitizeExternalUrl,
    setCachedSubject,
    toTraditional,
  } = window.NaniAnime.utils;

// ============================================================================
// DOM Element References
// ============================================================================

const dom = {
  headerSubtitle: document.getElementById('headerSubtitle'),
  tabBrowseBtn: document.getElementById('tabBrowseBtn'),
  tabSearchBtn: document.getElementById('tabSearchBtn'),
  paneBrowse: document.getElementById('paneBrowse'),
  paneSearch: document.getElementById('paneSearch'),
  yearSelect: document.getElementById('yearSelect'),
  monthTabs: document.getElementById('monthTabs'),
  prevSeasonBtn: document.getElementById('prevSeasonBtn'),
  nextSeasonBtn: document.getElementById('nextSeasonBtn'),
  currentSeasonBtn: document.getElementById('currentSeasonBtn'),
  bottomSeasonNav: document.getElementById('bottomSeasonNav'),
  bottomPrevSeasonBtn: document.getElementById('bottomPrevSeasonBtn'),
  backToTopBtn: document.getElementById('backToTopBtn'),
  bottomNextSeasonBtn: document.getElementById('bottomNextSeasonBtn'),
  searchInput: document.getElementById('searchInput'),
  searchBtn: document.getElementById('searchBtn'),
  animeGrid: document.getElementById('animeGrid'),
  statusMessage: document.getElementById('statusMessage'),
  modal: document.getElementById('detailModal'),
  closeModal: document.getElementById('closeModal'),
  modalTitle: document.getElementById('modalTitle'),
  modalSubtitle: document.getElementById('modalSubtitle'),
  modalDate: document.getElementById('modalDate'),
  modalRating: document.getElementById('modalRating'),
  modalEps: document.getElementById('modalEps'),
  modalType: document.getElementById('modalType'),
  modalImg: document.getElementById('modalImg'),
  modalSummary: document.getElementById('modalSummary'),
};

const ALLOWED_SITES = {
  bahamut: '動畫瘋',
  bilibili: 'B站',
  netflix: 'Netflix',
  iqiyi: '愛奇藝',
  muse: '木棉花',
  ani_one: 'Ani-One',
};

// ============================================================================
// View State
// ============================================================================

let rawAnimeList = [];
let siteMeta = {};
let availableSeasons = []; // sorted ascending: [{ year, month }, ...]
let resolvedTodaySeason = getCurrentYearAndQuarter();

let currentMode = 'browse';
let currentYear = resolvedTodaySeason.year;
let currentMonth = resolvedTodaySeason.month;

let lastSearchState = null; // { keyword: string, results: Array<{ item, previewDetails }> }
let activeModalController = null;
let lastFocusedElement = null;

// IntersectionObserver 視窗優先調度（全部卡片自動背景預載，進入視窗者自動插隊最優先）
let cardObserver = null;
const cardTaskMap = new WeakMap();

const getQuarterFromMonth = (month) => {
  if (month >= 1 && month <= 3) return 1;
  if (month >= 4 && month <= 6) return 4;
  if (month >= 7 && month <= 9) return 7;
  if (month >= 10 && month <= 12) return 10;
  return null;
};

const disconnectCardObserver = () => {
  if (cardObserver) {
    cardObserver.disconnect();
    cardObserver = null;
  }
};

const ensureCardObserver = () => {
  if (cardObserver) return cardObserver;
  if (typeof IntersectionObserver === 'undefined') return null;

  cardObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const card = entry.target;
        const task = cardTaskMap.get(card);
        if (task) {
          prioritizeSubjectDetails(task);
        }
        cardObserver?.unobserve(card);
      });
    },
    { rootMargin: '200px 0px' }
  );

  return cardObserver;
};

// ============================================================================
// Status & Navigation Controls
// ============================================================================

const setStatusMessage = (text) => {
  dom.statusMessage.textContent = text;
};

const getCurrentMode = () => currentMode;

const buildAvailableSeasons = (items) => {
  const keySet = new Set();
  const seasons = [];
  const maxYear = new Date().getFullYear() + 2;

  items.forEach((item) => {
    if (!item._year || item._year < 1900 || item._year > maxYear) return;
    const quarter = getQuarterFromMonth(item._month);
    if (!quarter) return;
    const key = `${item._year}-${quarter}`;
    if (!keySet.has(key)) {
      keySet.add(key);
      seasons.push({ year: item._year, month: quarter });
    }
  });

  seasons.sort((a, b) => (a.year !== b.year ? a.year - b.year : a.month - b.month));
  return seasons;
};

const resolveDefaultSeason = (seasons) => {
  const today = getCurrentYearAndQuarter();
  if (seasons.length === 0) return today;

  const todayCode = today.year * 100 + today.month;
  const exact = seasons.find((s) => s.year === today.year && s.month === today.month);
  if (exact) return exact;

  // 若當季尚無資料，選取最接近且不晚於當季的季度；否則取最新一季
  for (let i = seasons.length - 1; i >= 0; i--) {
    if (seasons[i].year * 100 + seasons[i].month <= todayCode) {
      return seasons[i];
    }
  }
  return seasons[seasons.length - 1];
};

const getAdjacentSeasons = (year, month) => {
  if (availableSeasons.length === 0) {
    return { prev: null, next: null };
  }

  const targetCode = year * 100 + month;
  const exactIdx = availableSeasons.findIndex((s) => s.year === year && s.month === month);

  if (exactIdx !== -1) {
    return {
      prev: exactIdx > 0 ? availableSeasons[exactIdx - 1] : null,
      next: exactIdx < availableSeasons.length - 1 ? availableSeasons[exactIdx + 1] : null,
    };
  }

  let prev = null;
  let next = null;
  for (const s of availableSeasons) {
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
  const { prev, next } = getAdjacentSeasons(currentYear, currentMonth);
  const isAtToday =
    currentYear === resolvedTodaySeason.year && currentMonth === resolvedTodaySeason.month;

  dom.prevSeasonBtn.disabled = !prev;
  dom.prevSeasonBtn.title = prev ? `切換至 ${formatSeasonShort(prev)}` : '已是資料庫最早一季';

  dom.nextSeasonBtn.disabled = !next;
  dom.nextSeasonBtn.title = next ? `切換至 ${formatSeasonShort(next)}` : '已是資料庫最新一季';

  dom.currentSeasonBtn.disabled = isAtToday || availableSeasons.length === 0;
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

  dom.bottomSeasonNav.hidden = !(currentMode === 'browse' && hasItems);
};

const syncMonthButtonsActive = () => {
  dom.monthTabs.querySelectorAll('.month-btn').forEach((btn) => {
    const m = Number(btn.dataset.month);
    btn.classList.toggle('active', m === currentMonth);
  });
};

const initYearSelect = () => {
  const maxYear = new Date().getFullYear() + 1;
  const fragment = document.createDocumentFragment();
  for (let y = maxYear; y >= 1970; y--) {
    const opt = document.createElement('option');
    opt.value = String(y);
    opt.textContent = `${y} 年`;
    if (y === currentYear) opt.selected = true;
    fragment.appendChild(opt);
  }
  dom.yearSelect.replaceChildren(fragment);
};

const rebuildYearSelect = () => {
  const uniqueYears = [...new Set(availableSeasons.map((s) => s.year))].sort((a, b) => b - a);
  if (uniqueYears.length === 0) return;

  const fragment = document.createDocumentFragment();
  uniqueYears.forEach((y) => {
    const opt = document.createElement('option');
    opt.value = String(y);
    opt.textContent = `${y} 年`;
    if (y === currentYear) opt.selected = true;
    fragment.appendChild(opt);
  });
  dom.yearSelect.replaceChildren(fragment);

  if (!uniqueYears.includes(currentYear)) {
    currentYear = uniqueYears[0];
  }
  dom.yearSelect.value = String(currentYear);
};

const initMonthTabs = () => {
  const fragment = document.createDocumentFragment();
  SEASON_LIST.forEach(({ month, label }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `month-btn${month === currentMonth ? ' active' : ''}`;
    btn.textContent = label;
    btn.dataset.month = String(month);

    btn.addEventListener('click', () => {
      if (btn.classList.contains('disabled')) return;
      currentMonth = month;
      syncMonthButtonsActive();
      renderBrowseResults();
    });

    fragment.appendChild(btn);
  });
  dom.monthTabs.replaceChildren(fragment);
};

const updateMonthStatuses = () => {
  const quarterCounts = { 1: 0, 4: 0, 7: 0, 10: 0 };

  for (const item of rawAnimeList) {
    if (item._year !== currentYear) continue;
    const q = getQuarterFromMonth(item._month);
    if (q) quarterCounts[q] += 1;
  }

  dom.monthTabs.querySelectorAll('.month-btn').forEach((btn) => {
    const q = Number(btn.dataset.month);
    const isEmpty = quarterCounts[q] === 0;
    btn.classList.toggle('disabled', isEmpty);
    btn.disabled = isEmpty;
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
  updateSeasonStepButtons(false);
};

const setAnimeDatabase = ({ items, siteMeta: nextSiteMeta }) => {
  rawAnimeList = items;
  siteMeta = nextSiteMeta;
  availableSeasons = buildAvailableSeasons(rawAnimeList);

  if (availableSeasons.length > 0) {
    const minYear = availableSeasons[0].year;
    const maxYear = availableSeasons[availableSeasons.length - 1].year;
    if (dom.headerSubtitle) {
      dom.headerSubtitle.textContent = `${minYear} ~ ${maxYear} 歷年新番季度分類瀏覽（Bangumi API）`;
    }

    resolvedTodaySeason = resolveDefaultSeason(availableSeasons);
    currentYear = resolvedTodaySeason.year;
    currentMonth = resolvedTodaySeason.month;
  }

  rebuildYearSelect();
  updateMonthStatuses();
  syncMonthButtonsActive();
  renderBrowseResults();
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

  if (scrollToTop) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
};

const goToCurrentSeason = ({ scrollToTop = false } = {}) => {
  if (availableSeasons.length === 0) return;

  currentYear = resolvedTodaySeason.year;
  currentMonth = resolvedTodaySeason.month;
  dom.yearSelect.value = String(currentYear);
  updateMonthStatuses();
  syncMonthButtonsActive();
  renderBrowseResults();

  if (scrollToTop) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
};

// ============================================================================
// Card Creation (XSS-safe DOM APIs & Viewport Lazy Loading)
// ============================================================================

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

const createStreamingLinkBadge = (siteEntry) => {
  const label = ALLOWED_SITES[siteEntry.site];
  if (!label) return null;

  let rawUrl = siteEntry.url;
  if (!rawUrl && siteMeta[siteEntry.site]?.urlTemplate) {
    rawUrl = siteMeta[siteEntry.site].urlTemplate
      .replaceAll('{{id}}', siteEntry.id)
      .replaceAll('{id}', siteEntry.id);
  }
  rawUrl ??= `https://bangumi.tv/subject/${siteEntry.id}`;

  const safeUrl = sanitizeExternalUrl(rawUrl);
  if (!safeUrl) return null;

  const link = document.createElement('a');
  link.href = safeUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.className = 'link-badge';
  link.textContent = label;
  return link;
};

const createAnimeCard = (item, initialDetails = null) => {
  const card = document.createElement('div');
  card.className = 'anime-card';
  card.tabIndex = 0;
  card.setAttribute('role', 'button');

  const title = getChineseTitle(item);
  const originalTitle = item.title && item.title !== title ? item.title : '';
  const dateStr = item._dateStr ?? (item.begin ? item.begin.slice(0, 10) : '不詳');

  const bgmSite = item.sites?.find((s) => s.site === 'bangumi');
  const bgmId = bgmSite?.id ? String(bgmSite.id) : null;

  card.setAttribute('aria-label', `查看「${title}」詳細資訊`);

  // Image wrapper
  const imgWrapper = document.createElement('div');
  imgWrapper.className = 'image-wrapper skeleton';

  const img = document.createElement('img');
  img.alt = title;
  img.decoding = 'async';
  imgWrapper.appendChild(img);

  // Info container
  const infoEl = document.createElement('div');
  infoEl.className = 'anime-info';

  const titleEl = document.createElement('h3');
  titleEl.className = 'anime-title';
  titleEl.textContent = title;

  const metaEl = document.createElement('div');
  metaEl.className = 'anime-meta';
  metaEl.textContent = `首播：${dateStr}`;

  const summaryEl = document.createElement('p');
  summaryEl.className = 'anime-summary';
  summaryEl.textContent = '正在載入簡介...';

  infoEl.append(titleEl, metaEl, summaryEl);

  // External streaming badges
  if (Array.isArray(item.sites) && item.sites.length > 0) {
    const linksContainer = document.createElement('div');
    linksContainer.className = 'anime-links';

    item.sites.forEach((siteEntry) => {
      const badge = createStreamingLinkBadge(siteEntry);
      if (badge) linksContainer.appendChild(badge);
    });

    if (linksContainer.childElementCount > 0) {
      infoEl.appendChild(linksContainer);
    }
  }

  card.append(imgWrapper, infoEl);

  // Details state reference for modal fallback
  let latestDetails = initialDetails;

  const openCardModal = () => {
    const currentTitle = titleEl.textContent || title;
    openDetailModal(bgmId, currentTitle, originalTitle, dateStr, latestDetails, card);
  };

  card.addEventListener('click', (e) => {
    if (e.target.closest('.link-badge')) return;
    openCardModal();
  });

  card.addEventListener('keydown', (e) => {
    if (e.target !== card) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openCardModal();
    }
  });

  const applyDetails = (data) => {
    if (data) {
      latestDetails = data;
      if (data.title) {
        const nextTitle = toTraditional(data.title);
        titleEl.textContent = nextTitle;
        img.alt = nextTitle;
        card.setAttribute('aria-label', `查看「${nextTitle}」詳細資訊`);
      }
      applyImageToCard(img, imgWrapper, data.image);
      summaryEl.textContent = data.summary || '目前暫無簡介資訊。';
    } else {
      applyImageToCard(img, imgWrapper, PLACEHOLDER_IMAGE);
      summaryEl.textContent = '無法取得詳細資料。';
    }
  };

  // No Bangumi ID
  if (!bgmId) {
    applyImageToCard(img, imgWrapper, PLACEHOLDER_IMAGE);
    summaryEl.textContent = '此動畫未關聯 Bangumi ID，無法取得簡介。';
    return card;
  }

  // Search mode: initial preview data already available
  if (initialDetails) {
    applyDetails(initialDetails);
    if (initialDetails.needsTranslation) {
      const task = queueFetchSubjectDetails(
        bgmId,
        (data) => {
          if (data) {
            latestDetails = data;
            summaryEl.textContent = data.summary;
          }
          cardTaskMap.delete(card);
        },
        { existingData: initialDetails }
      );
      if (task) {
        const observer = ensureCardObserver();
        if (observer) {
          cardTaskMap.set(card, task);
          observer.observe(card);
        }
      }
    }
    return card;
  }

  // Browse mode: check complete cache immediately before queueing
  const cached = getCachedSubject(bgmId);
  if (cached && !cached.needsTranslation) {
    applyDetails(cached);
    return card;
  }

  // 全部卡片自動進入並行佇列背景預載；若使用者捲動到該卡片則自動插隊優先載入
  const task = queueFetchSubjectDetails(bgmId, (data) => {
    applyDetails(data);
    cardTaskMap.delete(card);
  });

  if (task) {
    const observer = ensureCardObserver();
    if (observer) {
      cardTaskMap.set(card, task);
      observer.observe(card);
    }
  }

  return card;
};

// ============================================================================
// Browse & Search Grid Rendering
// ============================================================================

const renderBrowseResults = () => {
  clearApiQueue();
  disconnectCardObserver();

  const targetMonths = [currentMonth, currentMonth + 1, currentMonth + 2];
  const seasonName = SEASON_NAMES[currentMonth] ?? '';

  const filtered = rawAnimeList.filter(
    (item) => item._year === currentYear && targetMonths.includes(item._month)
  );

  filtered.sort((a, b) => a._ts - b._ts);

  if (filtered.length === 0) {
    dom.animeGrid.replaceChildren();
    setStatusMessage(`${currentYear} 年 ${seasonName}季 (自 ${currentMonth} 月起) 暫無新番記錄。`);
    updateSeasonStepButtons(false);
    return;
  }

  setStatusMessage(
    `已列出 ${currentYear} 年 ${seasonName}季新番 (自 ${currentMonth} 月起) 共 ${filtered.length} 部動畫：`
  );

  const fragment = document.createDocumentFragment();
  filtered.forEach((item) => {
    fragment.appendChild(createAnimeCard(item));
  });
  dom.animeGrid.replaceChildren(fragment);

  updateSeasonStepButtons(true);
};

const renderSearchResults = (keyword, results) => {
  clearApiQueue();
  disconnectCardObserver();

  lastSearchState = { keyword, results };
  dom.bottomSeasonNav.hidden = true;

  if (!results || results.length === 0) {
    dom.animeGrid.replaceChildren();
    setStatusMessage(`找不到與「${keyword}」符合的動畫。`);
    return;
  }

  setStatusMessage(`「${keyword}」找到 ${results.length} 筆搜尋結果：`);

  const fragment = document.createDocumentFragment();
  results.forEach(({ item, previewDetails }) => {
    fragment.appendChild(createAnimeCard(item, previewDetails));
  });
  dom.animeGrid.replaceChildren(fragment);
};

const clearGrid = () => {
  clearApiQueue();
  disconnectCardObserver();
  dom.animeGrid.replaceChildren();
  dom.bottomSeasonNav.hidden = true;
};

const switchMode = (mode) => {
  if (currentMode === mode) return false;
  currentMode = mode;

  const isBrowse = mode === 'browse';
  dom.tabBrowseBtn.classList.toggle('active', isBrowse);
  dom.tabBrowseBtn.setAttribute('aria-selected', String(isBrowse));
  dom.tabSearchBtn.classList.toggle('active', !isBrowse);
  dom.tabSearchBtn.setAttribute('aria-selected', String(!isBrowse));

  dom.paneBrowse.classList.toggle('active', isBrowse);
  dom.paneSearch.classList.toggle('active', !isBrowse);

  if (isBrowse) {
    updateMonthStatuses();
    renderBrowseResults();
  } else {
    clearApiQueue();
    disconnectCardObserver();
    dom.bottomSeasonNav.hidden = true;

    if (lastSearchState) {
      dom.searchInput.value = lastSearchState.keyword;
      renderSearchResults(lastSearchState.keyword, lastSearchState.results);
    } else {
      dom.animeGrid.replaceChildren();
      setStatusMessage('在上方搜尋欄輸入名稱進行搜尋。');
    }
  }

  return true;
};

// ============================================================================
// Detail Modal (AbortController, Scroll Lock, Focus Restoration)
// ============================================================================

const applyDataToModal = (data, fallbackDate) => {
  const platformText = toTraditional(data.platform);
  dom.modalImg.src = data.image || PLACEHOLDER_IMAGE;
  dom.modalDate.textContent = data.date || fallbackDate;
  dom.modalRating.textContent = `${data.rating} ★`;
  dom.modalEps.textContent = data.eps;
  dom.modalType.textContent = platformText || 'TV 動畫';
  dom.modalSummary.textContent = data.summary || '目前暫無簡介資訊。';
};

const isModalOpen = () => dom.modal.classList.contains('active');

const closeDetailModal = () => {
  if (!isModalOpen()) return;

  if (activeModalController) {
    activeModalController.abort();
    activeModalController = null;
  }

  dom.modal.classList.remove('active');
  dom.modal.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('modal-open');

  if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
    lastFocusedElement.focus();
  }
  lastFocusedElement = null;
};

const openDetailModal = async (
  bgmId,
  title,
  originalTitle,
  fallbackDate,
  fallbackDetails = null,
  triggerElement = null
) => {
  if (activeModalController) {
    activeModalController.abort();
    activeModalController = null;
  }

  lastFocusedElement = triggerElement ?? document.activeElement;

  dom.modalTitle.textContent = title;
  dom.modalSubtitle.textContent = originalTitle;
  dom.modalImg.alt = title;
  dom.modalImg.src = PLACEHOLDER_IMAGE;
  dom.modalDate.textContent = fallbackDate;
  dom.modalRating.textContent = '--';
  dom.modalEps.textContent = '--';
  dom.modalType.textContent = 'TV 動畫';
  dom.modalSummary.textContent = '載入中...';

  dom.modal.classList.add('active');
  dom.modal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');
  dom.closeModal.focus();

  // 無 Bangumi ID 時直接顯示提示，絕不發送 /subjects/null 請求
  if (!bgmId) {
    dom.modalSummary.textContent = '此動畫未關聯 Bangumi 條目，暫無詳細資料。';
    return;
  }

  const cached = getCachedSubject(bgmId);
  if (cached && !cached.needsTranslation) {
    applyDataToModal(cached, fallbackDate);
    return;
  }

  const controller = new AbortController();
  activeModalController = controller;
  const { signal } = controller;

  try {
    if (fallbackDetails) {
      applyDataToModal(fallbackDetails, fallbackDate);
      if (fallbackDetails.needsTranslation) {
        dom.modalSummary.textContent = `${fallbackDetails.summary}\n\n（正在翻譯簡介...）`;
        const translatedSummary = await parseSummaryAndOriginal(fallbackDetails.rawSummary, {
          signal,
        });
        if (signal.aborted) return;

        const completed = {
          ...fallbackDetails,
          summary: translatedSummary,
          needsTranslation: false,
        };
        setCachedSubject(bgmId, completed);
        applyDataToModal(completed, fallbackDate);
      }
      return;
    }

    const data = await fetchSubjectDetailsLive(bgmId, fallbackDate, { signal });
    if (signal.aborted) return;
    applyDataToModal(data, fallbackDate);
  } catch (err) {
    if (signal.aborted) return;
    console.warn('載入詳情失敗:', err);
    dom.modalSummary.textContent = '無法取得詳細資訊。';
  } finally {
    if (activeModalController === controller) {
      activeModalController = null;
    }
  }
};

  window.NaniAnime = window.NaniAnime || {};
  window.NaniAnime.ui = {
    dom,
    setStatusMessage,
    getCurrentMode,
    updateMonthStatuses,
    initUI,
    setAnimeDatabase,
    handleYearChange,
    stepSeason,
    goToCurrentSeason,
    renderBrowseResults,
    renderSearchResults,
    clearGrid,
    switchMode,
    isModalOpen,
    closeDetailModal,
    openDetailModal,
  };
})();
