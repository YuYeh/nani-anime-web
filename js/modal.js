(() => {
  'use strict';

  const { fetchSubjectDetailsLive, fetchSubjectRelations } = window.NaniAnime.api;
  const { getSiteMeta, getWatchStatus, toggleWatchStatus } = window.NaniAnime.store;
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
  const toastContainer = document.getElementById('toastContainer');

  const modalDom = {
    modal: document.getElementById('detailModal'),
    modalStage: document.getElementById('modalStage'),
    modalContent: document.getElementById('modalContent'),
    modalBody: document.getElementById('modalBody'),
    closeModal: document.getElementById('closeModal'),
    modalGalleryNav: document.getElementById('modalGalleryNav'),
    modalPrevBtn: document.getElementById('modalPrevBtn'),
    modalNextBtn: document.getElementById('modalNextBtn'),
    modalSidePrevBtn: document.getElementById('modalSidePrevBtn'),
    modalSideNextBtn: document.getElementById('modalSideNextBtn'),
    modalRandomBtn: document.getElementById('modalRandomBtn'),
    modalNavCounter: document.getElementById('modalNavCounter'),
    modalTitle: document.getElementById('modalTitle'),
    modalCopyTitleBtn: document.getElementById('modalCopyTitleBtn'),
    modalSubtitle: document.getElementById('modalSubtitle'),
    modalWatchActions: document.getElementById('modalWatchActions'),
    modalPlanBtn: document.getElementById('modalPlanBtn'),
    modalWatchedBtn: document.getElementById('modalWatchedBtn'),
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
    modalRelations: document.getElementById('modalRelations'),
    modalRelationsList: document.getElementById('modalRelationsList'),
  };

  let activeModalController = null;
  let lastFocusedElement = null;
  let activePosterToken = 0;
  let modalHistoryPushed = false;

  // 當前彈窗狀態與連續翻閱回呼
  let activeSnapshot = null;
  let activeOnWatchChange = null;
  let activeOnTagClick = null;
  let galleryState = null; // { index, total, onNavigate(nextIndex) }

  // ============================================================================
  // Toast & Clipboard Helpers
  // ============================================================================

  const showToast = (message, durationMs = 2000) => {
    if (!toastContainer || !message) return;
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    toastContainer.replaceChildren(toast);

    setTimeout(() => {
      if (toast.parentNode === toastContainer) {
        toast.remove();
      }
    }, durationMs);
  };

  const copyTextToClipboard = async (text, label = '片名') => {
    const val = String(text || '').trim();
    if (!val) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(val);
      } else {
        const ta = document.createElement('textarea');
        ta.value = val;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast(`已複製${label}「${val}」`);
    } catch {
      showToast('無法複製，請手動選取文字');
    }
  };

  // ============================================================================
  // Rendering Helpers
  // ============================================================================

  const isModalOpen = () => modalDom.modal.classList.contains('active');

  const syncWatchActionButtons = (planBtn, watchedBtn, bgmId) => {
    if (!planBtn || !watchedBtn) return;
    const status = bgmId ? getWatchStatus(bgmId) : null;
    const isPlan = status === 'plan';
    const isWatched = status === 'watched';

    planBtn.classList.toggle('active-plan', isPlan);
    planBtn.setAttribute('aria-pressed', String(isPlan));
    planBtn.textContent = isPlan ? '★ 已列想看' : '☆ 加入想看';

    watchedBtn.classList.toggle('active-watched', isWatched);
    watchedBtn.setAttribute('aria-pressed', String(isWatched));
    watchedBtn.textContent = isWatched ? '✅ 已看過' : '✓ 標記已看過';
  };

  const syncModalWatchButtons = (bgmId) => {
    if (!modalDom.modalWatchActions) return;
    if (!bgmId) {
      modalDom.modalWatchActions.hidden = true;
      return;
    }
    modalDom.modalWatchActions.hidden = false;
    syncWatchActionButtons(modalDom.modalPlanBtn, modalDom.modalWatchedBtn, bgmId);
  };

  const syncGalleryNav = () => {
    if (!modalDom.modalGalleryNav) return;
    const showNav = Boolean(galleryState && galleryState.total > 1);
    modalDom.modalGalleryNav.hidden = !showNav;
    if (modalDom.modalSidePrevBtn) modalDom.modalSidePrevBtn.hidden = !showNav;
    if (modalDom.modalSideNextBtn) modalDom.modalSideNextBtn.hidden = !showNav;
    if (!showNav) return;

    const atStart = galleryState.index <= 0;
    const atEnd = galleryState.index >= galleryState.total - 1;
    modalDom.modalNavCounter.textContent = `${galleryState.index + 1} / ${galleryState.total}`;
    modalDom.modalPrevBtn.disabled = atStart;
    modalDom.modalNextBtn.disabled = atEnd;
    if (modalDom.modalSidePrevBtn) modalDom.modalSidePrevBtn.disabled = atStart;
    if (modalDom.modalSideNextBtn) modalDom.modalSideNextBtn.disabled = atEnd;
  };

  const navigateGallery = (delta) => {
    if (!galleryState || typeof galleryState.onNavigate !== 'function') return;
    const targetIdx = galleryState.index + delta;
    if (targetIdx < 0 || targetIdx >= galleryState.total) return;
    galleryState.onNavigate(targetIdx);
  };

  const navigateRandom = () => {
    if (!galleryState || galleryState.total <= 1 || typeof galleryState.onNavigate !== 'function') {
      return;
    }
    let nextIdx = galleryState.index;
    for (let tries = 0; tries < 5 && nextIdx === galleryState.index; tries++) {
      nextIdx = Math.floor(Math.random() * galleryState.total);
    }
    galleryState.onNavigate(nextIdx);
  };

  const setSummarySourceBadge = (source) => {
    const el = modalDom.modalSummarySource;
    if (!el) return;

    el.className = 'source-badge';
    if (source === 'tmdb') {
      el.textContent = 'TMDB zh-TW';
      el.classList.add('source-tmdb');
      el.hidden = false;
    } else if (source === 'wikipedia') {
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
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'tag-chip';
      chip.textContent = `# ${tag}`;
      chip.title = `探索更多「${tag}」高分動畫`;
      chip.addEventListener('click', () => {
        if (typeof activeOnTagClick === 'function') {
          const handler = activeOnTagClick;
          closeDetailModal();
          handler(tag);
        }
      });
      fragment.appendChild(chip);
    });
    el.replaceChildren(fragment);
    el.hidden = false;
  };

  const renderRelations = (relations) => {
    const wrap = modalDom.modalRelations;
    const listEl = modalDom.modalRelationsList;
    if (!wrap || !listEl) return;

    if (!Array.isArray(relations) || relations.length === 0) {
      listEl.replaceChildren();
      wrap.hidden = true;
      return;
    }

    const fragment = document.createDocumentFragment();
    relations.forEach((rel) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'relation-chip';
      btn.title = `${rel.relation}：${rel.title}`;

      const badge = document.createElement('span');
      badge.className = 'relation-type';
      badge.textContent = rel.relation;

      const name = document.createElement('span');
      name.className = 'relation-name';
      name.textContent = rel.title;

      btn.append(badge, name);
      btn.addEventListener('click', () => {
        openDetailModal({
          bgmId: rel.id,
          title: rel.title,
          originalTitle: rel.originalTitle,
          fallbackDate: rel.begin ? rel.begin.slice(0, 10) : '不詳',
          fallbackImageSrc: rel.image || '',
          sites: rel.sites,
          gallery: null,
          onWatchChange: activeOnWatchChange,
          onTagClick: activeOnTagClick,
          isGalleryStep: true,
        });
      });
      fragment.appendChild(btn);
    });

    listEl.replaceChildren(fragment);
    wrap.hidden = false;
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

  // ============================================================================
  // Open / Close Lifecycle & Browser Back Support
  // ============================================================================

  const closeDetailModal = ({ fromPopState = false } = {}) => {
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

    galleryState = null;
    activeSnapshot = null;
    activeOnWatchChange = null;
    activeOnTagClick = null;

    if (modalHistoryPushed && !fromPopState) {
      modalHistoryPushed = false;
      try {
        if (history.state?.naniModal) {
          history.back();
        }
      } catch {
        // ignore history restrictions
      }
    } else {
      modalHistoryPushed = false;
    }

    if (
      lastFocusedElement &&
      lastFocusedElement.isConnected &&
      typeof lastFocusedElement.focus === 'function'
    ) {
      lastFocusedElement.focus({ preventScroll: true });
    }
    lastFocusedElement = null;
  };

  const openDetailModal = async ({
    bgmId = null,
    title = '',
    originalTitle = '',
    fallbackDate = '不詳',
    type = '',
    fallbackDetails = null,
    fallbackImageSrc = '',
    sites = [],
    triggerElement = null,
    gallery = null,
    onWatchChange = null,
    onTagClick = null,
    isGalleryStep = false,
  } = {}) => {
    if (activeModalController) {
      activeModalController.abort();
      activeModalController = null;
    }
    activePosterToken += 1;

    const alreadyOpen = isModalOpen();
    if (!alreadyOpen) {
      lastFocusedElement = triggerElement ?? document.activeElement;
    }

    activeSnapshot = bgmId
      ? {
          bgmId: String(bgmId),
          title,
          originalTitle,
          begin: fallbackDate !== '不詳' ? fallbackDate : '',
          type,
          sites,
        }
      : null;
    activeOnWatchChange = typeof onWatchChange === 'function' ? onWatchChange : null;
    activeOnTagClick = typeof onTagClick === 'function' ? onTagClick : null;
    galleryState = gallery;
    syncGalleryNav();
    syncModalWatchButtons(bgmId);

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
    renderRelations([]);
    setSummarySourceBadge('none');
    renderOriginalBlock(null);

    if (modalDom.modalBody) {
      modalDom.modalBody.scrollTop = 0;
    }

    if (!alreadyOpen) {
      modalDom.modal.classList.add('active');
      modalDom.modal.setAttribute('aria-hidden', 'false');
      document.body.classList.add('modal-open');
      if (containerEl) {
        containerEl.inert = true;
      }
      modalDom.closeModal.focus();

      // 推入一筆彈窗狀態供手機/桌面返回鍵關閉彈窗（不改變網址）
      if (!isGalleryStep) {
        try {
          history.pushState({ naniModal: true }, '', window.location.href);
          modalHistoryPushed = true;
        } catch {
          modalHistoryPushed = false;
        }
      }
    }

    if (!bgmId) {
      modalDom.modalSummary.textContent = '此動畫未關聯 Bangumi 條目，暫無詳細資料。';
      return;
    }

    const controller = new AbortController();
    activeModalController = controller;
    const { signal } = controller;

    // 非阻塞懶載入同系列關聯動畫（前傳／續篇／劇場版）
    fetchSubjectRelations(bgmId, { signal })
      .then((rels) => {
        if (!signal.aborted && isModalOpen()) {
          renderRelations(rels);
        }
      })
      .catch(() => {});

    const cached = getCachedSubject(bgmId);
    if (cached && !cached.needsTranslation) {
      applyDataToModal(cached, fallbackDate);
      return;
    }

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

  // ============================================================================
  // Internal Modal Interactive Bindings (Gallery, Copy, Watch Status, Swipe)
  // ============================================================================

  const toggleWatchWithToast = (snapshot, targetStatus) => {
    const next = toggleWatchStatus(snapshot, targetStatus);
    const label = snapshot?.title || '動畫';
    if (next === 'plan') showToast(`⭐ 已加入想看「${label}」`);
    else if (next === 'watched') showToast(`✅ 已標記看過「${label}」`);
    else showToast(`已取消「${label}」的追番標記`);
    return next;
  };

  const handleModalWatchToggle = (targetStatus) => {
    if (!activeSnapshot) return;
    const next = toggleWatchWithToast(activeSnapshot, targetStatus);
    syncModalWatchButtons(activeSnapshot.bgmId);

    if (activeOnWatchChange) {
      activeOnWatchChange(activeSnapshot.bgmId, next);
    }
  };

  modalDom.modalPrevBtn?.addEventListener('click', () => navigateGallery(-1));
  modalDom.modalNextBtn?.addEventListener('click', () => navigateGallery(1));
  modalDom.modalSidePrevBtn?.addEventListener('click', () => navigateGallery(-1));
  modalDom.modalSideNextBtn?.addEventListener('click', () => navigateGallery(1));
  modalDom.modalRandomBtn?.addEventListener('click', navigateRandom);

  modalDom.modalCopyTitleBtn?.addEventListener('click', () => {
    copyTextToClipboard(modalDom.modalTitle.textContent, '片名');
  });

  modalDom.modalSubtitle?.addEventListener('click', () => {
    if (modalDom.modalSubtitle.textContent.trim()) {
      copyTextToClipboard(modalDom.modalSubtitle.textContent, '原名');
    }
  });

  modalDom.modalPlanBtn?.addEventListener('click', () => handleModalWatchToggle('plan'));
  modalDom.modalWatchedBtn?.addEventListener('click', () => handleModalWatchToggle('watched'));

  // 手機左右滑動切換上一部 / 下一部
  let touchStartX = 0;
  let touchStartY = 0;
  modalDom.modalContent?.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    },
    { passive: true }
  );
  modalDom.modalContent?.addEventListener(
    'touchend',
    (e) => {
      if (!galleryState || galleryState.total <= 1 || e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        navigateGallery(dx < 0 ? 1 : -1);
      }
    },
    { passive: true }
  );

  // 彈窗開啟時支援左右方向鍵翻閱
  document.addEventListener('keydown', (e) => {
    if (!isModalOpen()) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      navigateGallery(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      navigateGallery(1);
    }
  });

  // 瀏覽器返回鍵關閉彈窗
  window.addEventListener('popstate', () => {
    if (isModalOpen()) {
      closeDetailModal({ fromPopState: true });
    }
  });

  window.NaniAnime = window.NaniAnime || {};
  window.NaniAnime.modal = {
    dom: modalDom,
    isModalOpen,
    closeDetailModal,
    openDetailModal,
    showToast,
    syncWatchActionButtons,
    toggleWatchWithToast,
  };
})();
