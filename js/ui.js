// DOM 元素綁定
const tabBrowseBtn = document.getElementById('tabBrowseBtn');
const tabSearchBtn = document.getElementById('tabSearchBtn');
const paneBrowse = document.getElementById('paneBrowse');
const paneSearch = document.getElementById('paneSearch');
const yearSelect = document.getElementById('yearSelect');
const monthTabs = document.getElementById('monthTabs');
const searchInput = document.getElementById('searchInput');
const searchBtn = document.getElementById('searchBtn');
const animeGrid = document.getElementById('animeGrid');
const statusMessage = document.getElementById('statusMessage');

const modal = document.getElementById('detailModal');
const closeModal = document.getElementById('closeModal');
const modalTitle = document.getElementById('modalTitle');
const modalSubtitle = document.getElementById('modalSubtitle');
const modalDate = document.getElementById('modalDate');
const modalRating = document.getElementById('modalRating');
const modalEps = document.getElementById('modalEps');
const modalType = document.getElementById('modalType');
const modalImg = document.getElementById('modalImg');
const modalSummary = document.getElementById('modalSummary');

// 當前視圖狀態
let currentMode = 'browse';
let currentYear = 2026;
let currentMonth = 7;

/**
 * 初始化年份下拉式選單 (1970 - 2026)
 */
const initYearSelect = () => {
  yearSelect.innerHTML = '';
  for (let y = 2026; y >= 1970; y--) {
    const opt = document.createElement('option');
    opt.value = y;
    opt.textContent = `${y} 年`;
    if (y === currentYear) opt.selected = true;
    yearSelect.appendChild(opt);
  }
};

/**
 * 根據載入的 rawAnimeList 動態重建年份選單
 */
const rebuildYearSelect = () => {
  const years = rawAnimeList
    .map(item => parseBeginDate(item.begin)?.year)
    .filter(y => y && y >= 1900 && y <= new Date().getFullYear() + 2);

  const uniqueYears = [...new Set(years)].sort((a, b) => b - a);

  if (uniqueYears.length === 0) return;

  yearSelect.innerHTML = '';
  uniqueYears.forEach(y => {
    const opt = document.createElement('option');
    opt.value = y;
    opt.textContent = `${y} 年`;
    if (y === currentYear) opt.selected = true;
    yearSelect.appendChild(opt);
  });

  if (!uniqueYears.includes(currentYear)) {
    currentYear = uniqueYears[0];
    yearSelect.value = currentYear;
  }
};

/**
 * 初始化季度月份頁籤 (1, 4, 7, 10月)
 */
const initMonthTabs = () => {
  monthTabs.innerHTML = '';
  const seasons = [
    { m: 1, label: '1 月 (冬)' },
    { m: 4, label: '4 月 (春)' },
    { m: 7, label: '7 月 (夏)' },
    { m: 10, label: '10 月 (秋)' }
  ];

  seasons.forEach(({ m, label }) => {
    const btn = document.createElement('button');
    btn.className = `month-btn ${m === currentMonth ? 'active' : ''}`;
    btn.textContent = label;
    btn.dataset.month = m;

    btn.addEventListener('click', () => {
      if (btn.classList.contains('disabled')) return;
      document.querySelectorAll('.month-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentMonth = m;
      renderBrowseResults();
    });

    monthTabs.appendChild(btn);
  });
};

/**
 * 檢查目前年份各季有無資料，無資料按鈕顯示為 disabled
 */
const updateMonthStatuses = () => {
  const yearItems = rawAnimeList.filter(item => parseBeginDate(item.begin)?.year === currentYear);

  const quarterCounts = { 1: 0, 4: 0, 7: 0, 10: 0 };
  yearItems.forEach(item => {
    const m = parseBeginDate(item.begin)?.month;
    if (m >= 1 && m <= 3) quarterCounts[1]++;
    else if (m >= 4 && m <= 6) quarterCounts[4]++;
    else if (m >= 7 && m <= 9) quarterCounts[7]++;
    else if (m >= 10 && m <= 12) quarterCounts[10]++;
  });

  document.querySelectorAll('.month-btn').forEach(btn => {
    const q = Number(btn.dataset.month);
    btn.classList.toggle('disabled', quarterCounts[q] === 0);
  });
};

/**
 * 根據 currentYear 和 currentMonth 渲染動畫卡片
 */
const renderBrowseResults = () => {
  clearApiQueue();
  animeGrid.innerHTML = '';

  const targetMonths = [currentMonth, currentMonth + 1, currentMonth + 2];
  const seasonNames = { 1: '冬', 4: '春', 7: '夏', 10: '秋' };
  const seasonName = seasonNames[currentMonth] ?? '';

  const filtered = rawAnimeList.filter(item => {
    const dateInfo = parseBeginDate(item.begin);
    return dateInfo?.year === currentYear && targetMonths.includes(dateInfo.month);
  });

  filtered.sort((a, b) => new Date(a.begin) - new Date(b.begin));

  if (filtered.length === 0) {
    statusMessage.textContent = `${currentYear} 年 ${seasonName}季 (自 ${currentMonth} 月起) 暫無新番記錄。`;
    return;
  }

  statusMessage.textContent = `已列出 ${currentYear} 年 ${seasonName}季新番 (自 ${currentMonth} 月起) 共 ${filtered.length} 部動畫：`;

  filtered.forEach(item => {
    const card = createAnimeCard(item);
    animeGrid.appendChild(card);
  });
};

/**
 * 生成單個動畫卡片 DOM 節點
 */
const createAnimeCard = (item) => {
  const card = document.createElement('div');
  card.className = 'anime-card';

  const title = getChineseTitle(item);
  const originalTitle = item.title !== title ? item.title : '';
  const dateStr = item.begin ? item.begin.slice(0, 10) : '不詳';

  const bgmSite = item.sites?.find(s => s.site === 'bangumi');
  const bgmId = bgmSite?.id ?? null;

  let linksHtml = '';
  if (item.sites) {
    const allowedSites = {
      'bahamut': '動畫瘋',
      'bilibili': 'B站',
      'netflix': 'Netflix',
      'iqiyi': '愛奇藝',
      'muse': '木棉花',
      'ani_one': 'Ani-One'
    };
    item.sites.forEach(s => {
      if (allowedSites[s.site]) {
        let url = s.url;
        if (!url && siteMeta[s.site]?.urlTemplate) {
          url = siteMeta[s.site].urlTemplate.replaceAll('{{id}}', s.id).replaceAll('{id}', s.id);
        }
        url ??= `https://bangumi.tv/subject/${s.id}`;
        linksHtml += `<a href="${url}" target="_blank" rel="noopener noreferrer" class="link-badge" onclick="event.stopPropagation()">${allowedSites[s.site]}</a>`;
      }
    });
  }

  card.innerHTML = `
    <div class="image-wrapper skeleton">
      <img src="" alt="${title}">
    </div>
    <div class="anime-info">
      <h3 class="anime-title">${title}</h3>
      <div class="anime-meta">📅 首播：${dateStr}</div>
      <p class="anime-summary">正在載入簡介...</p>
      ${linksHtml ? `<div class="anime-links">${linksHtml}</div>` : ''}
    </div>
  `;

  const imgWrapper = card.querySelector('.image-wrapper');
  const img = card.querySelector('img');
  const summaryEl = card.querySelector('.anime-summary');
  const titleEl = card.querySelector('.anime-title');

  card.addEventListener('click', () => {
    const currentTitle = titleEl?.textContent ?? title;
    openDetailModal(bgmId, currentTitle, originalTitle, dateStr);
  });

  if (bgmId) {
    queueFetchSubjectDetails(bgmId, (data) => {
      if (data) {
        if (data.title && titleEl) {
          titleEl.textContent = toTraditional(data.title);
        }
        img.src = data.image;
        img.onload = () => {
          img.classList.add('loaded');
          imgWrapper.classList.remove('skeleton');
        };
        if (img.complete) {
          img.classList.add('loaded');
          imgWrapper.classList.remove('skeleton');
        }

        summaryEl.textContent = data.summary;
      } else {
        img.src = 'https://via.placeholder.com/150x210?text=No+Image';
        img.classList.add('loaded');
        imgWrapper.classList.remove('skeleton');
        summaryEl.textContent = '無法取得詳細資料。';
      }
    });
  } else {
    img.src = 'https://via.placeholder.com/150x210?text=No+Image';
    img.classList.add('loaded');
    imgWrapper.classList.remove('skeleton');
    summaryEl.textContent = '此動畫未關聯 Bangumi ID，無法取得簡介。';
  }

  return card;
};

/**
 * 開啟詳情 Modal 彈窗
 */
const openDetailModal = (bgmId, title, originalTitle, fallbackDate) => {
  modalTitle.textContent = title;
  modalSubtitle.textContent = originalTitle;
  modalImg.src = '';
  modalDate.textContent = fallbackDate;
  modalRating.textContent = '--';
  modalEps.textContent = '--';
  modalType.textContent = 'TV 動畫';
  modalSummary.textContent = '載入中...';

  modal.classList.add('active');

  const cached = localStorage.getItem(`bgm_v7_subject_${bgmId}`);
  if (cached) {
    const data = JSON.parse(cached);
    const pText = toTraditional(data.platform);
    modalImg.src = data.image;
    modalDate.textContent = data.date ? data.date : fallbackDate;
    modalRating.textContent = `${data.rating} ★`;
    modalEps.textContent = data.eps;
    modalType.textContent = pText ? pText : 'TV 動畫';
    modalSummary.textContent = data.summary;
  } else {
    fetchSubjectDetailsLive(bgmId, fallbackDate);
  }
};
