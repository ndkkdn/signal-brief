import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TRACKS,
  curateIncomingItem,
  normalizeUrl,
  syncAlphaXivQueue
} from './lib/curator.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const SEED_PATH = path.join(DATA_DIR, 'seed.json');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const PORT = Number(process.env.PORT || 4173);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

async function ensureStore() {
  try {
    const raw = await fs.readFile(STORE_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    const seed = await fs.readFile(SEED_PATH, 'utf8');
    await fs.writeFile(STORE_PATH, seed, 'utf8');
    return JSON.parse(seed);
  }
}

async function saveStore(store) {
  await fs.writeFile(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) {
      throw new Error('Request payload too large');
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text ? JSON.parse(text) : {};
}

async function serveStatic(res, urlPath) {
  const cleanPath = urlPath === '/' ? '/index.html' : urlPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    const data = await fs.readFile(resolved);
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300'
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}

export function createAppServer() {
  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;

    try {
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, time: new Date().toISOString() });
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        const store = await ensureStore();
        return sendJson(res, 200, {
          tracks: TRACKS,
          ...store
        });
      }

      if (req.method === 'POST' && pathname === '/api/ingest') {
        const body = await readJsonBody(req);
        if (!body.title && !body.body) {
          return sendJson(res, 400, { error: '제목 또는 본문을 입력하세요.' });
        }

        const store = await ensureStore();
        const result = curateIncomingItem(body, store);

        if (result.kind === 'urgent_alert') {
          store.urgentAlerts.unshift(result.alertItem);
          await saveStore(store);
          return sendJson(res, 200, { status: 'urgent_alert', result, store });
        }

        if (result.kind === 'filtered_out') {
          store.filteredMailLog.unshift(result.filteredItem);
          await saveStore(store);
          return sendJson(res, 200, { status: 'filtered_out', result, store });
        }

        if (result.kind === 'daytime_suppressed') {
          return sendJson(res, 200, { status: 'daytime_suppressed', result, store });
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
            await saveStore(store);
          }
          return sendJson(res, 200, { status: 'merged_duplicate', result, store });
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
          await saveStore(store);
          return sendJson(res, 200, { status: result.dedupeAction, result, store });
        }

        return sendJson(res, 400, { error: 'Unsupported curation outcome' });
      }

      if (req.method === 'POST' && pathname === '/api/alphaxiv/sync') {
        const body = await readJsonBody(req);
        const store = await ensureStore();
        const candidates = Array.isArray(body.papers) && body.papers.length > 0
          ? body.papers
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

        await saveStore(store);
        return sendJson(res, 200, { syncResult, store });
      }

      const itemReadMatch = pathname.match(/^\/api\/items\/([^/]+)\/read$/);
      if (req.method === 'POST' && itemReadMatch) {
        const id = decodeURIComponent(itemReadMatch[1]);
        const body = await readJsonBody(req);
        const store = await ensureStore();
        const item = store.items.find((i) => i.id === id);
        if (!item) return sendJson(res, 404, { error: 'Item not found' });

        item.read = typeof body.read === 'boolean' ? body.read : !item.read;
        if (item.canonicalUrl && !store.seenLinks.includes(item.canonicalUrl)) {
          store.seenLinks.push(item.canonicalUrl);
        }
        await saveStore(store);
        return sendJson(res, 200, { item, store });
      }

      const paperStatusMatch = pathname.match(/^\/api\/papers\/([^/]+)\/status$/);
      if (req.method === 'POST' && paperStatusMatch) {
        const id = decodeURIComponent(paperStatusMatch[1]);
        const body = await readJsonBody(req);
        const store = await ensureStore();
        const paper = store.paperQueue.find((p) => p.id === id);
        if (!paper) return sendJson(res, 404, { error: 'Paper not found' });

        paper.status = body.status || (paper.status === 'done' ? 'queued' : 'done');
        const canon = normalizeUrl(paper.url);
        if (canon && !store.seenLinks.includes(canon)) {
          store.seenLinks.push(canon);
        }
        await saveStore(store);
        return sendJson(res, 200, { paper, store });
      }

      const alertAckMatch = pathname.match(/^\/api\/alerts\/([^/]+)\/ack$/);
      if (req.method === 'POST' && alertAckMatch) {
        const id = decodeURIComponent(alertAckMatch[1]);
        const store = await ensureStore();
        const alert = store.urgentAlerts.find((a) => a.id === id);
        if (!alert) return sendJson(res, 404, { error: 'Alert not found' });

        alert.acknowledged = !alert.acknowledged;
        await saveStore(store);
        return sendJson(res, 200, { alert, store });
      }

      const memoAckMatch = pathname.match(/^\/api\/daytime\/([^/]+)\/ack$/);
      if (req.method === 'POST' && memoAckMatch) {
        const id = decodeURIComponent(memoAckMatch[1]);
        const store = await ensureStore();
        const memo = store.daytimeMemos.find((m) => m.id === id);
        if (!memo) return sendJson(res, 404, { error: 'Memo not found' });

        memo.acknowledged = !memo.acknowledged;
        await saveStore(store);
        return sendJson(res, 200, { memo, store });
      }

      if (req.method === 'POST' && pathname === '/api/preferences') {
        const body = await readJsonBody(req);
        const store = await ensureStore();
        if (typeof body.morningMailEmptyMode === 'boolean') {
          store.meta.morningMailEmptyMode = body.morningMailEmptyMode;
        }
        await saveStore(store);
        return sendJson(res, 200, { meta: store.meta, store });
      }

      if (req.method === 'POST' && pathname === '/api/reset-demo') {
        const seed = await fs.readFile(SEED_PATH, 'utf8');
        await fs.writeFile(STORE_PATH, seed, 'utf8');
        return sendJson(res, 200, { reset: true, store: JSON.parse(seed) });
      }

      if (req.method === 'GET') {
        return await serveStatic(res, pathname);
      }

      res.writeHead(405);
      res.end('Method Not Allowed');
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Internal server error' });
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const server = createAppServer();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Signal Brief server listening on http://localhost:${PORT}`);
  });
}
