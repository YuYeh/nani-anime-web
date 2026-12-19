(() => {
  'use strict';

  const {
    clearApiQueue,
    prioritizeSubjectDetails,
    queueFetchSubjectDetails,
  } = window.NaniAnime.api;
  const { closeDetailModal, isModalOpen, openDetailModal } = window.NaniAnime.modal;
  const {
    getAvailableSeasons,
    getSeasonItems,
    getSiteMeta,
    getYearQuarterCounts,
    getYearRange,
    setDatabase,
  } = window.NaniAnime.store;
  const {
    PLACEHOLDER_IMAGE,
    SEASON_LIST,
    SEASON_NAMES,
    buildStreamingLinks,
    cleanupCorruptCache,
    getCachedSubject,
    getChineseTitle,
    getCurrentYearAndQuarter,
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
  };

  // ============================================================================
  // View State
  // ============================================================================

  let resolvedTodaySeason = getCurrentYearAndQuarter();
  let currentMode = 'browse';
  let currentYear = resolvedTodaySeason.year;
  let currentMonth = resolvedTodaySeason.month;
  let lastSearchState = null; // { keyword: string, results: Array<{ item, previewDetails }> }

  // 視窗驅動懶佇列：進入視窗上下 600px 才排入 API 佇列，大幅減少無效請求與限流風險
  let cardObserver = null;
  let cardPendingMap = new WeakMap();
  let cardTaskMap = new WeakMap();

  const disconnectCardObserver = () => {
    if (cardObserver) {
      cardObserver.disconnect();
      cardObserver = null;
    }
    cardPendingMap = new WeakMap();
    cardTaskMap = new WeakMap();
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
  // Status & Navigation Controls
  // ============================================================================

  const setStatusMessage = (text) => {
    dom.statusMessage.textContent = text;
  };

  const getCurrentMode = () => currentMode;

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
      ? `下一季 (${formatSeasonShort(next)})`
      : '下一季 ▶';

    dom.bottomSeasonNav.hidden = !(currentMode === 'browse' && hasItems);
  };

  const syncMonthButtonsActive = () => {
    dom.monthTabs.querySelectorAll('.month-btn').forEach((btn) => {
      const m = Number(btn.dataset.month);
      const isActive = m === currentMonth;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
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
    const seasons = getAvailableSeasons();
    const uniqueYears = [...new Set(seasons.map((s) => s.year))].sort((a, b) => b - a);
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
      btn.dataset.month = String(month);
      btn.setAttribute('aria-pressed', String(month === currentMonth));

      const labelSpan = document.createElement('span');
      labelSpan.textContent = label;
      const countSpan = document.createElement('span');
      countSpan.className = 'month-count';
      btn.append(labelSpan, countSpan);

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
    const quarterCounts = getYearQuarterCounts(currentYear);

    dom.monthTabs.querySelectorAll('.month-btn').forEach((btn) => {
      const q = Number(btn.dataset.month);
      const count = quarterCounts[q] ?? 0;
      const isEmpty = count === 0;
      btn.classList.toggle('disabled', isEmpty);
      btn.disabled = isEmpty;

      const countSpan = btn.querySelector('.month-count');
      if (countSpan) {
        countSpan.textContent = count > 0 ? String(count) : '';
      }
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

  const setAnimeDatabase = (dbPayload, { preserveSelection = false } = {}) => {
    setDatabase(dbPayload);
    const seasons = getAvailableSeasons();
    const range = getYearRange();

    if (range && dom.headerSubtitle) {
      dom.headerSubtitle.textContent = `${range.minYear} ~ ${range.maxYear} 歷年新番季度分類瀏覽（Bangumi API）`;
    }

    if (seasons.length > 0 && !preserveSelection) {
      resolvedTodaySeason = resolveDefaultSeason(seasons);
      currentYear = resolvedTodaySeason.year;
      currentMonth = resolvedTodaySeason.month;
    }

    rebuildYearSelect();
    updateMonthStatuses();
    syncMonthButtonsActive();

    if (currentMode === 'browse') {
      renderBrowseResults();
    }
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
    if (getAvailableSeasons().length === 0) return;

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
  // Skeleton Grid
  // ============================================================================

  const renderSkeletonGrid = (count = 8) => {
    clearApiQueue();
    disconnectCardObserver();
    dom.bottomSeasonNav.hidden = true;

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

  // ============================================================================
  // Card Creation (XSS-safe DOM APIs, Rating Badges & Official zh-Hant Lock)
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

  const formatCardMeta = (dateStr, data) => {
    const parts = [`首播：${dateStr}`];
    if (data?.platform && data.platform !== 'TV 動畫') {
      parts.push(toTraditional(data.platform));
    }
    const epsNum = Number(data?.eps);
    if (Number.isFinite(epsNum) && epsNum > 0) {
      parts.push(`${epsNum} 話`);
    }
    return parts.join(' · ');
  };

  const createAnimeCard = (item, initialDetails = null) => {
    const card = document.createElement('div');
    card.className = 'anime-card';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');

    const hasOfficialHant = Boolean(item.titleTranslate?.['zh-Hant']?.[0]);
    const title = getChineseTitle(item);
    const originalTitle = item.title && item.title !== title ? item.title : '';
    const dateStr = item._dateStr ?? (item.begin ? item.begin.slice(0, 10) : '不詳');

    const bgmSite = item.sites?.find((s) => s.site === 'bangumi');
    const bgmId = bgmSite?.id ? String(bgmSite.id) : null;

    card.setAttribute('aria-label', `查看「${title}」詳細資訊`);

    // Image wrapper + rating badge
    const imgWrapper = document.createElement('div');
    imgWrapper.className = 'image-wrapper skeleton';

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
    titleEl.dataset.rawTitle = item.titleTranslate?.['zh-Hant']?.[0] ?? item.titleTranslate?.['zh-Hans']?.[0] ?? item.title ?? '';

    const metaEl = document.createElement('div');
    metaEl.className = 'anime-meta';
    metaEl.textContent = `首播：${dateStr}`;

    const summaryEl = document.createElement('p');
    summaryEl.className = 'anime-summary';
    summaryEl.textContent = '正在載入簡介...';

    infoEl.append(titleEl, metaEl, summaryEl);

    // External streaming badges (shared helper)
    const streamingLinks = buildStreamingLinks(item.sites, getSiteMeta());
    if (streamingLinks.length > 0) {
      const linksContainer = document.createElement('div');
      linksContainer.className = 'anime-links';

      streamingLinks.forEach(({ label, url }) => {
        const link = document.createElement('a');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'link-badge';
        link.textContent = label;
        linksContainer.appendChild(link);
      });

      infoEl.appendChild(linksContainer);
    }

    card.append(imgWrapper, infoEl);

    let latestDetails = initialDetails;

    const openCardModal = () => {
      const currentTitle = titleEl.textContent || title;
      const loadedSrc = img.classList.contains('loaded') ? img.currentSrc || img.src : '';
      openDetailModal({
        bgmId,
        title: currentTitle,
        originalTitle,
        fallbackDate: dateStr,
        fallbackDetails: latestDetails,
        fallbackImageSrc: loadedSrc,
        sites: item.sites,
        triggerElement: card,
      });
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

        // 若條目已有 bangumi-data 台灣官方 zh-Hant 譯名，絕不被 Bangumi 大陸譯名覆蓋
        if (!hasOfficialHant && data.title) {
          const nextTitle = toTraditional(data.title);
          titleEl.textContent = nextTitle;
          titleEl.dataset.rawTitle = data.title;
          img.alt = nextTitle;
          card.setAttribute('aria-label', `查看「${nextTitle}」詳細資訊`);
        }

        applyImageToCard(img, imgWrapper, data.image);
        metaEl.textContent = formatCardMeta(dateStr, data);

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

    // Search mode: initial preview data already available
    if (initialDetails) {
      applyDetails(initialDetails);
      if (initialDetails.needsTranslation) {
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

    // Browse mode: immediate cache hit skips observer & network queue
    const cached = getCachedSubject(bgmId);
    if (cached && !cached.needsTranslation) {
      applyDetails(cached);
      return card;
    }

    // 視窗驅動懶佇列：卡片進入視窗附近 600px 時才發送 API 請求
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

  /**
   * OpenCC 非阻塞載入完成後，重新將已顯示卡片的標題與摘要轉為繁體中文
   */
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
  // Browse & Search Grid Rendering
  // ============================================================================

  const renderBrowseResults = () => {
    clearApiQueue();
    disconnectCardObserver();

    const seasonName = SEASON_NAMES[currentMonth] ?? '';
    const filtered = getSeasonItems(currentYear, currentMonth);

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
    dom.paneBrowse.hidden = !isBrowse;
    dom.paneSearch.classList.toggle('active', !isBrowse);
    dom.paneSearch.hidden = isBrowse;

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
    renderSkeletonGrid,
    renderBrowseResults,
    renderSearchResults,
    refreshTitlesAfterOpenCC,
    clearGrid,
    switchMode,
    isModalOpen,
    closeDetailModal,
    openDetailModal,
  };
})();
