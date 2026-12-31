const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };

const PRIORITY_LABEL = {
  P0: 'P0 · 먼저 보기',
  P1: 'P1 · 핵심',
  P2: 'P2 · 한 줄 확인',
  P3: 'P3 · 우선순위 낮음'
};

const PRESETS = {
  clickbait: {
    edition: 'evening',
    source: 'AI Viral News',
    title: '충격! Java와 모든 백엔드 개발자가 완전히 대체된다?!',
    url: 'https://example.com/java-replaced-hype',
    body: '자체 평가 기반 에이전트 벤치마크 결과 CRUD 스캐폴딩 정확도는 64%였으나, 분산 트랜잭션 및 동시성 디버깅 통과율은 11%에 머물렀습니다. 실제 엔터프라이즈 도입 사례는 2건뿐입니다.',
    isSponsored: false,
    shiftsPriority: false
  },
  promo: {
    edition: 'morning',
    source: 'Cloud Promo Mailer',
    title: '[연말 40% 할인 특가] LLM API 크레딧 쿠폰 및 무료 웨비나 초대',
    url: 'https://example.com/promo-40-off',
    body: '지금 등록하시면 40% 할인 쿠폰과 함께 파트너 웨비나 초대권을 드립니다. 수신 거부(unsubscribe) 가능.',
    isSponsored: true,
    shiftsPriority: false
  },
  urgent: {
    edition: 'morning',
    source: 'Cloud Billing & Security (메일)',
    title: '[Action Required] 결제 실패 및 프로덕션 API Key 만료 24시간 전',
    url: 'https://example.com/billing-alert',
    body: '등록된 카드 결제가 실패하여 24시간 뒤 API 키가 자동 중단됩니다. 즉시 결제 수단을 갱신하세요.',
    isSponsored: false,
    shiftsPriority: false
  },
  duplicate: {
    edition: 'evening',
    source: 'Evening AI Digest',
    title: '스페큘레이티브 디코딩 + FP4 KV 캐시 오후 벤치마크 재확인',
    url: 'https://arxiv.org/abs/2612.04118?utm_source=evening_digest',
    body: '커뮤니티에서 H100 8장 클러스터 재현 결과가 추가됐고, 지연시간 38% 단축 수치는 아침과 동일합니다.',
    isSponsored: false,
    shiftsPriority: false
  },
  'daytime-skip': {
    edition: 'daytime',
    source: 'Tech Rumor Blog',
    title: '스타트업 B사 신규 UI 색상 변경 및 소규모 패치 노트',
    url: 'https://example.com/minor-ui-patch',
    body: '대시보드 폰트와 버튼 간격을 소폭 조정했습니다.',
    isSponsored: false,
    shiftsPriority: false
  }
};

const state = {
  data: null,
  activeTab: 'morning',
  activeTrack: 'all',
  quickMode: false,
  hideRead: false,
  theme: localStorage.getItem('sb-theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
};

const kstTimeFmt = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
});

function formatKst(iso) {
  if (!iso) return '-';
  try {
    return `${kstTimeFmt.format(new Date(iso))} KST`;
  } catch {
    return iso;
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('sb-theme', theme);
  const btn = document.getElementById('theme-toggle-btn');
  if (btn) {
    btn.textContent = theme === 'dark' ? '라이트 모드' : '다크 모드';
  }
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.error || '요청 처리 중 오류가 발생했습니다.');
  }
  return json;
}

async function loadState() {
  const data = await api('/api/state');
  state.data = data;
  renderAll();
}

function filterItems(items) {
  return items
    .filter((item) => {
      if (state.activeTrack !== 'all' && item.track !== state.activeTrack) return false;
      if (state.quickMode && item.priority !== 'P0') return false;
      if (state.hideRead && item.read) return false;
      return true;
    })
    .sort((a, b) => {
      const pDiff = (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
      if (pDiff !== 0) return pDiff;
      return new Date(b.publishedAt) - new Date(a.publishedAt);
    });
}

function renderBadges() {
  const { items = [], paperQueue = [], daytimeMemos = [], meta = {} } = state.data;
  const morningCount = meta.morningMailEmptyMode
    ? 0
    : items.filter((i) => i.edition === 'morning' && !i.read).length;
  const eveningCount = items.filter((i) => i.edition === 'evening' && !i.read).length;
  const paperCount = paperQueue.filter((p) => p.status === 'queued').length;
  const daytimeCount = daytimeMemos.filter((m) => !m.acknowledged).length;

  document.getElementById('badge-morning').textContent = morningCount;
  document.getElementById('badge-evening').textContent = eveningCount;
  document.getElementById('badge-alphaxiv').textContent = paperCount;
  document.getElementById('badge-daytime').textContent = daytimeCount;

  document.getElementById('edition-date-label').textContent = `${meta.editionDateKst || '2026-12-31 (목)'} KST`;
}

function renderUrgentAlerts() {
  const container = document.getElementById('urgent-alerts-section');
  const activeAlerts = (state.data.urgentAlerts || []).filter((a) => !a.acknowledged);

  if (activeAlerts.length === 0) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }

  container.hidden = false;
  container.innerHTML = activeAlerts
    .map(
      (alert) => `
      <article class="urgent-card" data-alert-id="${escapeHtml(alert.id)}">
        <div class="urgent-card-body">
          <div class="urgent-kicker">긴급 계정 알림 우선 안내 · ${escapeHtml(alert.source)} · ${escapeHtml(formatKst(alert.arrivedAt))}</div>
          <h2 class="urgent-title">${escapeHtml(alert.title)}</h2>
          <p class="urgent-desc">${escapeHtml(alert.summary)}</p>
          <p class="urgent-action-line">필요 조치: ${escapeHtml(alert.actionRequired)}</p>
        </div>
        <button type="button" class="btn btn-xs ack-alert-btn" data-id="${escapeHtml(alert.id)}">
          조치 완료
        </button>
      </article>`
    )
    .join('');
}

function renderThreads() {
  const container = document.getElementById('threads-section');
  const showThreads = !state.quickMode && (state.activeTab === 'morning' || state.activeTab === 'evening');
  if (!showThreads) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }

  const threads = (state.data.threadConnections || []).filter((t) =>
    state.activeTrack === 'all' ? true : t.tracks.includes(state.activeTrack)
  );

  if (threads.length === 0) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }

  container.hidden = false;
  container.innerHTML = `
    <div class="section-header-row">
      <h2 class="section-heading">주제 간 연결 (Cross-Topic Synthesis)</h2>
      <span class="section-caption">단순 나열 대신 분야 간 인과·병목 연결을 먼저 봅니다</span>
    </div>
    <div class="threads-grid">
      ${threads
        .map(
          (t) => `
          <article class="thread-card">
            <h3 class="thread-title">${escapeHtml(t.title)}</h3>
            <p class="thread-insight">${escapeHtml(t.insight)}</p>
          </article>`
        )
        .join('')}
    </div>
  `;
}

function renderStoryCard(item) {
  const tracks = state.data.tracks || {};
  const trackLabel = tracks[item.track]?.label || item.track;
  const pClass = `badge-${item.priority.toLowerCase()}`;
  const cardClasses = [
    'story-card',
    item.priority === 'P0' ? 'is-p0' : '',
    item.condensedUpdate ? 'is-condensed' : '',
    item.read ? 'is-read' : ''
  ]
    .filter(Boolean)
    .join(' ');

  const caveatsHtml = (item.caveats || [])
    .map((c) => `<span class="badge badge-caveat">제한 · ${escapeHtml(c)}</span>`)
    .join('');

  const mergedHtml =
    item.mergedSources && item.mergedSources.length > 1
      ? `<span class="badge badge-merged">중복 ${item.mergedSources.length}곳 병합</span>`
      : '';

  const metricsHtml = (item.metrics || [])
    .map((m) => `<span class="metric-chip">${escapeHtml(m)}</span>`)
    .join('');

  const clickbait = item.clickbaitCheck;
  const showClickbaitBox = clickbait && (clickbait.isClickbait || clickbait.note);
  const clickbaitHtml = showClickbaitBox
    ? `<div class="clickbait-box ${clickbait.isClickbait ? '' : 'is-aligned'}">
         <strong>제목-수치 대조 (${escapeHtml(clickbait.status)}):</strong>
         ${
           item.originalHeadline && item.originalHeadline !== item.title
             ? `원문 제목 「${escapeHtml(item.originalHeadline)}」 → `
             : ''
         }${escapeHtml(clickbait.note)}
       </div>`
    : '';

  return `
    <article class="${cardClasses}" data-item-id="${escapeHtml(item.id)}">
      <div class="card-meta-row">
        <span class="badge ${pClass}">${escapeHtml(PRIORITY_LABEL[item.priority] || item.priority)}</span>
        <span class="badge badge-track">${escapeHtml(trackLabel)}</span>
        ${item.condensedUpdate ? '<span class="badge badge-p2">아침·낮 기전달 → 한 줄 확인</span>' : ''}
        ${mergedHtml}
        ${caveatsHtml}
        <span class="read-time">약 ${escapeHtml(item.readMinutes || 2)}분 · ${escapeHtml(formatKst(item.publishedAt))}</span>
      </div>

      <div class="metrics-row" aria-label="핵심 수치">${metricsHtml}</div>

      <h3 class="story-title">${escapeHtml(item.title)}</h3>

      <p class="why-line"><strong>왜 읽을 만한가</strong> ${escapeHtml(item.whyItMatters)}</p>

      ${state.quickMode && !item.condensedUpdate ? '' : `<p class="story-summary">${escapeHtml(item.summary)}</p>`}

      ${state.quickMode ? '' : clickbaitHtml}

      <div class="card-footer">
        <div class="card-source-info">
          <span>출처: ${escapeHtml(item.source)}</span>
          ${item.threadTag ? `<span>· 연결: ${escapeHtml(item.threadTag)}</span>` : ''}
        </div>
        <div class="card-actions">
          ${
            item.url
              ? `<a class="external-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">원문 확인</a>`
              : ''
          }
          <button type="button" class="btn btn-xs toggle-read-btn" data-id="${escapeHtml(item.id)}">
            ${item.read ? '읽음 해제' : '읽음 표시'}
          </button>
        </div>
      </div>
    </article>
  `;
}

function renderMorningView() {
  const { items = [], filteredMailLog = [], meta = {} } = state.data;
  const morningItems = meta.morningMailEmptyMode
    ? []
    : filterItems(items.filter((i) => i.edition === 'morning'));

  const headerHtml = `
    <div class="edition-header">
      <div>
        <h2>매일 아침 메일 브리핑 (별도 유지)</h2>
        <p class="edition-sub">전날 저녁 이후 도착한 메일 중 핵심만 선별 · 업데이트 ${escapeHtml(formatKst(meta.morningUpdatedAt))}</p>
      </div>
      <div class="edition-controls">
        <button type="button" id="toggle-empty-mail-btn" class="btn btn-xs">
          ${meta.morningMailEmptyMode ? '도착 메일 복원 보기' : '관련 메일 없음 상태 테스트'}
        </button>
      </div>
    </div>
  `;

  const bodyHtml =
    morningItems.length === 0
      ? `<div class="empty-briefing-box">
           <strong>관련 메일 없음</strong>
           ${
             meta.morningMailEmptyMode
               ? '전날 저녁 이후 새로 도착한 핵심 관련 메일이 없습니다.'
               : '현재 선택한 트랙/필터 조건에 해당하는 미열람 아침 메일이 없습니다.'
           }
         </div>`
      : `<div class="cards-stack">${morningItems.map(renderStoryCard).join('')}</div>`;

  const filteredHtml = `
    <details class="audit-details">
      <summary>제외·하향 처리된 프로모션 및 단순 알림 메일 (${filteredMailLog.length}건)</summary>
      <ul class="audit-list">
        ${filteredMailLog
          .map(
            (f) => `<li class="audit-item">
              <span><strong>[${escapeHtml(f.disposition)}]</strong> ${escapeHtml(f.title)} — ${escapeHtml(f.source)}</span>
              <span>${escapeHtml(f.reason)}</span>
            </li>`
          )
          .join('')}
      </ul>
    </details>
  `;

  return headerHtml + bodyHtml + filteredHtml;
}

function renderEveningView() {
  const { items = [], meta = {} } = state.data;
  const eveningItems = filterItems(items.filter((i) => i.edition === 'evening'));

  const headerHtml = `
    <div class="edition-header">
      <div>
        <h2>매일 저녁 지난 24시간 뉴스 요약 (아침 브리핑과 분리 유지)</h2>
        <p class="edition-sub">중복 출처 병합 · 아침/낮 기전달 항목은 새 정보 또는 한 줄 확인으로 축약 · 업데이트 ${escapeHtml(formatKst(meta.eveningUpdatedAt))}</p>
      </div>
      <div class="edition-controls">
        <span class="badge badge-p2">아침 브리핑과 별도 유지됨</span>
      </div>
    </div>
  `;

  const bodyHtml =
    eveningItems.length === 0
      ? `<div class="empty-briefing-box"><strong>표시할 저녁 요약 항목 없음</strong>필터 조건을 넓히거나 새 뉴스를 입력하세요.</div>`
      : `<div class="cards-stack">${eveningItems.map(renderStoryCard).join('')}</div>`;

  return headerHtml + bodyHtml;
}

function renderAlphaXivView() {
  const { paperQueue = [], seenLinks = [], meta = {}, tracks = {} } = state.data;
  const note = meta.thursdayNotification || {};

  const filteredPapers = paperQueue.filter((p) => {
    if (state.activeTrack !== 'all' && p.track !== state.activeTrack) return false;
    if (state.hideRead && p.status === 'done') return false;
    return true;
  });

  const bannerHtml = note.shouldNotify
    ? `<div class="notice-banner notice-ok">
         <span>${escapeHtml(note.message)}</span>
         <span class="badge badge-p2">목요일 신규 알림 활성</span>
       </div>`
    : `<div class="notice-banner notice-neutral">
         <span>목요일 alphaXiv 확인 결과 새로 추가된 논문이 없어 별도 알림을 보내지 않았습니다 (이미 본 링크 ${escapeHtml(note.skippedSeenCount || 0)}건 제외).</span>
       </div>`;

  const headerHtml = `
    <div class="edition-header">
      <div>
        <h2>매주 목요일 alphaXiv 논문 대기열</h2>
        <p class="edition-sub">새로 추가된 논문이 있을 때만 짧게 알림 · 이미 본 링크(${seenLinks.length}건)는 재추가하지 않음 · 최근 확인 ${escapeHtml(formatKst(meta.thursdaySyncAt))}</p>
      </div>
      <div class="edition-controls">
        <button type="button" id="sync-alphaxiv-btn" class="btn btn-primary btn-xs">
          목요일 alphaXiv 배치 동기화
        </button>
      </div>
    </div>
  `;

  const addPaperFormHtml = `
    <form id="add-paper-form" class="inline-paper-form">
      <label class="field">
        <span>논문 제목</span>
        <input type="text" id="paper-title-input" placeholder="alphaXiv 논문 제목" required />
      </label>
      <label class="field">
        <span>alphaXiv / arXiv URL</span>
        <input type="url" id="paper-url-input" placeholder="https://www.alphaxiv.org/abs/2612.01011" required />
      </label>
      <label class="field">
        <span>왜 읽을 만한가 (한 줄)</span>
        <input type="text" id="paper-why-input" placeholder="핵심 수치·근거 한 줄" required />
      </label>
      <button type="submit" class="btn btn-xs">대기열 추가</button>
    </form>
    <div id="paper-sync-feedback" class="ingest-feedback" hidden></div>
  `;

  const papersHtml =
    filteredPapers.length === 0
      ? `<div class="empty-briefing-box"><strong>대기열이 비어 있습니다</strong>상단 동기화 버튼으로 새 alphaXiv 논문을 확인할 수 있습니다.</div>`
      : `<div class="cards-stack">
           ${filteredPapers
             .map(
               (p) => `
               <article class="story-card ${p.status === 'done' ? 'is-read' : 'is-p0'}">
                 <div class="card-meta-row">
                   <span class="badge ${p.status === 'done' ? 'badge-p3' : 'badge-p0'}">
                     ${p.status === 'done' ? '읽음 완료 (재추가 차단)' : '대기열 신규'}
                   </span>
                   <span class="badge badge-track">${escapeHtml(tracks[p.track]?.label || p.track)}</span>
                   ${(p.caveats || []).map((c) => `<span class="badge badge-caveat">제한 · ${escapeHtml(c)}</span>`).join('')}
                   <span class="read-time">추가: ${escapeHtml(formatKst(p.addedAt))}</span>
                 </div>
                 <div class="metrics-row">
                   ${(p.metrics || []).map((m) => `<span class="metric-chip">${escapeHtml(m)}</span>`).join('')}
                 </div>
                 <h3 class="story-title">${escapeHtml(p.title)}</h3>
                 <p class="why-line"><strong>왜 읽을 만한가</strong> ${escapeHtml(p.whyItMatters)}</p>
                 <div class="card-footer">
                   <span class="card-source-info">${escapeHtml(p.authors)} · 정규화 링크: ${escapeHtml(p.canonicalUrl)}</span>
                   <div class="card-actions">
                     <a class="external-link" href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer">alphaXiv 열기</a>
                     <button type="button" class="btn btn-xs toggle-paper-btn" data-id="${escapeHtml(p.id)}" data-status="${escapeHtml(p.status)}">
                       ${p.status === 'done' ? '대기열 복구' : '읽음 완료'}
                     </button>
                   </div>
                 </div>
               </article>`
             )
             .join('')}
         </div>`;

  const seenListHtml = `
    <details class="audit-details">
      <summary>이미 본 링크 기록 (${seenLinks.length}건 · 목요일 자동 중복 차단 목록)</summary>
      <ul class="audit-list">
        ${seenLinks.map((link) => `<li class="audit-item"><span>${escapeHtml(link)}</span><span>차단됨</span></li>`).join('')}
      </ul>
    </details>
  `;

  return headerHtml + bannerHtml + addPaperFormHtml + papersHtml + seenListHtml;
}

function renderDaytimeView() {
  const memos = state.data.daytimeMemos || [];
  const visibleMemos = state.hideRead ? memos.filter((m) => !m.acknowledged) : memos;

  const headerHtml = `
    <div class="edition-header">
      <div>
        <h2>낮 우선순위 변동 메모</h2>
        <p class="edition-sub">제약: 낮에 따로 전하는 메모는 읽을 우선순위가 정말 바뀔 때만 짧게 표시합니다</p>
      </div>
      <div class="edition-controls">
        <span class="badge badge-p0">우선순위 변동 게이트 적용</span>
      </div>
    </div>
  `;

  const memosHtml =
    visibleMemos.length === 0
      ? `<div class="empty-briefing-box"><strong>현재 읽기 우선순위를 바꿀 만한 긴급 변동이 없습니다</strong>일반 소식은 저녁 24시간 요약에서 한 번에 정리됩니다.</div>`
      : `<div class="cards-stack">
           ${visibleMemos
             .map(
               (m) => `
               <article class="story-card ${m.acknowledged ? 'is-read' : 'is-p0'}">
                 <div class="card-meta-row">
                   <span class="badge badge-p0">우선순위 상향</span>
                   ${(m.caveats || []).map((c) => `<span class="badge badge-caveat">${escapeHtml(c)}</span>`).join('')}
                   <span class="read-time">${escapeHtml(formatKst(m.publishedAt))}</span>
                 </div>
                 <div class="metrics-row">
                   ${(m.metrics || []).map((mt) => `<span class="metric-chip">${escapeHtml(mt)}</span>`).join('')}
                 </div>
                 <h3 class="story-title">${escapeHtml(m.title)}</h3>
                 <p class="why-line"><strong>변동 사유</strong> ${escapeHtml(m.reason)}</p>
                 <div class="card-footer">
                   <span>낮 짧은 메모 (저녁 요약에 상세/후속만 반영)</span>
                   <div class="card-actions">
                     ${m.url ? `<a class="external-link" href="${escapeHtml(m.url)}" target="_blank" rel="noopener noreferrer">원문 확인</a>` : ''}
                     <button type="button" class="btn btn-xs ack-memo-btn" data-id="${escapeHtml(m.id)}">
                       ${m.acknowledged ? '확인 취소' : '확인 완료'}
                     </button>
                   </div>
                 </div>
               </article>`
             )
             .join('')}
         </div>`;

  return headerHtml + memosHtml;
}

function renderEditionView() {
  const view = document.getElementById('edition-view');
  if (state.activeTab === 'morning') {
    view.innerHTML = renderMorningView();
  } else if (state.activeTab === 'evening') {
    view.innerHTML = renderEveningView();
  } else if (state.activeTab === 'alphaxiv') {
    view.innerHTML = renderAlphaXivView();
  } else {
    view.innerHTML = renderDaytimeView();
  }
}

function renderAll() {
  if (!state.data) return;
  renderBadges();
  renderUrgentAlerts();
  renderThreads();
  renderEditionView();
}

function bindEvents() {
  // Tab switches
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      state.activeTab = btn.dataset.tab;
      renderAll();
    });
  });

  // Track filters
  document.querySelectorAll('.pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.pill').forEach((p) => p.classList.remove('is-active'));
      pill.classList.add('is-active');
      state.activeTrack = pill.dataset.track;
      renderAll();
    });
  });

  // Quick mode toggle
  const quickBtn = document.getElementById('quick-mode-btn');
  quickBtn.addEventListener('click', () => {
    state.quickMode = !state.quickMode;
    quickBtn.setAttribute('aria-pressed', String(state.quickMode));
    renderAll();
  });

  // Hide read
  document.getElementById('hide-read-checkbox').addEventListener('change', (e) => {
    state.hideRead = e.target.checked;
    renderAll();
  });

  // Theme toggle
  document.getElementById('theme-toggle-btn').addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  });

  // Reset demo
  document.getElementById('reset-demo-btn').addEventListener('click', async () => {
    const res = await api('/api/reset-demo', { method: 'POST', body: '{}' });
    state.data = { tracks: state.data.tracks, ...res.store };
    renderAll();
  });

  // Delegated dynamic actions
  document.getElementById('main-content').addEventListener('click', async (e) => {
    const target = e.target.closest('button');
    if (!target) return;

    if (target.classList.contains('ack-alert-btn')) {
      const res = await api(`/api/alerts/${encodeURIComponent(target.dataset.id)}/ack`, { method: 'POST', body: '{}' });
      state.data = { tracks: state.data.tracks, ...res.store };
      renderAll();
    } else if (target.classList.contains('toggle-read-btn')) {
      const res = await api(`/api/items/${encodeURIComponent(target.dataset.id)}/read`, { method: 'POST', body: '{}' });
      state.data = { tracks: state.data.tracks, ...res.store };
      renderAll();
    } else if (target.classList.contains('toggle-paper-btn')) {
      const nextStatus = target.dataset.status === 'done' ? 'queued' : 'done';
      const res = await api(`/api/papers/${encodeURIComponent(target.dataset.id)}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: nextStatus })
      });
      state.data = { tracks: state.data.tracks, ...res.store };
      renderAll();
    } else if (target.classList.contains('ack-memo-btn')) {
      const res = await api(`/api/daytime/${encodeURIComponent(target.dataset.id)}/ack`, { method: 'POST', body: '{}' });
      state.data = { tracks: state.data.tracks, ...res.store };
      renderAll();
    } else if (target.id === 'toggle-empty-mail-btn') {
      const nextEmpty = !state.data.meta.morningMailEmptyMode;
      const res = await api('/api/preferences', {
        method: 'POST',
        body: JSON.stringify({ morningMailEmptyMode: nextEmpty })
      });
      state.data = { tracks: state.data.tracks, ...res.store };
      renderAll();
    } else if (target.id === 'sync-alphaxiv-btn') {
      const res = await api('/api/alphaxiv/sync', { method: 'POST', body: '{}' });
      state.data = { tracks: state.data.tracks, ...res.store };
      renderAll();
      const fb = document.getElementById('paper-sync-feedback');
      if (fb) {
        fb.hidden = false;
        fb.textContent = res.syncResult.added.length > 0
          ? `새 논문 ${res.syncResult.added.length}편 추가됨 · 이미 본 링크 ${res.syncResult.skippedSeen.length}건 자동 제외`
          : `새로 추가된 논문 없음 (이미 본 링크 ${res.syncResult.skippedSeen.length}건 제외, 알림 생략)`;
      }
    }
  });

  // Inline custom alphaXiv paper add
  document.getElementById('main-content').addEventListener('submit', async (e) => {
    if (e.target.id !== 'add-paper-form') return;
    e.preventDefault();
    const title = document.getElementById('paper-title-input').value.trim();
    const url = document.getElementById('paper-url-input').value.trim();
    const whyItMatters = document.getElementById('paper-why-input').value.trim();

    const res = await api('/api/alphaxiv/sync', {
      method: 'POST',
      body: JSON.stringify({
        papers: [{ title, url, whyItMatters, metrics: ['수동 검증 대기'], track: 'ai-llm' }]
      })
    });
    state.data = { tracks: state.data.tracks, ...res.store };
    renderAll();

    const fb = document.getElementById('paper-sync-feedback');
    if (fb) {
      fb.hidden = false;
      fb.textContent = res.syncResult.added.length > 0
        ? `대기열에 논문 1편을 추가했습니다.`
        : `이미 본 링크(또는 대기열 중복)이므로 추가하지 않았습니다: ${url}`;
    }
  });

  // Modal dialog handling
  const dialog = document.getElementById('ingest-dialog');
  const form = document.getElementById('ingest-form');
  const feedback = document.getElementById('ingest-feedback');

  document.getElementById('open-ingest-btn').addEventListener('click', () => {
    feedback.hidden = true;
    dialog.showModal();
  });

  const closeDialog = () => dialog.close();
  document.getElementById('close-ingest-btn').addEventListener('click', closeDialog);
  document.getElementById('cancel-ingest-btn').addEventListener('click', closeDialog);
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) closeDialog();
  });

  document.querySelectorAll('.preset-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const preset = PRESETS[chip.dataset.preset];
      if (!preset) return;
      document.getElementById('ingest-edition').value = preset.edition;
      document.getElementById('ingest-source').value = preset.source;
      document.getElementById('ingest-title').value = preset.title;
      document.getElementById('ingest-url').value = preset.url;
      document.getElementById('ingest-body').value = preset.body;
      document.getElementById('ingest-sponsored').checked = preset.isSponsored;
      document.getElementById('ingest-shifts-priority').checked = preset.shiftsPriority;
      feedback.hidden = true;
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      edition: document.getElementById('ingest-edition').value,
      source: document.getElementById('ingest-source').value,
      title: document.getElementById('ingest-title').value,
      url: document.getElementById('ingest-url').value,
      body: document.getElementById('ingest-body').value,
      isSponsored: document.getElementById('ingest-sponsored').checked,
      shiftsPriority: document.getElementById('ingest-shifts-priority').checked
    };

    try {
      const res = await api('/api/ingest', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      state.data = { tracks: state.data.tracks, ...res.store };

      let message = '선별 규칙을 적용해 브리핑에 추가했습니다.';
      if (res.status === 'urgent_alert') {
        message = '긴급 계정 알림으로 분류되어 최상단 알림 영역에 즉시 고정했습니다.';
      } else if (res.status === 'filtered_out') {
        message = '프로모션/단순 알림 메일로 감지되어 본문에서 제외하고 제외 로그에 기록했습니다.';
        state.activeTab = 'morning';
      } else if (res.status === 'daytime_suppressed') {
        message = res.result.reason;
      } else if (res.status === 'evening_condensed') {
        message = '아침/낮에 이미 전달된 항목과 중복되어 저녁 요약용 한 줄 확인으로 축약했습니다.';
        state.activeTab = 'evening';
      } else if (res.status === 'merged_duplicate') {
        message = res.result.reason;
      } else {
        state.activeTab = payload.edition === 'daytime' ? 'daytime' : payload.edition;
      }

      document.querySelectorAll('.tab-btn').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.tab === state.activeTab);
      });
      renderAll();

      feedback.hidden = false;
      feedback.textContent = message;
    } catch (err) {
      feedback.hidden = false;
      feedback.textContent = err.message;
    }
  });
}

applyTheme(state.theme);
bindEvents();
loadState();
