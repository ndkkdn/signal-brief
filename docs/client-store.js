const STORAGE_KEY = 'signal-brief-store-v1';

let modePromise = null;
let curatorModulePromise = null;

async function detectMode() {
  if (!modePromise) {
    modePromise = (async () => {
      if (
        window.location.hostname.endsWith('github.io') ||
        window.location.protocol === 'file:'
      ) {
        return 'static';
      }
      try {
        const res = await fetch('./api/health', { cache: 'no-store' });
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          return 'api';
        }
      } catch {
        // Static hosting fallback
      }
      return 'static';
    })();
  }
  return modePromise;
}

async function getCurator() {
  if (!curatorModulePromise) {
    curatorModulePromise = import('./curator.mjs');
  }
  return curatorModulePromise;
}

async function apiJson(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.error || '요청 처리 중 오류가 발생했습니다.');
  }
  return json;
}

async function loadStaticSeed() {
  const res = await fetch('./data/seed.json', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error('초기 시드 데이터를 불러오지 못했습니다.');
  }
  return res.json();
}

async function ensureStaticStore() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw) {
    try {
      return JSON.parse(raw);
    } catch {
      // Corrupt local cache -> reseed
    }
  }
  const seed = await loadStaticSeed();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
  return seed;
}

function saveStaticStore(store) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

export async function getState() {
  if ((await detectMode()) === 'api') {
    return apiJson('./api/state');
  }
  const [{ TRACKS }, store] = await Promise.all([getCurator(), ensureStaticStore()]);
  return { tracks: TRACKS, ...store };
}

export async function ingestItem(payload) {
  if ((await detectMode()) === 'api') {
    return apiJson('./api/ingest', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  const { curateIncomingItem } = await getCurator();
  const store = await ensureStaticStore();
  if (!payload.title && !payload.body) {
    throw new Error('제목 또는 본문을 입력하세요.');
  }

  const result = curateIncomingItem(payload, store);

  if (result.kind === 'urgent_alert') {
    store.urgentAlerts.unshift(result.alertItem);
    saveStaticStore(store);
    return { status: 'urgent_alert', result, store };
  }

  if (result.kind === 'filtered_out') {
    store.filteredMailLog.unshift(result.filteredItem);
    saveStaticStore(store);
    return { status: 'filtered_out', result, store };
  }

  if (result.kind === 'daytime_suppressed') {
    return { status: 'daytime_suppressed', result, store };
  }

  if (result.kind === 'merged_duplicate') {
    const target = store.items.find((i) => i.id === result.targetId);
    if (target) {
      if (!target.mergedSources.includes(result.mergedSource)) {
        target.mergedSources.push(result.mergedSource);
        target.source = target.mergedSources.join(' · ');
      }
      for (const m of result.newMetrics || []) {
        if (!target.metrics.includes(m)) target.metrics.push(m);
      }
      saveStaticStore(store);
    }
    return { status: 'merged_duplicate', result, store };
  }

  if (result.kind === 'item') {
    if (result.item.edition === 'daytime') {
      store.daytimeMemos.unshift({
        id: `day-${Date.now()}`,
        title: `[우선순위 변동 메모] ${result.item.title}`,
        reason: result.item.whyItMatters,
        metrics: result.item.metrics,
        caveats: result.item.caveats,
        url: result.item.url,
        publishedAt: result.item.publishedAt,
        acknowledged: false
      });
    } else {
      store.items.unshift(result.item);
      if (result.item.edition === 'morning') {
        store.meta.morningMailEmptyMode = false;
        store.meta.morningUpdatedAt = new Date().toISOString();
      } else if (result.item.edition === 'evening') {
        store.meta.eveningUpdatedAt = new Date().toISOString();
      }
    }
    if (result.item.canonicalUrl && !store.seenLinks.includes(result.item.canonicalUrl)) {
      store.seenLinks.push(result.item.canonicalUrl);
    }
    saveStaticStore(store);
    return { status: result.dedupeAction, result, store };
  }

  throw new Error('지원되지 않는 선별 결과입니다.');
}

export async function syncAlphaXiv(papers) {
  if ((await detectMode()) === 'api') {
    return apiJson('./api/alphaxiv/sync', {
      method: 'POST',
      body: JSON.stringify(papers ? { papers } : {})
    });
  }

  const { syncAlphaXivQueue } = await getCurator();
  const store = await ensureStaticStore();
  const candidates = Array.isArray(papers) && papers.length > 0
    ? papers
    : (store.thursdayCandidatePool || []);

  const syncResult = syncAlphaXivQueue(candidates, store);
  if (syncResult.added.length > 0) {
    store.paperQueue.unshift(...syncResult.added);
    for (const p of syncResult.added) {
      if (p.canonicalUrl && !store.seenLinks.includes(p.canonicalUrl)) {
        store.seenLinks.push(p.canonicalUrl);
      }
    }
  }

  store.meta.thursdaySyncAt = new Date().toISOString();
  store.meta.thursdayNotification = {
    shouldNotify: syncResult.shouldNotify,
    addedCount: syncResult.added.length,
    skippedSeenCount: syncResult.skippedSeen.length,
    message: syncResult.noticeText || ''
  };

  saveStaticStore(store);
  return { syncResult, store };
}

export async function toggleItemRead(id) {
  if ((await detectMode()) === 'api') {
    return apiJson(`./api/items/${encodeURIComponent(id)}/read`, {
      method: 'POST',
      body: '{}'
    });
  }
  const store = await ensureStaticStore();
  const item = store.items.find((i) => i.id === id);
  if (!item) throw new Error('항목을 찾을 수 없습니다.');
  item.read = !item.read;
  if (item.canonicalUrl && !store.seenLinks.includes(item.canonicalUrl)) {
    store.seenLinks.push(item.canonicalUrl);
  }
  saveStaticStore(store);
  return { item, store };
}

export async function setPaperStatus(id, status) {
  if ((await detectMode()) === 'api') {
    return apiJson(`./api/papers/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status })
    });
  }
  const { normalizeUrl } = await getCurator();
  const store = await ensureStaticStore();
  const paper = store.paperQueue.find((p) => p.id === id);
  if (!paper) throw new Error('논문을 찾을 수 없습니다.');
  paper.status = status || (paper.status === 'done' ? 'queued' : 'done');
  const canon = normalizeUrl(paper.url);
  if (canon && !store.seenLinks.includes(canon)) {
    store.seenLinks.push(canon);
  }
  saveStaticStore(store);
  return { paper, store };
}

export async function toggleAlertAck(id) {
  if ((await detectMode()) === 'api') {
    return apiJson(`./api/alerts/${encodeURIComponent(id)}/ack`, {
      method: 'POST',
      body: '{}'
    });
  }
  const store = await ensureStaticStore();
  const alert = store.urgentAlerts.find((a) => a.id === id);
  if (!alert) throw new Error('알림을 찾을 수 없습니다.');
  alert.acknowledged = !alert.acknowledged;
  saveStaticStore(store);
  return { alert, store };
}

export async function toggleMemoAck(id) {
  if ((await detectMode()) === 'api') {
    return apiJson(`./api/daytime/${encodeURIComponent(id)}/ack`, {
      method: 'POST',
      body: '{}'
    });
  }
  const store = await ensureStaticStore();
  const memo = store.daytimeMemos.find((m) => m.id === id);
  if (!memo) throw new Error('메모를 찾을 수 없습니다.');
  memo.acknowledged = !memo.acknowledged;
  saveStaticStore(store);
  return { memo, store };
}

export async function setPreferences(prefs) {
  if ((await detectMode()) === 'api') {
    return apiJson('./api/preferences', {
      method: 'POST',
      body: JSON.stringify(prefs)
    });
  }
  const store = await ensureStaticStore();
  if (typeof prefs.morningMailEmptyMode === 'boolean') {
    store.meta.morningMailEmptyMode = prefs.morningMailEmptyMode;
  }
  saveStaticStore(store);
  return { meta: store.meta, store };
}

export async function resetDemo() {
  if ((await detectMode()) === 'api') {
    return apiJson('./api/reset-demo', {
      method: 'POST',
      body: '{}'
    });
  }
  const seed = await loadStaticSeed();
  saveStaticStore(seed);
  return { reset: true, store: seed };
}
