'use strict';
// Only disposable automatic readings live here. Never compete with the
// localStorage quota for user translations, mappings or personal annotations.
const automaticReadings = (() => {
  let db;
  async function open() {
    if (!db)
      db = new Promise((resolve, reject) => {
        const r = indexedDB.open('kotonoha-readings-120', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('songs');
        r.onerror = r.onblocked = () => reject(Error('無法開啟讀音快取'));
        r.onsuccess = () => {
          const conn = r.result;
          conn.onversionchange = () => {
            conn.close();
            db = null;
          };
          resolve(conn);
        };
      }).catch((e) => {
        db = null;
        throw e;
      });
    return db;
  }
  async function access(key, delta) {
    const data = new TextEncoder().encode(key);
    const id = await crypto.subtle.digest('SHA-256', data);
    const conn = await open();
    return new Promise((resolve, reject) => {
      const tx = conn.transaction('songs', delta ? 'readwrite' : 'readonly');
      const store = tx.objectStore('songs');
      const req = store.get(id);
      let value;
      req.onsuccess = () => {
        value = req.result || {};
        if (delta) {
          // Keep a newer refresh if a slower background job finishes last.
          if (delta.refAt && value.refAt > delta.refAt) {
            delta = { ...delta };
            delete delta.refs;
            delete delta.refAt;
          }
          store.put({ ...value, ...delta }, id);
        }
      };
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error || Error('讀音快取寫入中斷'));
    });
  }
  return {
    async read(key) {
      let guard;
      try {
        return await Promise.race([
          access(key),
          new Promise((resolve) => {
            guard = setTimeout(() => resolve({}), 1000);
          }),
        ]);
      } catch {
        return {};
      } finally {
        clearTimeout(guard);
      }
    },
    write: (key, delta) =>
      access(key, delta).then(
        () => true,
        () => false
      ),
  };
})();
function cacheReference(key, map) {
  refCache.set(key, map);
  while (refCache.size > 40) refCache.delete(refCache.keys().next().value);
}
function cacheDictionary(pairs) {
  for (const [text, tokens] of pairs) kanaCache.set(text, tokens);
  while (kanaCache.size > Math.max(1200, pairs.length)) kanaCache.delete(kanaCache.keys().next().value);
}
// Process immutable song snapshots. No loadSong, player, settings or Worker API.
function storedLyricRows(r) {
  const source = parseLyrics(r.syncedLyrics || r.plainLyrics || '');
  if (!validTimeline(source, Number(r.duration) || 0) && source.some((l) => l.t !== null)) {
    const plain = parseLyrics(r.plainLyrics || '');
    if (plain.length && plain.every((l) => l.t === null)) return plain;
  }
  return source;
}
async function rebuildEntry(r, online, signal) {
  const rows = storedLyricRows(r).map((l) => l.text),
    raw = rows.filter((t) => !isCredit(t));
  if (!raw.some(readingNeeded)) return 'skip';
  const key = JSON.stringify([refKey(r), rows]),
    at = Date.now();
  const old = await automaticReadings.read(key);
  const fallback = refCache.get(key) || new Map(old.refs || []);
  signal.throwIfAborted();
  const result = await queryAnnotations(r, raw, { signal, force: true, online });
  signal.throwIfAborted();
  // Offline refresh and failed source lookups retain usable previous references.
  const best = !online || result.errors ? mergeManualReferences(result.map, fallback) : result.map;
  const texts = [
    ...new Set(
      raw.filter((text) => readingNeeded(text) && referenceCoverage([text], best) < 1).map(displayLyric)
    ),
  ];
  const pairs = [];
  // Incomplete lines need dictionary fallbacks. Manual overrides stay separate.
  for (let i = 0; i < texts.length; i += 60) {
    const chunk = texts.slice(i, i + 60);
    const output = await getReadings(chunk);
    signal.throwIfAborted();
    if (!output || output.length !== chunk.length || !output.every(Array.isArray))
      throw Error('字典未完成');
    chunk.forEach((t, j) => pairs.push([t, output[j]]));
  }
  const delta = { pairs };
  if (online && !result.errors) Object.assign(delta, { refs: [...best], refAt: at });
  const written = await automaticReadings.write(key, delta);
  signal.throwIfAborted();
  cacheDictionary(pairs);
  if (online && !result.errors) cacheReference(key, best);
  if (song && key === refIdentity() && !window.kotoRebuildActive && !editingKana) {
    if (online && !result.errors) {
      refAbort?.abort();
      refReadings.clear();
      for (const [k, v] of best) refReadings.set(k, v);
      $('ref-status').textContent = '全庫重算 · 網路標註 ' + best.size + ' 句';
    }
    repaintReference();
  }
  return !written ? 'memory' : result.errors ? 'partial' : 'ok';
}
let readingBatch = null;
function batchButtons() {
  const running = readingBatch && !readingBatch.paused;
  $('batch-start').hidden = !!running;
  $('batch-start').textContent = readingBatch ? '繼續重算' : '開始重算';
  $('batch-online').disabled = !!readingBatch;
  $('batch-stop').hidden = !running;
  $('batch-cancel').hidden = !readingBatch;
}
function batchSummary(b) {
  return `${b.n}/${b.queue.length} 首 · 完成 ${b.ok} · 部分來源失敗 ${b.partial} · 略過 ${b.skip} · 僅暫存 ${b.memory} · 失敗 ${b.fail}`;
}
$('batch-start').onclick = async () => {
  if (readingBatch && !readingBatch.paused) return;
  const label = $('batch-note'),
    progress = $('batch-progress');
  if (!readingBatch) {
    const queue = Object.values(library)
      .map((e) => e?.record)
      .filter(Boolean);
    if (!queue.length) {
      label.textContent = '目前歌曲庫是空的。';
      return;
    }
    const online = $('batch-online').checked;
    if (
      !confirm(
        '重算本機全庫 ' +
          queue.length +
          ' 首的假名？\n' +
          (online ? '將逐首用歌名查詢曲庫，必要時附歌手。' : '不查詢歌詞網站，字典尚未載入時會下載。') +
          '\n不會呼叫 AI、改翻譯或清除修正。'
      )
    )
      return;
    readingBatch = { queue, online, n: 0, ok: 0, partial: 0, memory: 0, skip: 0, fail: 0 };
  }
  const b = readingBatch,
    controller = new AbortController();
  const { signal } = controller;
  b.controller = controller;
  b.paused = false;
  progress.hidden = false;
  progress.max = b.queue.length;
  progress.value = b.n;
  batchButtons();
  while (b.n < b.queue.length && !signal.aborted) {
    const r = b.queue[b.n];
    label.textContent =
      '正在處理 ' + (b.n + 1) + '/' + b.queue.length + ' · ' + (r.trackName || '自訂歌詞');
    let status;
    try {
      status = await rebuildEntry(r, b.online, signal);
    } catch {
      status = 'fail';
    }
    if (signal.aborted) return;
    b[status]++;
    b.n++;
    progress.value = b.n;
    if (b.online && Math.max(lrCooldown, lqCooldown) > Date.now() && b.n < b.queue.length) {
      $('batch-stop').click();
      label.textContent = '曲庫限流，已暫停。稍後可繼續。' + batchSummary(b);
      return;
    }
    if (b.n < b.queue.length) await new Promise((resolve) => setTimeout(resolve, b.online ? 1200 : 15));
  }
  if (signal.aborted) return;
  label.textContent = '處理完畢 · ' + batchSummary(b);
  readingBatch = null;
  batchButtons();
};
$('batch-stop').onclick = () => {
  if (!readingBatch) return;
  readingBatch.paused = true;
  readingBatch.controller.abort();
  batchButtons();
  $('batch-note').textContent = '已暫停 · ' + batchSummary(readingBatch);
};
$('batch-cancel').onclick = () => {
  if (!readingBatch) return;
  readingBatch.controller.abort();
  $('batch-note').textContent = '已結束，已完成的讀音會保留 · ' + batchSummary(readingBatch);
  readingBatch = null;
  batchButtons();
};
