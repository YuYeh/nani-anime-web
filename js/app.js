(() => {
  'use strict';

  const { clearApiQueue, loadAnimeDatabase, searchAnimeSubjects } = window.NaniAnime.api;
  const { dom: modalDom } = window.NaniAnime.modal;
  const {
    closeDetailModal,
    dom,
    getCurrentMode,
    goToCurrentSeason,
    handleYearChange,
    initUI,
    isModalOpen,
    refreshTitlesAfterOpenCC,
    renderSearchResults,
    renderSkeletonGrid,
    setAnimeDatabase,
    setStatusMessage,
    stepSeason,
    switchMode,
  } = window.NaniAnime.ui;
  const { initOpenCC } = window.NaniAnime.utils;

  let searchAbortController = null;

  const cancelOngoingSearch = () => {
    if (searchAbortController) {
      searchAbortController.abort();
      searchAbortController = null;
    }
  };

  const handleSearch = async () => {
    const keyword = dom.searchInput.value.trim();
    if (!keyword) {
      setStatusMessage('請先輸入動畫關鍵字！');
      dom.searchInput.focus();
      return;
    }

    cancelOngoingSearch();
    clearApiQueue();
    renderSkeletonGrid(8);

    const controller = new AbortController();
    searchAbortController = controller;
    setStatusMessage('搜尋中...');
    dom.searchBtn.disabled = true;

    try {
      const results = await searchAnimeSubjects(keyword, { signal: controller.signal });
      if (controller.signal.aborted || getCurrentMode() !== 'search') return;
      renderSearchResults(keyword, results);
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error('搜尋失敗:', err);
      setStatusMessage(`錯誤：${err.message}`);
    } finally {
      if (searchAbortController === controller) {
        searchAbortController = null;
        dom.searchBtn.disabled = false;
      }
    }
  };

  const bindEvents = () => {
    // 主導覽頁籤
    dom.tabBrowseBtn.addEventListener('click', () => {
      cancelOngoingSearch();
      dom.searchBtn.disabled = false;
      switchMode('browse');
    });

    dom.tabSearchBtn.addEventListener('click', () => {
      switchMode('search');
    });

    // Tablist 左右方向鍵支援（無障礙規範）
    const navTabs = [dom.tabBrowseBtn, dom.tabSearchBtn];
    navTabs.forEach((tab, idx) => {
      tab.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        const nextIdx = (idx + (e.key === 'ArrowRight' ? 1 : -1) + navTabs.length) % navTabs.length;
        navTabs[nextIdx].focus();
        navTabs[nextIdx].click();
      });
    });

    // 年份與季度切換（頂部與底部）
    dom.yearSelect.addEventListener('change', (e) => {
      handleYearChange(e.target.value);
    });

    dom.prevSeasonBtn.addEventListener('click', () => stepSeason(-1));
    dom.nextSeasonBtn.addEventListener('click', () => stepSeason(1));
    dom.currentSeasonBtn.addEventListener('click', () => goToCurrentSeason());

    dom.bottomPrevSeasonBtn.addEventListener('click', () => stepSeason(-1, { scrollToTop: true }));
    dom.bottomNextSeasonBtn.addEventListener('click', () => stepSeason(1, { scrollToTop: true }));
    dom.backToTopBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // 搜尋
    dom.searchBtn.addEventListener('click', handleSearch);
    dom.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleSearch();
    });

    // 彈窗關閉與鍵盤支援
    modalDom.closeModal.addEventListener('click', closeDetailModal);
    modalDom.modal.addEventListener('click', (e) => {
      if (e.target === modalDom.modal) closeDetailModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isModalOpen()) {
        closeDetailModal();
      }
    });
  };

  const bootstrap = async () => {
    try {
      initUI();
      bindEvents();
      renderSkeletonGrid(8);
      setStatusMessage('正在載入動畫資料庫...');

      // OpenCC 非阻塞載入：不卡住 IndexedDB 快取首屏渲染
      const openCCPromise = initOpenCC();

      const { data: dbPayload } = await loadAnimeDatabase({
        onBackgroundUpdate: (fresh) => {
          setAnimeDatabase(fresh, { preserveSelection: true });
        },
      });

      setAnimeDatabase(dbPayload);

      // 若 OpenCC 稍後才載入完成，自動補刷當前可見卡片文字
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
