(() => {
  'use strict';

  const { fetchSubjectDetailsLive } = window.NaniAnime.api;
  const { showToast, toggleWatchWithToast } = window.NaniAnime.modal;
  const { getItemBgmId, getSiteMeta, getWatchStatus } = window.NaniAnime.store;
  const {
    PLACEHOLDER_IMAGE,
    createStreamingBadgesFragment,
    getCachedSubject,
    getChineseTitle,
    toTraditional,
  } = window.NaniAnime.utils;

  const dom = {
    section: document.getElementById('randomSpotlight'),
    rerollBtn: document.getElementById('spotlightRerollBtn'),
    closeBtn: document.getElementById('spotlightCloseBtn'),
    img: document.getElementById('spotlightImg'),
    title: document.getElementById('spotlightTitle'),
    meta: document.getElementById('spotlightMeta'),
    summary: document.getElementById('spotlightSummary'),
    links: document.getElementById('spotlightLinks'),
    planBtn: document.getElementById('spotlightPlanBtn'),
    watchedBtn: document.getElementById('spotlightWatchedBtn'),
    detailBtn: document.getElementById('spotlightDetailBtn'),
  };

  let lastIndex = -1;
  let activeItem = null; // { index, bgmId, title, originalTitle, dateStr, item }
  let controller = null;
  let callbacks = {
    getEntries: () => [],
    openByIndex: () => {},
    onWatchChange: () => {},
  };

  const configure = (nextCallbacks = {}) => {
    callbacks = { ...callbacks, ...nextCallbacks };
  };

  const hide = () => {
    if (controller) {
      controller.abort();
      controller = null;
    }
    activeItem = null;
    lastIndex = -1;
    if (dom.section) dom.section.hidden = true;
  };

  const syncWatchButtons = (bgmId) => {
    if (!dom.planBtn || !dom.watchedBtn) return;
    if (!bgmId) {
      dom.planBtn.hidden = true;
      dom.watchedBtn.hidden = true;
      return;
    }
    dom.planBtn.hidden = false;
    dom.watchedBtn.hidden = false;

    const status = getWatchStatus(bgmId);
    const isPlan = status === 'plan';
    const isWatched = status === 'watched';

    dom.planBtn.classList.toggle('active-plan', isPlan);
    dom.planBtn.textContent = isPlan ? '★ 已列想看' : '☆ 加入想看';

    dom.watchedBtn.classList.toggle('active-watched', isWatched);
    dom.watchedBtn.textContent = isWatched ? '✅ 已看過' : '✓ 標記已看過';
  };

  const syncIfMatches = (bgmId) => {
    if (activeItem && String(activeItem.bgmId) === String(bgmId)) {
      syncWatchButtons(bgmId);
    }
  };

  const formatMeta = (dateStr, data, item) => {
    const parts = [];
    if (typeof data?.rating === 'number' && data.rating > 0) {
      parts.push(`★ ${data.rating.toFixed(1)}`);
    }
    parts.push(`首播：${dateStr}`);
    const typeLabel =
      data?.platform && data.platform !== 'TV 動畫'
        ? toTraditional(data.platform)
        : item?.type && item.type !== 'tv'
          ? String(item.type).toUpperCase()
          : '';
    if (typeLabel) parts.push(typeLabel);
    const epsNum = Number(data?.eps);
    if (Number.isFinite(epsNum) && epsNum > 0) parts.push(`${epsNum} 話`);
    return parts.join(' · ');
  };

  const applyDetails = (data, dateStr, item) => {
    if (!dom.section || dom.section.hidden) return;
    if (data?.image) dom.img.src = data.image;
    dom.meta.textContent = formatMeta(dateStr, data, item);
    dom.summary.textContent =
      data?.summary || (data?.needsTranslation ? '正在取得中文簡介...' : '目前暫無簡介資訊。');
  };

  const pickRandom = async ({ scrollIntoViewIfHidden = false } = {}) => {
    const entries = callbacks.getEntries();
    if (!Array.isArray(entries) || entries.length === 0) {
      showToast('目前清單沒有可抽的動畫喔！');
      return;
    }

    if (controller) {
      controller.abort();
      controller = null;
    }

    let idx = Math.floor(Math.random() * entries.length);
    if (entries.length > 1) {
      for (let i = 0; i < 5 && idx === lastIndex; i++) {
        idx = Math.floor(Math.random() * entries.length);
      }
    }
    lastIndex = idx;

    const { item, previewDetails } = entries[idx];
    const title = getChineseTitle(item);
    const originalTitle = item.title && item.title !== title ? item.title : '';
    const dateStr = item._dateStr ?? (item.begin ? item.begin.slice(0, 10) : '不詳');
    const bgmId = getItemBgmId(item);

    activeItem = { index: idx, bgmId, title, originalTitle, dateStr, item };

    dom.title.textContent = title;
    dom.img.alt = title;
    dom.img.src = previewDetails?.image || PLACEHOLDER_IMAGE;
    dom.meta.textContent = formatMeta(dateStr, previewDetails, item);
    dom.summary.textContent = previewDetails?.summary || '正在載入簡介...';

    const badgeFrag = createStreamingBadgesFragment(item.sites, getSiteMeta());
    if (badgeFrag) {
      dom.links.replaceChildren(badgeFrag);
      dom.links.hidden = false;
    } else {
      dom.links.replaceChildren();
      dom.links.hidden = true;
    }

    syncWatchButtons(bgmId);
    dom.section.hidden = false;

    if (scrollIntoViewIfHidden) {
      const rect = dom.section.getBoundingClientRect();
      if (rect.top < 50 || rect.top > window.innerHeight - 100) {
        dom.section.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }

    if (!bgmId) {
      dom.summary.textContent = '此動畫未關聯 Bangumi ID，暫無詳細簡介。';
      return;
    }

    const cached = getCachedSubject(bgmId);
    if (cached && !cached.needsTranslation) {
      applyDetails(cached, dateStr, item);
      return;
    }
    if (previewDetails && !previewDetails.needsTranslation) {
      applyDetails(previewDetails, dateStr, item);
      return;
    }

    const nextController = new AbortController();
    controller = nextController;
    try {
      const liveData = await fetchSubjectDetailsLive(bgmId, dateStr, {
        signal: nextController.signal,
        zhTitle: title,
        originalTitle,
      });
      if (nextController.signal.aborted) return;
      applyDetails(liveData, dateStr, item);
    } catch (err) {
      if (nextController.signal.aborted) return;
      if (!previewDetails?.summary) dom.summary.textContent = '暫無法載入詳細簡介。';
    } finally {
      if (controller === nextController) controller = null;
    }
  };

  const handleWatchToggle = (targetStatus) => {
    if (!activeItem?.bgmId) return;
    const { bgmId, title, originalTitle, dateStr, item } = activeItem;
    const next = toggleWatchWithToast(
      {
        bgmId,
        title,
        originalTitle,
        begin: dateStr !== '不詳' ? dateStr : '',
        type: item.type || '',
        sites: item.sites,
      },
      targetStatus
    );
    callbacks.onWatchChange(bgmId, next);
  };

  dom.rerollBtn?.addEventListener('click', () => pickRandom());
  dom.closeBtn?.addEventListener('click', hide);
  dom.detailBtn?.addEventListener('click', () => {
    if (activeItem) callbacks.openByIndex(activeItem.index);
  });
  dom.planBtn?.addEventListener('click', () => handleWatchToggle('plan'));
  dom.watchedBtn?.addEventListener('click', () => handleWatchToggle('watched'));

  window.NaniAnime = window.NaniAnime || {};
  window.NaniAnime.spotlight = {
    configure,
    pickRandom,
    hide,
    syncIfMatches,
  };
})();
