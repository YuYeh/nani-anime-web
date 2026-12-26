(() => {
  'use strict';

  const { clearApiQueue, loadAnimeDatabase, searchAnimeSubjects } = window.NaniAnime.api;
  const { dom: modalDom, showToast } = window.NaniAnime.modal;
  const { searchLocalDatabase } = window.NaniAnime.store;
  const {
    bindInternalControlEvents,
    closeDetailModal,
    dom,
    getCurrentMode,
    getLastSearchKeyword,
    getLastSearchState,
    goToCurrentSeason,
    initUI,
    isModalOpen,
    refreshTitlesAfterOpenCC,
    renderBrowseResults,
    renderSearchResults,
    renderSkeletonGrid,
    selectSeason,
    setAnimeDatabase,
    setOnSearchPageRequest,
    setOnStateChange,
    setStatusMessage,
    stepSeason,
    switchMode,
  } = window.NaniAnime.ui;
  const {
    clearAllSubjectCache,
    getAppSettings,
    getCachedSubject,
    initOpenCC,
    saveAppSettings,
  } = window.NaniAnime.utils;

  let searchAbortController = null;
  let isApplyingHash = false;

  const cancelOngoingSearch = () => {
    if (searchAbortController) {
      searchAbortController.abort();
      searchAbortController = null;
    }
  };

  // ============================================================================
  // URL Hash Two-Way State Sync (Compatible with file:// and GitHub Pages)
  // ============================================================================

  const parseAppHash = () => {
    const raw = (window.location.hash || '').replace(/^#/, '').trim();
    if (!raw) return null;

    if (raw === 'discover') return { mode: 'discover' };
    if (raw === 'watchlist') return { mode: 'watchlist' };

    const seasonMatch = raw.match(/^season=(\d{4})-(\d{1,2})$/);
    if (seasonMatch) {
      return {
        mode: 'browse',
        year: Number(seasonMatch[1]),
        month: Number(seasonMatch[2]),
      };
    }

    const searchMatch = raw.match(/^search=(.+)$/);
    if (searchMatch) {
      try {
        return { mode: 'search', keyword: decodeURIComponent(searchMatch[1]) };
      } catch {
        return { mode: 'search', keyword: searchMatch[1] };
      }
    }

    return null;
  };

  const syncHashFromState = ({ mode, year, month, keyword }) => {
    if (isApplyingHash) return;
    let nextHash = '';
    if (mode === 'browse' && year && month) {
      nextHash = `#season=${year}-${month}`;
    } else if (mode === 'discover') {
      nextHash = '#discover';
    } else if (mode === 'watchlist') {
      nextHash = '#watchlist';
    } else if (mode === 'search' && keyword) {
      nextHash = `#search=${encodeURIComponent(keyword)}`;
    } else if (mode === 'search') {
      nextHash = '#search';
    }

    if (nextHash && window.location.hash !== nextHash) {
      try {
        history.replaceState(history.state, '', nextHash);
      } catch {
        window.location.hash = nextHash;
      }
    }
  };

  const applyHashState = (parsed) => {
    if (!parsed) return;
    isApplyingHash = true;
    try {
      if (parsed.mode === 'browse' && parsed.year && parsed.month) {
        switchMode('browse', { silent: true, restoreScroll: false });
        selectSeason(parsed.year, parsed.month, { silent: true });
      } else if (parsed.mode === 'discover') {
        switchMode('discover', { silent: true, restoreScroll: false });
      } else if (parsed.mode === 'watchlist') {
        switchMode('watchlist', { silent: true, restoreScroll: false });
      } else if (parsed.mode === 'search') {
        switchMode('search', { silent: true, restoreScroll: false });
        if (parsed.keyword) {
          dom.searchInput.value = parsed.keyword;
          handleSearch();
        }
      }
    } finally {
      isApplyingHash = false;
    }
  };

  // ============================================================================
  // Search with Local Database Offline Fallback
  // ============================================================================

  const SEARCH_PAGE_SIZE = 60;

  const handleSearch = async ({ page = 1, append = false } = {}) => {
    const keyword = dom.searchInput.value.trim();
    if (!keyword) {
      setStatusMessage('請先輸入動畫關鍵字！');
      dom.searchInput.focus();
      return;
    }

    const prevState = getLastSearchState();
    if (
      !append &&
      page === 1 &&
      getCurrentMode() === 'search' &&
      keyword === getLastSearchKeyword() &&
      prevState?.startPage === 1 &&
      prevState?.endPage === 1 &&
      !searchAbortController
    ) {
      return;
    }

    cancelOngoingSearch();
    clearApiQueue();
    if (!append) {
      renderSkeletonGrid(8);
      setStatusMessage(page > 1 ? `正在載入第 ${page} 頁搜尋結果...` : '搜尋中...');
    } else if (dom.loadMoreBtn) {
      dom.loadMoreBtn.disabled = true;
      dom.loadMoreBtn.textContent = `正在載入 +${SEARCH_PAGE_SIZE} 部...`;
    }

    const controller = new AbortController();
    searchAbortController = controller;
    dom.searchBtn.disabled = true;

    try {
      const offset = (page - 1) * SEARCH_PAGE_SIZE;
      const res = await searchAnimeSubjects(keyword, {
        offset,
        batchSize: SEARCH_PAGE_SIZE,
        signal: controller.signal,
      });
      if (controller.signal.aborted || getCurrentMode() !== 'search') return;

      const combinedResults =
        append && prevState?.keyword === keyword
          ? [...prevState.results, ...res.entries]
          : res.entries;
      const startPage = append && prevState?.keyword === keyword ? prevState.startPage : page;
      const endPage = page;

      renderSearchResults(keyword, combinedResults, {
        isLocalFallback: false,
        total: res.total,
        hasMore: res.hasMore,
        startPage,
        endPage,
        appendedEntries: append && prevState?.keyword === keyword ? res.entries : null,
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      console.warn('Bangumi 搜尋 API 失敗，改用本機資料庫降級搜尋:', err);

      if (append && prevState) {
        renderSearchResults(keyword, prevState.results, {
          isLocalFallback: prevState.isLocalFallback,
          total: prevState.total,
          hasMore: prevState.hasMore,
          startPage: prevState.startPage,
          endPage: prevState.endPage,
        });
        return;
      }

      const localItems = searchLocalDatabase(keyword, SEARCH_PAGE_SIZE);
      if (localItems.length > 0) {
        const localEntries = localItems.map((item) => {
          const bgmSite = item.sites?.find((s) => s.site === 'bangumi');
          const bgmId = bgmSite?.id ? String(bgmSite.id) : null;
          const cached = bgmId ? getCachedSubject(bgmId) : null;
          return {
            item,
            previewDetails: cached && !cached.needsTranslation ? cached : null,
          };
        });
        renderSearchResults(keyword, localEntries, {
          isLocalFallback: true,
          total: localEntries.length,
          hasMore: false,
          startPage: 1,
          endPage: 1,
        });
      } else {
        setStatusMessage(`搜尋失敗：${err.message}`);
      }
    } finally {
      if (searchAbortController === controller) {
        searchAbortController = null;
        dom.searchBtn.disabled = false;
      }
    }
  };

  // ============================================================================
  // Theme Toggle (Dark / Light) & TMDB Settings Modal
  // ============================================================================

  const containerEl = document.querySelector('.container');
  const themeToggleBtn = document.getElementById('themeToggleBtn');
  const settingsBtn = document.getElementById('settingsBtn');
  const settingsModal = document.getElementById('settingsModal');
  const closeSettingsModalBtn = document.getElementById('closeSettingsModal');
  const tmdbTokenInput = document.getElementById('tmdbTokenInput');
  const preferTmdbCheckbox = document.getElementById('preferTmdbCheckbox');
  const saveSettingsBtn = document.getElementById('saveSettingsBtn');
  const clearSubjectCacheBtn = document.getElementById('clearSubjectCacheBtn');

  const syncThemeButton = () => {
    if (!themeToggleBtn) return;
    const isLight = document.documentElement.dataset.theme === 'light';
    themeToggleBtn.textContent = isLight ? '🌙' : '☀️';
    themeToggleBtn.title = isLight ? '切換為深色主題' : '切換為淺色主題';
    themeToggleBtn.setAttribute('aria-label', themeToggleBtn.title);
  };

  const toggleTheme = () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('nani_theme', next);
    } catch {
      // ignore storage errors
    }
    syncThemeButton();
    showToast(next === 'light' ? '☀️ 已切換為淺色主題' : '🌙 已切換為深色主題');
  };

  const isSettingsModalOpen = () => Boolean(settingsModal?.classList.contains('active'));

  const openSettingsModal = () => {
    if (!settingsModal) return;
    const settings = getAppSettings();
    if (tmdbTokenInput) tmdbTokenInput.value = settings.tmdbToken;
    if (preferTmdbCheckbox) preferTmdbCheckbox.checked = settings.preferTmdbSummary;

    settingsModal.classList.add('active');
    settingsModal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    if (containerEl) containerEl.inert = true;
    tmdbTokenInput?.focus();
  };

  const closeSettingsModal = () => {
    if (!isSettingsModalOpen()) return;
    settingsModal.classList.remove('active');
    settingsModal.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('modal-open');
    if (containerEl) containerEl.inert = false;
    settingsBtn?.focus();
  };

  // ============================================================================
  // Event Bindings & Global Keyboard Shortcuts
  // ============================================================================

  const isTypingElement = (el) => {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  };

  const bindEvents = () => {
    bindInternalControlEvents();
    setOnStateChange(syncHashFromState);
    setOnSearchPageRequest(({ page, append }) => handleSearch({ page, append }));

    // 主導覽頁籤
    dom.tabBrowseBtn.addEventListener('click', () => {
      cancelOngoingSearch();
      dom.searchBtn.disabled = false;
      switchMode('browse');
    });

    dom.tabDiscoverBtn.addEventListener('click', () => {
      cancelOngoingSearch();
      dom.searchBtn.disabled = false;
      switchMode('discover');
    });

    dom.tabSearchBtn.addEventListener('click', () => {
      switchMode('search');
    });

    dom.tabWatchlistBtn.addEventListener('click', () => {
      cancelOngoingSearch();
      dom.searchBtn.disabled = false;
      switchMode('watchlist');
    });

    // Tablist 左右方向鍵支援（無障礙規範）
    const navTabs = [dom.tabBrowseBtn, dom.tabDiscoverBtn, dom.tabSearchBtn, dom.tabWatchlistBtn];
    navTabs.forEach((tab, idx) => {
      tab.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        const nextIdx = (idx + (e.key === 'ArrowRight' ? 1 : -1) + navTabs.length) % navTabs.length;
        navTabs[nextIdx].focus();
        navTabs[nextIdx].click();
      });
    });

    // 季度切換（頂部與底部；年份選擇由 ui.js 年份彈出面板處理）
    dom.prevSeasonBtn.addEventListener('click', () => stepSeason(-1));
    dom.nextSeasonBtn.addEventListener('click', () => stepSeason(1));
    dom.currentSeasonBtn.addEventListener('click', () => goToCurrentSeason());

    dom.bottomPrevSeasonBtn.addEventListener('click', () => stepSeason(-1, { scrollToTop: true }));
    dom.bottomNextSeasonBtn.addEventListener('click', () => stepSeason(1, { scrollToTop: true }));
    dom.backToTopBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // 搜尋
    dom.searchBtn.addEventListener('click', () => handleSearch());
    dom.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleSearch();
    });

    // 彈窗關閉（點擊背景遮罩或舞台空白處皆可關閉）
    modalDom.closeModal.addEventListener('click', () => closeDetailModal());
    modalDom.modal.addEventListener('click', (e) => {
      if (e.target === modalDom.modal || e.target === modalDom.modalStage) {
        closeDetailModal();
      }
    });

    // 主題切換與設定彈窗
    syncThemeButton();
    themeToggleBtn?.addEventListener('click', toggleTheme);
    settingsBtn?.addEventListener('click', openSettingsModal);
    closeSettingsModalBtn?.addEventListener('click', closeSettingsModal);
    settingsModal?.addEventListener('click', (e) => {
      if (e.target === settingsModal) closeSettingsModal();
    });

    saveSettingsBtn?.addEventListener('click', () => {
      const token = tmdbTokenInput?.value?.trim() || '';
      const prefer = Boolean(preferTmdbCheckbox?.checked);
      saveAppSettings({ tmdbToken: token, preferTmdbSummary: prefer });
      clearAllSubjectCache();
      closeSettingsModal();
      showToast(token ? '✅ 已儲存 TMDB 設定並重整簡介快取' : '✅ 已儲存設定');
      if (getCurrentMode() === 'browse') renderBrowseResults();
    });

    clearSubjectCacheBtn?.addEventListener('click', () => {
      const count = clearAllSubjectCache();
      showToast(`🗑️ 已清除 ${count} 筆簡介快取`);
      if (getCurrentMode() === 'browse') renderBrowseResults();
    });

    // 全域鍵盤快捷鍵
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (isSettingsModalOpen()) {
          closeSettingsModal();
          return;
        }
        if (isModalOpen()) {
          closeDetailModal();
          return;
        }
      }

      if (isModalOpen() || isSettingsModalOpen() || isTypingElement(document.activeElement)) return;

      if (e.key === '/') {
        e.preventDefault();
        switchMode('search');
        dom.searchInput.focus();
        dom.searchInput.select();
      } else if (getCurrentMode() === 'browse') {
        if (e.key === '[' || (e.altKey && e.key === 'ArrowLeft')) {
          e.preventDefault();
          stepSeason(-1);
        } else if (e.key === ']' || (e.altKey && e.key === 'ArrowRight')) {
          e.preventDefault();
          stepSeason(1);
        }
      }
    });

    // 監聽手動修改網址 Hash
    window.addEventListener('hashchange', () => {
      if (isApplyingHash) return;
      const parsed = parseAppHash();
      if (parsed) applyHashState(parsed);
    });
  };

  // ============================================================================
  // Analytics (GoatCounter — GitHub Pages Only, Zero Requests on Local file://)
  // ============================================================================

  const initAnalytics = () => {
    if (window.location.hostname !== 'yuyeh.github.io') return;
    if (document.querySelector('script[data-goatcounter]')) return;

    const script = document.createElement('script');
    script.dataset.goatcounter = 'https://nani-anime-web.goatcounter.com/count';
    script.async = true;
    script.src = 'https://gc.zgo.at/count.js';
    document.head.appendChild(script);
  };

  // ============================================================================
  // Bootstrap
  // ============================================================================

  const bootstrap = async () => {
    try {
      initAnalytics();
      initUI();
      bindEvents();
      renderSkeletonGrid(8);
      setStatusMessage('正在載入動畫資料庫...');

      const initialHash = parseAppHash();
      const openCCPromise = initOpenCC();

      const { data: dbPayload } = await loadAnimeDatabase({
        onBackgroundUpdate: (fresh) => {
          setAnimeDatabase(fresh, { preserveSelection: true });
        },
      });

      const initialSeasonOverride =
        initialHash?.mode === 'browse' && initialHash.year && initialHash.month
          ? { year: initialHash.year, month: initialHash.month }
          : null;

      setAnimeDatabase(dbPayload, { initialSeasonOverride });

      if (initialHash && initialHash.mode !== 'browse') {
        applyHashState(initialHash);
      }

      openCCPromise.then((ready) => {
        if (ready) refreshTitlesAfterOpenCC();
      });
    } catch (err) {
      console.error('載入失敗:', err);
      setStatusMessage(`載入失敗：${err?.message ?? '未知錯誤'}，請重新整理頁面。`);
    }
  };

  bootstrap();
})();
