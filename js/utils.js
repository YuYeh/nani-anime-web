// OpenCC 繁簡與日文漢字轉換器初始化
let converterCN = null;
let converterJP = null;

try {
  if (typeof OpenCC !== 'undefined') {
    converterCN = OpenCC.Converter({ from: 'cn', to: 'tw' });
    try {
      converterJP = OpenCC.Converter({ from: 'jp', to: 'tw' });
    } catch (e) {
      console.warn('OpenCC JP 轉換器跳過:', e);
    }
  }
} catch (e) {
  console.warn('OpenCC 初始化失敗:', e);
}

/**
 * 將簡體中文與日文漢字轉為臺灣繁體中文
 */
const toTraditional = (text) => {
  if (!text) return '';
  let result = text;
  if (converterCN) {
    try { result = converterCN(result); } catch (e) { }
  }
  if (converterJP) {
    try { result = converterJP(result); } catch (e) { }
  }
  return result;
};

/**
 * 判斷字串是否包含日文假名 (平假名 \u3040-\u309F 或 片假名 \u30A0-\u30FF)
 */
const hasJapaneseKana = (text) => {
  if (!text || typeof text !== 'string') return false;
  return /[\u3040-\u309F\u30A0-\u30FF]/.test(text);
};

/**
 * 判斷字串是否為「非中文」（包含日文假名、韓文或英文外語內容）
 */
const isNonChineseText = (text) => {
  if (!text || typeof text !== 'string') return false;
  const hasJapanese = /[\u3040-\u309F\u30A0-\u30FF]/.test(text);
  if (hasJapanese) return true;

  const hasKorean = /[\uAC00-\uD7AF\u1100-\u11FF]/.test(text);
  if (hasKorean) return true;

  const hasChineseHan = /[\u4E00-\u9FFF]/.test(text);
  const hasEnglishWords = /[a-zA-Z]{4,}/.test(text);
  if (!hasChineseHan && hasEnglishWords) return true;

  return false;
};

/**
 * 自動將日文/外語內文翻譯為繁體中文 (免費 Google Translate API)
 */
const translateJapaneseToChinese = async (text) => {
  if (!text || !isNonChineseText(text)) return toTraditional(text);
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-TW&dt=t&q=${encodeURIComponent(text)}`;
    const res = await fetch(url);
    if (!res.ok) return toTraditional(text);
    const result = await res.json();
    if (result && result[0]) {
      const translatedStr = result[0].map(part => part[0]).filter(Boolean).join('');
      return translatedStr ? toTraditional(translatedStr) : toTraditional(text);
    }
  } catch (e) {
    console.warn('自動翻譯跳過:', e);
  }
  return toTraditional(text);
};

/**
 * 解析 Bangumi 簡介文本：
 * 1. 簡體中文：直接轉繁體中文（不列原文）。
 * 2. 外語(日文/英文等)：翻譯為繁體中文，並在內文下方直接附上 [原文] 段落。
 */
const parseSummaryAndOriginal = async (rawSummaryText) => {
  if (!rawSummaryText || typeof rawSummaryText !== 'string') {
    return '目前暫無簡介資訊。';
  }

  let text = rawSummaryText.trim();
  let chinesePart = '';
  let foreignPart = '';

  const jpHeaderRegex = /(\n|\r|\s)*(\[日文原文\]|【日文原文】|\[日文\]|【日文】|\[原文\]|【原文】|\[简介原文\])/i;
  const match = text.match(jpHeaderRegex);

  if (match && match.index !== undefined) {
    chinesePart = text.slice(0, match.index).trim();
    foreignPart = text.slice(match.index + match[0].length).trim();
  } else {
    if (hasJapaneseKana(text)) {
      foreignPart = text;
    } else {
      chinesePart = text;
    }
  }

  chinesePart = chinesePart.replace(/(\n|\r|\s)*(【簡體原文】|\[簡體原文\]|【繁體原文】|\[繁體原文\]|【簡介】|\[简介\])/gi, '').trim();

  if (!chinesePart && foreignPart) {
    chinesePart = await translateJapaneseToChinese(foreignPart);
  } else if (hasJapaneseKana(chinesePart)) {
    foreignPart = foreignPart || chinesePart;
    chinesePart = await translateJapaneseToChinese(chinesePart);
  }

  const finalSummary = toTraditional(chinesePart || text);

  // 若存在外語原文，直接附在內文下方 [原文] 段落，不用獨立 block
  if (foreignPart && isNonChineseText(foreignPart) && foreignPart.trim() !== finalSummary) {
    return `${finalSummary}\n\n[原文]\n${foreignPart.trim()}`;
  }

  return finalSummary;
};

/**
 * 解析開播日期字串，回傳 { year, month }
 */
const parseBeginDate = (beginStr) => {
  if (!beginStr) return null;
  const date = new Date(beginStr);
  if (isNaN(date.getTime())) {
    const match = beginStr.match(/^(\d{4})-(\d{2})/);
    return match ? { year: Number(match[1]), month: Number(match[2]) } : null;
  }
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
};

/**
 * 取得動畫項目的繁體中文標題
 */
const getChineseTitle = (item) => {
  const hantTitle = item.titleTranslate?.['zh-Hant']?.[0];
  const hansTitle = item.titleTranslate?.['zh-Hans']?.[0];
  const title = hantTitle ?? hansTitle ?? item.title;
  return toTraditional(title);
};

/**
 * 統一格式化 Bangumi API 回傳的條目資料
 */
const normalizeSubjectData = (details, fallbackDate = '') => {
  const rawSummary = details.summary ? details.summary.trim() : '';

  return {
    title: toTraditional(details.name_cn ? details.name_cn : details.name),
    summary: toTraditional(rawSummary) || '目前暫無簡介資訊。',
    rawSummary: rawSummary,
    image: details.images?.medium ?? details.images?.large ?? details.images?.common ?? 'https://via.placeholder.com/150x210?text=No+Image',
    rating: details.rating?.score ?? '無',
    eps: details.total_episodes ?? details.eps ?? '不詳',
    date: details.date ?? fallbackDate,
    platform: details.platform ? toTraditional(details.platform) : 'TV 動畫'
  };
};
