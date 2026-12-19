(() => {
  'use strict';

  const { fetchSubjectDetailsLive } = window.NaniAnime.api;
  const { getSiteMeta } = window.NaniAnime.store;
  const {
    PLACEHOLDER_IMAGE,
    buildStreamingLinks,
    getCachedSubject,
    resolveSummaryAndOriginal,
    sanitizeExternalUrl,
    setCachedSubject,
    toTraditional,
  } = window.NaniAnime.utils;

  const containerEl = document.querySelector('.container');
  const modalDom = {
    modal: document.getElementById('detailModal'),
    closeModal: document.getElementById('closeModal'),
    modalTitle: document.getElementById('modalTitle'),
    modalSubtitle: document.getElementById('modalSubtitle'),
    modalDate: document.getElementById('modalDate'),
    modalRating: document.getElementById('modalRating'),
    modalEps: document.getElementById('modalEps'),
    modalType: document.getElementById('modalType'),
    modalImg: document.getElementById('modalImg'),
    modalStaff: document.getElementById('modalStaff'),
    modalTags: document.getElementById('modalTags'),
    modalLinks: document.getElementById('modalLinks'),
    modalSummary: document.getElementById('modalSummary'),
    modalSummarySource: document.getElementById('modalSummarySource'),
    modalOriginalDetails: document.getElementById('modalOriginalDetails'),
    modalOriginalContent: document.getElementById('modalOriginalContent'),
  };

  let activeModalController = null;
  let lastFocusedElement = null;
  let activePosterToken = 0;

  const isModalOpen = () => modalDom.modal.classList.contains('active');

  const setSummarySourceBadge = (source) => {
    const el = modalDom.modalSummarySource;
    if (!el) return;

    el.className = 'source-badge';
    if (source === 'wikipedia') {
      el.textContent = '維基百科 zh-TW';
      el.classList.add('source-wikipedia');
      el.hidden = false;
    } else if (source === 'translated') {
      el.textContent = '🤖 自動翻譯';
      el.classList.add('source-translated');
      el.hidden = false;
    } else if (source === 'bangumi') {
      el.textContent = 'Bangumi';
      el.hidden = false;
    } else {
      el.textContent = '';
      el.hidden = true;
    }
  };

  const renderStaff = (staff) => {
    const el = modalDom.modalStaff;
    if (!el) return;

    if (!Array.isArray(staff) || staff.length === 0) {
      el.replaceChildren();
      el.hidden = true;
      return;
    }

    const fragment = document.createDocumentFragment();
    staff.forEach(({ label, value }) => {
      const row = document.createElement('div');
      row.className = 'staff-row';
      const strong = document.createElement('strong');
      strong.textContent = `${label}：`;
      row.append(strong, document.createTextNode(value));
      fragment.appendChild(row);
    });
    el.replaceChildren(fragment);
    el.hidden = false;
  };

  const renderTags = (tags) => {
    const el = modalDom.modalTags;
    if (!el) return;

    if (!Array.isArray(tags) || tags.length === 0) {
      el.replaceChildren();
      el.hidden = true;
      return;
    }

    const fragment = document.createDocumentFragment();
    tags.forEach((tag) => {
      const chip = document.createElement('span');
      chip.className = 'tag-chip';
      chip.textContent = tag;
      fragment.appendChild(chip);
    });
    el.replaceChildren(fragment);
    el.hidden = false;
  };

  const renderLinks = (sites, bgmId) => {
    const el = modalDom.modalLinks;
    if (!el) return;

    const fragment = document.createDocumentFragment();
    const streamingLinks = buildStreamingLinks(sites, getSiteMeta());

    streamingLinks.forEach(({ label, url }) => {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'modal-link-btn';
      a.textContent = label;
      fragment.appendChild(a);
    });

    if (bgmId) {
      const bgmUrl = sanitizeExternalUrl(`https://bgm.tv/subject/${bgmId}`);
      if (bgmUrl) {
        const bgmLink = document.createElement('a');
        bgmLink.href = bgmUrl;
        bgmLink.target = '_blank';
        bgmLink.rel = 'noopener noreferrer';
        bgmLink.className = 'modal-link-btn bgm-link-btn';
        bgmLink.textContent = '前往 Bangumi 條目 ↗';
        fragment.appendChild(bgmLink);
      }
    }

    if (fragment.childElementCount > 0) {
      el.replaceChildren(fragment);
      el.hidden = false;
    } else {
      el.replaceChildren();
      el.hidden = true;
    }
  };

  const renderOriginalBlock = (originalSummary) => {
    if (!modalDom.modalOriginalDetails || !modalDom.modalOriginalContent) return;
    if (originalSummary && typeof originalSummary === 'string' && originalSummary.trim()) {
      modalDom.modalOriginalContent.textContent = originalSummary.trim();
      modalDom.modalOriginalDetails.open = false;
      modalDom.modalOriginalDetails.hidden = false;
    } else {
      modalDom.modalOriginalContent.textContent = '';
      modalDom.modalOriginalDetails.open = false;
      modalDom.modalOriginalDetails.hidden = true;
    }
  };

  /**
   * 平滑替換高畫質海報：先保留既有縮圖不閃黑，待大圖載入完成才切換
   */
  const upgradeModalPoster = (targetSrc) => {
    if (!targetSrc || targetSrc === PLACEHOLDER_IMAGE || modalDom.modalImg.src === targetSrc) {
      return;
    }
    const token = ++activePosterToken;
    const preloader = new Image();
    preloader.onload = () => {
      if (token !== activePosterToken || !isModalOpen()) return;
      modalDom.modalImg.src = targetSrc;
    };
    preloader.src = targetSrc;
  };

  const formatRatingText = (data) => {
    if (typeof data?.rating === 'number' && data.rating > 0) {
      let text = `${data.rating.toFixed(1)} ★`;
      const metaParts = [];
      if (Number(data.ratingCount) > 0) {
        metaParts.push(`${Number(data.ratingCount).toLocaleString()} 人`);
      }
      if (Number(data.rank) > 0) {
        metaParts.push(`#${data.rank}`);
      }
      if (metaParts.length > 0) {
        text += ` (${metaParts.join(' · ')})`;
      }
      return text;
    }
    if (data?.rating && data.rating !== '無') {
      return `${data.rating} ★`;
    }
    return '暫無評分';
  };

  const applyDataToModal = (data, fallbackDate) => {
    if (!data) return;

    const platformText = toTraditional(data.platform);
    const highResImage = data.largeImage || data.image;
    if (modalDom.modalImg.src === PLACEHOLDER_IMAGE && (data.image || highResImage)) {
      modalDom.modalImg.src = data.image || highResImage;
    }
    upgradeModalPoster(highResImage);

    modalDom.modalDate.textContent = data.date || fallbackDate;
    modalDom.modalRating.textContent = formatRatingText(data);
    modalDom.modalEps.textContent = data.eps ?? '不詳';
    modalDom.modalType.textContent = platformText || 'TV 動畫';

    if (data.summary) {
      modalDom.modalSummary.textContent = data.summary;
    } else if (data.needsTranslation) {
      modalDom.modalSummary.textContent = '正在取得中文簡介...';
    } else {
      modalDom.modalSummary.textContent = '目前暫無簡介資訊。';
    }

    renderStaff(data.staff);
    renderTags(data.tags);
    setSummarySourceBadge(data.summarySource);
    renderOriginalBlock(data.originalSummary);
  };

  const closeDetailModal = () => {
    if (!isModalOpen()) return;

    activePosterToken += 1;
    if (activeModalController) {
      activeModalController.abort();
      activeModalController = null;
    }

    modalDom.modal.classList.remove('active');
    modalDom.modal.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('modal-open');
    if (containerEl) {
      containerEl.inert = false;
    }

    if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
      lastFocusedElement.focus();
    }
    lastFocusedElement = null;
  };

  const openDetailModal = async ({
    bgmId = null,
    title = '',
    originalTitle = '',
    fallbackDate = '不詳',
    fallbackDetails = null,
    fallbackImageSrc = '',
    sites = [],
    triggerElement = null,
  } = {}) => {
    if (activeModalController) {
      activeModalController.abort();
      activeModalController = null;
    }
    activePosterToken += 1;

    lastFocusedElement = triggerElement ?? document.activeElement;

    modalDom.modalTitle.textContent = title;
    modalDom.modalSubtitle.textContent = originalTitle;
    modalDom.modalImg.alt = title;
    modalDom.modalImg.src = fallbackImageSrc || fallbackDetails?.image || PLACEHOLDER_IMAGE;
    modalDom.modalDate.textContent = fallbackDate;
    modalDom.modalRating.textContent = '--';
    modalDom.modalEps.textContent = '--';
    modalDom.modalType.textContent = 'TV 動畫';
    modalDom.modalSummary.textContent = '載入中...';
    renderStaff([]);
    renderTags([]);
    renderLinks(sites, bgmId);
    setSummarySourceBadge('none');
    renderOriginalBlock(null);

    modalDom.modal.classList.add('active');
    modalDom.modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    if (containerEl) {
      containerEl.inert = true;
    }
    modalDom.closeModal.focus();

    if (!bgmId) {
      modalDom.modalSummary.textContent = '此動畫未關聯 Bangumi 條目，暫無詳細資料。';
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
          const resolved = await resolveSummaryAndOriginal(fallbackDetails.rawSummary, {
            zhTitle: title || fallbackDetails.title,
            originalTitle,
            signal,
          });
          if (signal.aborted) return;

          const completed = {
            ...fallbackDetails,
            summary: resolved.summary,
            originalSummary: resolved.originalSummary,
            summarySource: resolved.summarySource,
            needsTranslation: resolved.translationFailed,
          };

          if (!resolved.translationFailed) {
            setCachedSubject(bgmId, completed);
          }
          applyDataToModal(completed, fallbackDate);
        }
        return;
      }

      const data = await fetchSubjectDetailsLive(bgmId, fallbackDate, {
        signal,
        zhTitle: title,
        originalTitle,
      });
      if (signal.aborted) return;
      applyDataToModal(data, fallbackDate);
    } catch (err) {
      if (signal.aborted) return;
      console.warn('載入詳情失敗:', err);
      modalDom.modalSummary.textContent = '無法取得詳細資訊。';
    } finally {
      if (activeModalController === controller) {
        activeModalController = null;
      }
    }
  };

  window.NaniAnime = window.NaniAnime || {};
  window.NaniAnime.modal = {
    dom: modalDom,
    isModalOpen,
    closeDetailModal,
    openDetailModal,
  };
})();
