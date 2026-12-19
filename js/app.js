(() => {
  'use strict';

  const { clearApiQueue, fetchAnimeDatabase, searchAnimeSubjects } = window.NaniAnime.api;
  const {
    clearGrid,
    closeDetailModal,
    dom,
    getCurrentMode,
    goToCurrentSeason,
    handleYearChange,
    initUI,
    isModalOpen,
    renderSearchResults,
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
  clearGrid();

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
  dom.closeModal.addEventListener('click', closeDetailModal);
  dom.modal.addEventListener('click', (e) => {
    if (e.target === dom.modal) closeDetailModal();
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
    setStatusMessage('正在載入最新版動畫資料庫...');

    const [, dbResult] = await Promise.allSettled([initOpenCC(), fetchAnimeDatabase()]);

    if (dbResult.status === 'fulfilled') {
      setAnimeDatabase(dbResult.value);
    } else {
      console.error('載入失敗:', dbResult.reason);
      setStatusMessage(`載入失敗：${dbResult.reason?.message ?? '未知錯誤'}，請重新整理頁面。`);
    }
  } catch (err) {
    console.error('啟動錯誤:', err);
    setStatusMessage(`啟動錯誤：${err.message}`);
  }
};

bootstrap();
})();
