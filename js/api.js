// 狀態變數與資料庫
let rawAnimeList = [];
let siteMeta = {};

// 非同步佇列系統（限制對 Bangumi API 的調用頻率）
const apiQueue = [];
let isProcessingQueue = false;

/**
 * 載入 bangumi-data 資料庫
 */
const loadDatabase = async () => {
  try {
    statusMessage.textContent = '正在載入最新版動畫資料庫...';
    const response = await fetch('https://cdn.jsdelivr.net/npm/bangumi-data@0.3/dist/data.json');
    if (!response.ok) throw new Error('CDN 伺服器無回應');
    const data = await response.json();
    rawAnimeList = data.items ?? [];
    siteMeta = data.siteMeta ?? {};
    statusMessage.textContent = '資料庫載入完成！';

    rebuildYearSelect();
    updateMonthStatuses();
    renderBrowseResults();
  } catch (error) {
    console.error('載入失敗:', error);
    statusMessage.textContent = `載入失敗：${error.message}，請重新整理頁面。`;
  }
};

/**
 * 將條目抓取需求推入 Queue，若有快取直接觸發 callback
 */
const queueFetchSubjectDetails = (id, callback) => {
  const cached = localStorage.getItem(`bgm_v7_subject_${id}`);
  if (cached) {
    callback(JSON.parse(cached));
    return;
  }
  apiQueue.push({ id, callback });
  processApiQueue();
};

/**
 * 處理非同步 API 佇列，固定 200ms 間隔防破防
 */
const processApiQueue = async () => {
  if (isProcessingQueue || apiQueue.length === 0) return;
  isProcessingQueue = true;

  const { id, callback } = apiQueue.shift();

  try {
    const cached = localStorage.getItem(`bgm_v7_subject_${id}`);
    if (cached) {
      callback(JSON.parse(cached));
      isProcessingQueue = false;
      setTimeout(processApiQueue, 30);
      return;
    }

    const res = await fetch(`https://api.bgm.tv/v0/subjects/${id}`);
    if (!res.ok) throw new Error('API 回傳錯誤');
    const details = await res.json();
    const data = normalizeSubjectData(details);

    data.summary = await parseSummaryAndOriginal(data.rawSummary);

    localStorage.setItem(`bgm_v7_subject_${id}`, JSON.stringify(data));
    callback(data);
  } catch (err) {
    console.warn(`無法取得條目 ID ${id}:`, err);
    callback(null);
  }

  setTimeout(() => {
    isProcessingQueue = false;
    processApiQueue();
  }, 200);
};

/**
 * 清空當前待處理的 API 佇列
 */
const clearApiQueue = () => {
  apiQueue.length = 0;
};

/**
 * 即時抓取特定 ID 詳情（用於 Modal 打開時）
 */
const fetchSubjectDetailsLive = async (id, fallbackDate) => {
  try {
    const res = await fetch(`https://api.bgm.tv/v0/subjects/${id}`);
    if (!res.ok) throw new Error();
    const details = await res.json();
    const data = normalizeSubjectData(details, fallbackDate);

    data.summary = await parseSummaryAndOriginal(data.rawSummary);

    localStorage.setItem(`bgm_v7_subject_${id}`, JSON.stringify(data));

    modalImg.src = data.image;
    modalDate.textContent = data.date;
    modalRating.textContent = `${data.rating} ★`;
    modalEps.textContent = data.eps;
    modalType.textContent = toTraditional(data.platform);
    modalSummary.textContent = data.summary;
  } catch (err) {
    modalSummary.textContent = '無法取得詳細資訊。';
  }
};

/**
 * 使用最新官方 Bangumi OpenAPI v0 高效搜尋接口
 */
const searchAnime = async () => {
  const keyword = searchInput.value.trim();
  if (!keyword) {
    statusMessage.textContent = '請先輸入動畫關鍵字！';
    return;
  }

  clearApiQueue();
  statusMessage.textContent = '搜尋中...';
  animeGrid.innerHTML = '';

  try {
    const res = await fetch('https://api.bgm.tv/v0/search/subjects?limit=50', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        keyword: keyword,
        sort: 'match',
        filter: {
          type: [2] // 2 代表動畫 (Anime)
        }
      })
    });

    if (!res.ok) {
      throw new Error('API 請求失敗，可能搜尋過於頻繁，請稍後再試。');
    }

    const result = await res.json();
    const list = result.data ?? [];

    if (list.length === 0) {
      statusMessage.textContent = '找不到符合的動畫。';
      return;
    }

    statusMessage.textContent = `找到 ${list.length} 筆搜尋結果：`;

    for (const item of list) {
      const traditionalTitle = toTraditional(item.name_cn || item.name);

      const convertedItem = {
        title: item.name,
        titleTranslate: {
          'zh-Hant': [traditionalTitle]
        },
        begin: item.date ?? '',
        sites: [
          { site: 'bangumi', id: item.id.toString() }
        ]
      };

      const previewDetails = normalizeSubjectData(item, item.date ?? '');
      previewDetails.title = traditionalTitle;

      previewDetails.summary = await parseSummaryAndOriginal(previewDetails.rawSummary);

      localStorage.setItem(`bgm_v7_subject_${item.id}`, JSON.stringify(previewDetails));

      const card = createAnimeCard(convertedItem);
      animeGrid.appendChild(card);
    }

  } catch (error) {
    console.error('搜尋失敗:', error);
    statusMessage.textContent = `錯誤: ${error.message}`;
  }
};
