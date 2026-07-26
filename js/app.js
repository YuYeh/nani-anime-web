// 事件監聽與切換 Tabs
tabBrowseBtn.addEventListener('click', () => {
  if (currentMode === 'browse') return;
  currentMode = 'browse';
  tabBrowseBtn.classList.add('active');
  tabSearchBtn.classList.remove('active');
  paneBrowse.classList.add('active');
  paneSearch.classList.remove('active');
  statusMessage.textContent = '';
  updateMonthStatuses();
  renderBrowseResults();
});

tabSearchBtn.addEventListener('click', () => {
  if (currentMode === 'search') return;
  currentMode = 'search';
  tabSearchBtn.classList.add('active');
  tabBrowseBtn.classList.remove('active');
  paneSearch.classList.add('active');
  paneBrowse.classList.remove('active');
  statusMessage.textContent = '在上方搜尋欄輸入名稱進行搜尋。';
  clearApiQueue();
  animeGrid.innerHTML = '';
});

yearSelect.addEventListener('change', (e) => {
  currentYear = Number(e.target.value);
  updateMonthStatuses();

  const activeBtn = document.querySelector('.month-btn.active');
  if (activeBtn?.classList.contains('disabled')) {
    const firstAvailableBtn = document.querySelector('.month-btn:not(.disabled)');
    if (firstAvailableBtn) {
      document.querySelectorAll('.month-btn').forEach(b => b.classList.remove('active'));
      firstAvailableBtn.classList.add('active');
      currentMonth = Number(firstAvailableBtn.dataset.month);
    }
  }

  renderBrowseResults();
});

searchBtn.addEventListener('click', searchAnime);
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') searchAnime();
});

closeModal.addEventListener('click', () => {
  modal.classList.remove('active');
});
modal.addEventListener('click', (e) => {
  if (e.target === modal) modal.classList.remove('active');
});

// 啟動主流程
try {
  initYearSelect();
  initMonthTabs();
  loadDatabase();
} catch (err) {
  console.error('啟動錯誤:', err);
  document.getElementById('statusMessage').textContent = `啟動錯誤：${err.message}`;
}
