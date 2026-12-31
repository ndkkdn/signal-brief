import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  analyzeHeadlineVsMetrics,
  assessSignalQuality,
  classifyTrack,
  curateIncomingItem,
  normalizeUrl,
  syncAlphaXivQueue
} from '../lib/curator.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEED_PATH = path.join(__dirname, '..', 'data', 'seed.json');

test('normalizeUrl canonicalizes tracking params and arXiv/alphaXiv version suffixes', () => {
  assert.equal(
    normalizeUrl('https://www.alphaxiv.org/abs/2612.01011v2?utm_source=digest&ref=mail'),
    'https://alphaxiv.org/abs/2612.01011'
  );
  assert.equal(
    normalizeUrl('https://arxiv.org/pdf/2612.01011.pdf/'),
    'https://arxiv.org/abs/2612.01011'
  );
});

test('syncAlphaXivQueue never re-adds already seen links and notifies only when new papers exist', async () => {
  const seed = JSON.parse(await fs.readFile(SEED_PATH, 'utf8'));

  const firstRun = syncAlphaXivQueue(seed.thursdayCandidatePool, seed);
  assert.equal(firstRun.added.length, 1);
  assert.equal(firstRun.skippedSeen.length, 1);
  assert.equal(firstRun.shouldNotify, true);

  // Add newly accepted links to seenLinks and run again -> should add 0 and shouldNotify=false
  seed.seenLinks.push(...firstRun.added.map((p) => p.canonicalUrl));
  const secondRun = syncAlphaXivQueue(seed.thursdayCandidatePool, seed);
  assert.equal(secondRun.added.length, 0);
  assert.equal(secondRun.shouldNotify, false);
  assert.equal(secondRun.noticeText, null);
});

test('assessSignalQuality detects urgent account alerts and excludes promo emails', () => {
  const urgent = assessSignalQuality({
    title: '[Action Required] Billing failed - API key expiring',
    body: '결제 실패로 24시간 후 API 키가 중단됩니다.',
    sourceType: 'email'
  });
  assert.equal(urgent.isUrgentAccountAlert, true);
  assert.equal(urgent.disposition, 'keep');

  const promo = assessSignalQuality({
    title: '연말 40% 할인 특가 프로모션 쿠폰',
    body: '지금 웨비나 초대 신청하고 할인 받으세요.',
    sourceType: 'email'
  });
  assert.equal(promo.isPromo, true);
  assert.equal(promo.disposition, 'excluded');
});

test('analyzeHeadlineVsMetrics contrasts clickbait titles with concrete body numbers', () => {
  const result = analyzeHeadlineVsMetrics(
    '충격! 모든 백엔드 개발자를 완전히 대체한다?!',
    '실제 동시성 디버깅 통과율은 11%에 머물렀습니다. 2건 도입.'
  );
  assert.equal(result.isClickbait, true);
  assert.equal(result.status, '수치 대조됨');
  assert.match(result.note, /11%/);
});

test('curateIncomingItem condenses morning-delivered duplicates in evening edition and gates casual daytime memos', async () => {
  const seed = JSON.parse(await fs.readFile(SEED_PATH, 'utf8'));

  // Morning duplicate sent to evening -> condensedUpdate
  const eveningDup = curateIncomingItem(
    {
      edition: 'evening',
      source: 'Evening Digest',
      title: '스페큘레이티브 디코딩 재확인',
      url: 'https://arxiv.org/abs/2612.04118?utm_source=test',
      body: 'H100 8장 재현 추가, 지연시간 38% 단축 동일.'
    },
    seed
  );
  assert.equal(eveningDup.kind, 'item');
  assert.equal(eveningDup.dedupeAction, 'evening_condensed');
  assert.equal(eveningDup.item.condensedUpdate, true);
  assert.equal(eveningDup.item.priority, 'P2');

  // Daytime casual update without priority shift -> suppressed
  const daytimeSkip = curateIncomingItem(
    {
      edition: 'daytime',
      source: 'Minor Blog',
      title: 'UI 버튼 간격 조정',
      body: '색상과 여백을 바꿨습니다.',
      shiftsPriority: false
    },
    seed
  );
  assert.equal(daytimeSkip.kind, 'daytime_suppressed');

  // Track classification sanity
  assert.equal(classifyTrack('JDK 25 virtual thread p99 latency Netty'), 'java-dist');
  assert.equal(classifyTrack('Langfuse Ollama GGUF tracing SDK'), 'dev-tools');
});
