// Core deterministic curation, deduplication, caveat-detection, and edition-routing engine

export const TRACKS = {
  'ai-llm': {
    id: 'ai-llm',
    label: 'AI·LLM·에이전트',
    tier: '중심',
    weight: 1.0,
    description: 'LLM 성능·추론, 에이전트 인프라, 최신 모델과 논문'
  },
  'dev-tools': {
    id: 'dev-tools',
    label: 'AI·개발 도구',
    tier: '함께',
    weight: 0.85,
    description: 'Langfuse, Ollama, alphaXiv 등 도구 업데이트'
  },
  'java-dist': {
    id: 'java-dist',
    label: 'Java·분산 시스템',
    tier: '함께',
    weight: 0.85,
    description: 'Java 런타임, 동시성, 분산 시스템 및 성능'
  },
  'ai-biz': {
    id: 'ai-biz',
    label: 'AI 제품·투자',
    tier: '함께',
    weight: 0.8,
    description: 'AI 제품 전략, 스타트업 유닛 이코노믹스, 투자 분석'
  }
};

const TRACK_KEYWORDS = {
  'ai-llm': [
    'llm', 'agent', '에이전트', '추론', 'reasoning', 'inference', 'vllm', 'sglang',
    'kv cache', 'quantization', '양자화', 'speculative decoding', 'transformer',
    'moe', 'benchmark', 'swe-bench', 'mmlu', 'rlhf', 'grpo', '모델', '논문',
    'context window', 'mcp', 'tool use', 'multi-agent', 'eval', '토큰'
  ],
  'dev-tools': [
    'langfuse', 'ollama', 'alphaxiv', 'opentelemetry', 'observability',
    'gguf', 'mlx', 'prompt management', 'tracing', 'sdk', 'cli', '개발 도구',
    '로컬 모델', '오픈소스 도구'
  ],
  'java-dist': [
    'java', 'jvm', 'jdk', 'virtual thread', '가상 스레드', 'gc', 'zgc', 'g1gc',
    'netty', 'kafka', 'raft', 'paxos', 'distributed', '분산', 'latency', 'p99',
    'throughput', '처리량', 'spring', 'graalvm', 'lock-free', 'disruptor', '백프레셔'
  ],
  'ai-biz': [
    'startup', '스타트업', '투자', 'funding', 'arr', 'margin', '마진', 'pricing',
    '단가', 'unit economics', '유닛 이코노믹스', 'saas', 'enterprise', '수익성',
    'vc', '시리즈', '인수', 'm&a', '제품 전략', '리텐션'
  ]
};

const URGENT_ACCOUNT_PATTERNS = [
  /api\s*key.*(expir|revok|compromis|leaked)/i,
  /(billing|payment|결제).*(fail|overdue|declined|실패|연체|중단)/i,
  /(account|계정).*(suspend|lock|정지|잠금|보안 경고)/i,
  /(quota|한도|크레딧).*(exhaust|exceed|초과|소진|만료)/i,
  /(토큰|인증서|비밀번호|oauth).*(만료|유출|긴급|재발급)/i,
  /action\s+required/i
];

const PROMO_PATTERNS = [
  /(% ?off|할인|특가|쿠폰|프로모션|black friday|cyber monday)/i,
  /(register now|webinar|웨비나 초대|무료 체험 신청|사전 예약)/i,
  /(liked your|followed you|weekly digest notification|알림 설정|수신 거부|unsubscribe only)/i,
  /(sponsored newsletter|advertisement|광고|제휴 안내)/i
];

const CAVEAT_RULES = [
  {
    key: '유료 장벽',
    patterns: [/paywall/i, /subscriber[- ]only/i, /유료 구독/, /멤버십 전용/, /유료 장벽/, /premium only/i]
  },
  {
    key: '자체 평가',
    patterns: [/self[- ]reported/i, /internal benchmark/i, /vendor benchmark/i, /자체 평가/, /자사 벤치마크/, /자체 측정/]
  },
  {
    key: '후원 콘텐츠',
    patterns: [/sponsored/i, /partner post/i, /paid promotion/i, /후원 콘텐츠/, /협찬/, /유료 광고/]
  },
  {
    key: '검증 안 됨',
    patterns: [/unverified/i, /rumor/i, /leak(ed)?/i, /미확인/, /검증 안 됨/, /루머/, /비공식 유출/, /재현 불가/]
  }
];

const CLICKBAIT_PATTERNS = [
  /충격/, /혁명/, /완전\s*대체/, /종말/, /모든\s*것을\s*바꿀/, /역대급/,
  /\b100x\b/i, /\bdead\b/i, /\bkills\b/i, /\bgame\s*over\b/i, /\beverything\s*changes\b/i,
  /\binsane\b/i, /\bunbelievable\b/i, /\breplaces\s+all\b/i, /\?\!|\!\!/
];

/**
 * Canonicalize URLs so already-seen links (including arXiv/alphaXiv versions and UTM params)
 * are strictly deduplicated.
 */
export function normalizeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

    // Strip tracking query parameters
    const dropParams = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'ref', 'source', 'fbclid', 'gclid', 'mc_cid', 'mc_eid'];
    for (const param of dropParams) {
      parsed.searchParams.delete(param);
    }

    let pathname = parsed.pathname.replace(/\/+$/, '') || '/';

    // Canonicalize arxiv / alphaxiv paper version suffixes (e.g. /abs/2512.01234v2 -> /abs/2512.01234)
    if (host === 'alphaxiv.org' || host === 'arxiv.org') {
      pathname = pathname.replace(/^\/(abs|pdf)\/(\d{4}\.\d{4,5})(v\d+)?(\.pdf)?$/i, '/abs/$2');
    }

    const search = parsed.searchParams.toString();
    return `https://${host}${pathname}${search ? `?${search}` : ''}`;
  } catch {
    return trimmed.toLowerCase().replace(/\/+$/, '');
  }
}

export function classifyTrack(text = '') {
  const lower = text.toLowerCase();
  let bestTrack = 'ai-llm';
  let bestScore = -1;

  for (const [trackId, keywords] of Object.entries(TRACK_KEYWORDS)) {
    let score = 0;
    for (const kw of keywords) {
      if (lower.includes(kw)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestTrack = trackId;
    }
  }
  return bestScore > 0 ? bestTrack : 'ai-llm';
}

export function extractMetrics(text = '') {
  const regex = /(?:\$?\d+(?:[.,]\d+)?\s*(?:%|ms|μs|us|s|초|분|배|x|배속|GB|MB|TB|KB|tok\/s|tokens\/s|rps|qps|M|B|K|원|달러|억원|만\s*달러|개|건|명|위))|(?:\$\d+(?:[.,]\d+)?(?:\/1M|\/M|B|M|K)?)/gi;
  const matches = text.match(regex) || [];
  const unique = [];
  const seen = new Set();
  for (const m of matches) {
    const clean = m.trim();
    if (!seen.has(clean)) {
      seen.add(clean);
      unique.push(clean);
    }
    if (unique.length >= 6) break;
  }
  return unique;
}

export function detectCaveats(text = '') {
  const caveats = [];
  for (const rule of CAVEAT_RULES) {
    if (rule.patterns.some((re) => re.test(text))) {
      caveats.push(rule.key);
    }
  }
  return caveats;
}

export function analyzeHeadlineVsMetrics(title = '', body = '') {
  const isClickbait = CLICKBAIT_PATTERNS.some((re) => re.test(title));
  const bodyMetrics = extractMetrics(body);
  const titleMetrics = extractMetrics(title);

  if (isClickbait && bodyMetrics.length > 0) {
    return {
      isClickbait: true,
      status: '수치 대조됨',
      note: `과장 제목("${title.slice(0, 42)}${title.length > 42 ? '…' : ''}") 대비 본문 핵심 수치: ${bodyMetrics.slice(0, 3).join(', ')}`
    };
  }
  if (isClickbait && bodyMetrics.length === 0) {
    return {
      isClickbait: true,
      status: '근거 수치 부족',
      note: '자극적 표현 대비 본문에 검증 가능한 정량 수치가 없어 주의가 필요합니다.'
    };
  }
  if (titleMetrics.length === 0 && bodyMetrics.length > 0) {
    return {
      isClickbait: false,
      status: '본문 수치 선제시',
      note: `본문 핵심 수치 우선 추출: ${bodyMetrics.slice(0, 3).join(', ')}`
    };
  }
  return {
    isClickbait: false,
    status: bodyMetrics.length > 0 ? '제목-본문 정합' : '정성 분석',
    note: bodyMetrics.length > 0 ? `확인된 수치: ${bodyMetrics.slice(0, 3).join(', ')}` : '정량 수치보다 맥락·아키텍처 분석 중심'
  };
}

export function assessSignalQuality({ title = '', body = '', sourceType = 'news', isSponsored = false }) {
  const combined = `${title}\n${body}`;
  const isUrgentAccountAlert = URGENT_ACCOUNT_PATTERNS.some((re) => re.test(combined));
  const isPromo = !isUrgentAccountAlert && PROMO_PATTERNS.some((re) => re.test(combined));
  const caveats = detectCaveats(combined);
  if (isSponsored && !caveats.includes('후원 콘텐츠')) {
    caveats.push('후원 콘텐츠');
  }

  let disposition = 'keep';
  if (isPromo) {
    disposition = sourceType === 'email' ? 'excluded' : 'demoted';
  }

  return {
    isUrgentAccountAlert,
    isPromo,
    disposition,
    caveats
  };
}

/**
 * Ingest a new raw email / news item / daytime update into the store using all curation rules.
 */
export function curateIncomingItem(raw, store) {
  const title = (raw.title || '').trim();
  const body = (raw.body || '').trim();
  const source = (raw.source || '직접 입력').trim();
  const sourceType = raw.sourceType || (raw.edition === 'morning' ? 'email' : 'news');
  const requestedEdition = raw.edition || (sourceType === 'email' ? 'morning' : 'evening');
  const canonicalUrl = normalizeUrl(raw.url || '');
  const combined = `${title}\n${body}`;

  const quality = assessSignalQuality({ title, body, sourceType, isSponsored: Boolean(raw.isSponsored) });
  const track = raw.track && TRACKS[raw.track] ? raw.track : classifyTrack(combined);
  const metrics = raw.metrics?.length ? raw.metrics : extractMetrics(combined);
  const clickbaitCheck = analyzeHeadlineVsMetrics(title, body);

  // Check urgent account alerts first
  if (quality.isUrgentAccountAlert) {
    const alertItem = {
      id: `alert-${Date.now()}`,
      title: title || '긴급 계정 알림',
      source,
      summary: body.slice(0, 180) || '즉시 확인 및 조치가 필요한 계정 상태 알림입니다.',
      actionRequired: raw.actionRequired || '계정 설정 및 결제/토큰 상태를 즉시 점검하세요.',
      arrivedAt: new Date().toISOString(),
      acknowledged: false
    };
    return { kind: 'urgent_alert', alertItem };
  }

  // Filter out promo / routine notifications
  if (quality.disposition === 'excluded') {
    return {
      kind: 'filtered_out',
      filteredItem: {
        id: `flt-${Date.now()}`,
        title,
        source,
        reason: '프로모션·단순 알림 메일로 자동 제외됨',
        disposition: '제외',
        arrivedAt: new Date().toISOString()
      }
    };
  }

  // Check duplicate / already-seen link or matching title across earlier editions
  const existingItems = store.items || [];
  const seenMatch = existingItems.find((item) => {
    if (canonicalUrl && item.canonicalUrl && item.canonicalUrl === canonicalUrl) return true;
    const normTitleA = title.toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
    const normTitleB = (item.title || '').toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
    return normTitleA.length > 10 && normTitleA === normTitleB;
  });

  // Daytime priority-shift memo strict gate
  if (requestedEdition === 'daytime') {
    const hasHighMetrics = metrics.length >= 2;
    const isMajorShift = Boolean(raw.shiftsPriority) || (hasHighMetrics && !quality.isPromo && track === 'ai-llm');
    if (!isMajorShift) {
      return {
        kind: 'daytime_suppressed',
        reason: '읽기 우선순위(P0/P1)를 바꿀 만한 핵심 변동이 없어 낮 메모 발행을 보류하고 저녁 요약 대기열로 넘겼습니다.'
      };
    }
  }

  // If duplicate found:
  // - In evening edition, if it was already delivered in morning/daytime, condense to a 1-line check or merge new info
  // - Otherwise merge source into existing item
  if (seenMatch) {
    if (requestedEdition === 'evening' && (seenMatch.edition === 'morning' || seenMatch.edition === 'daytime')) {
      const condensedItem = {
        id: `item-${Date.now()}`,
        edition: 'evening',
        track,
        priority: 'P2',
        quickRead: false,
        title: `${seenMatch.title} (아침·낮 기전달 후속 확인)`,
        originalHeadline: title !== seenMatch.title ? title : seenMatch.originalHeadline,
        whyItMatters: raw.whyItMatters || '아침/낮에 이미 다룬 항목으로, 추가 수치 변동 여부만 한 줄로 확인합니다.',
        summary: body ? `새 업데이트: ${body.slice(0, 140)}` : '기존 내용 외 추가 변경 없음 — 한 줄 확인 처리.',
        metrics: metrics.length ? metrics : seenMatch.metrics,
        caveats: Array.from(new Set([...(seenMatch.caveats || []), ...quality.caveats])),
        clickbaitCheck,
        threadTag: seenMatch.threadTag || '기전달 항목 추적',
        source,
        mergedSources: [seenMatch.source, source],
        url: raw.url || seenMatch.url,
        canonicalUrl: canonicalUrl || seenMatch.canonicalUrl,
        readMinutes: 1,
        condensedFromId: seenMatch.id,
        condensedUpdate: true,
        publishedAt: new Date().toISOString(),
        read: false
      };
      return { kind: 'item', item: condensedItem, dedupeAction: 'evening_condensed' };
    }

    return {
      kind: 'merged_duplicate',
      targetId: seenMatch.id,
      mergedSource: source,
      newMetrics: metrics,
      reason: `기존 항목("${seenMatch.title}")과 중복되어 출처를 병합했습니다.`
    };
  }

  const priority = quality.disposition === 'demoted'
    ? 'P3'
    : (track === 'ai-llm' && metrics.length > 0 ? 'P0' : 'P1');

  const item = {
    id: `item-${Date.now()}`,
    edition: requestedEdition,
    track,
    priority,
    quickRead: priority === 'P0',
    title,
    originalHeadline: raw.originalHeadline || title,
    whyItMatters: raw.whyItMatters || buildAutoWhyLine(track, metrics, quality.caveats),
    summary: body || '요약 본문 없음',
    metrics: metrics.length ? metrics : ['정성 보고'],
    caveats: quality.disposition === 'demoted' ? [...quality.caveats, '단순 알림 하향'] : quality.caveats,
    clickbaitCheck,
    threadTag: raw.threadTag || TRACKS[track].label,
    source,
    mergedSources: [source],
    url: raw.url || '',
    canonicalUrl,
    readMinutes: priority === 'P0' ? 2 : 3,
    condensedUpdate: false,
    publishedAt: new Date().toISOString(),
    read: false
  };

  return { kind: 'item', item, dedupeAction: 'new' };
}

function buildAutoWhyLine(track, metrics, caveats) {
  const metricText = metrics.length ? `(${metrics.slice(0, 2).join(', ')})` : '';
  const caveatPrefix = caveats.length ? `[주의: ${caveats[0]}] ` : '';
  switch (track) {
    case 'ai-llm':
      return `${caveatPrefix}추론·에이전트 실무 성능과 직결되는 수치 변화${metricText}를 점검할 필요가 있습니다.`;
    case 'dev-tools':
      return `${caveatPrefix}개발 워크플로(추적·로컬 실행·논문 탐색) 생산성에 바로 영향을 주는 업데이트${metricText}입니다.`;
    case 'java-dist':
      return `${caveatPrefix}JVM·분산 시스템 지연시간 및 처리량 설계에 참고할 실측 근거${metricText}가 포함됐습니다.`;
    case 'ai-biz':
      return `${caveatPrefix}AI 제품 수익성과 원가 구조 변화${metricText}를 가늠할 수 있는 분석입니다.`;
    default:
      return `${caveatPrefix}핵심 관심사 기준 우선 확인이 필요한 소식입니다.`;
  }
}

/**
 * Thursday alphaXiv weekly paper queue synchronization.
 * Strictly checks canonical URLs against seenLinks so previously seen links are never re-added.
 */
export function syncAlphaXivQueue(candidates = [], store) {
  const seenSet = new Set((store.seenLinks || []).map(normalizeUrl));
  const queuedSet = new Set((store.paperQueue || []).map((p) => normalizeUrl(p.url)));

  const added = [];
  const skippedSeen = [];

  for (const paper of candidates) {
    const canon = normalizeUrl(paper.url);
    if (!canon) continue;

    if (seenSet.has(canon) || queuedSet.has(canon)) {
      skippedSeen.push({ title: paper.title, url: paper.url, canonicalUrl: canon });
      continue;
    }

    const entry = {
      id: `paper-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: paper.title,
      authors: paper.authors || 'alphaXiv Featured',
      url: paper.url,
      canonicalUrl: canon,
      whyItMatters: paper.whyItMatters,
      metrics: paper.metrics || [],
      caveats: paper.caveats || [],
      track: paper.track || 'ai-llm',
      addedAt: new Date().toISOString(),
      status: 'queued'
    };
    added.push(entry);
    queuedSet.add(canon);
  }

  return {
    added,
    skippedSeen,
    shouldNotify: added.length > 0,
    noticeText: added.length > 0
      ? `목요일 alphaXiv 대기열에 새 논문 ${added.length}편 추가됨 (이미 본 링크 ${skippedSeen.length}건 제외)`
      : null
  };
}
