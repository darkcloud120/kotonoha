'use strict';
const $ = (id) => document.getElementById(id);
const ui = Object.fromEntries(
  [
    'query',
    'artist',
    'search',
    'search-status',
    'results',
    'furigana',
    'translation',
    'follow',
    'font-size',
    'font-value',
    'kana-status',
    'manual-title',
    'manual-artist',
    'manual-lyrics',
    'manual-file',
    'import',
    'translation-text',
    'save-translation',
    'translation-status',
    'track-title',
    'track-artist',
    'sync-tag',
    'track-status',
    'lyrics',
    'elapsed',
    'duration',
    'seek',
    'back',
    'play',
    'forward',
    'reset',
    'offset-minus',
    'offset-value',
    'offset-plus',
  ].map((id) => [id, $(id)])
);
let versionName = '',
  rate = 1,
  versionDuration = 0,
  originalRecord = null,
  customLrc = '',
  lastShown = -1,
  lastSecond = -1;
let scrubbing = false,
  scrubIdentity = '';
let song = null,
  lines = [],
  timed = false,
  duration = 0,
  position = 0,
  anchor = 0,
  playing = false,
  offset = 0,
  active = -1,
  generation = 0,
  searchGeneration = 0,
  tokenizerPromise = null,
  frame = 0;
const kanji = /[\p{Script=Han}々〆ヶ]/u;
const hira = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
function parseLyrics(text) {
  const rows = [],
    plain = [];
  const input = String(text || '').replace(/^\uFEFF/, '');
  const fileOffset = Number(input.match(/^\s*\[offset:([+-]?\d+)\]/im)?.[1] || 0) / 1000;
  for (const raw of input.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    if (stamps.length) {
      const text = raw.replace(/\[\d+:\d{1,2}(?:[.:]\d{1,3})?\]/g, '').trim();
      for (const m of stamps) {
        rows.push({
          t: Math.max(0, +m[1] * 60 + +m[2] + (m[3] ? Number('0.' + m[3]) : 0) + fileOffset),
          text,
        });
      }
    } else if (raw.trim() && !/^\s*\[[a-z]+:/i.test(raw)) plain.push({ t: null, text: raw.trim() });
  }
  return rows.length ? rows.sort((a, b) => a.t - b.t) : plain;
}
// A timestamp existing is not enough: zero/near-zero collapsed timelines must not highlight the final line.
function validTimeline(rows, trackDuration = 0) {
  if (!rows.length || rows.some((x) => !Number.isFinite(x.t))) return false;
  const ts = rows.filter((x) => x.text).map((x) => x.t);
  if (!ts.length) return false;
  const span = ts.at(-1) - ts[0],
    distinct = new Set(ts).size;
  if (ts.length > 1 && distinct < 2) return false;
  if (ts.length >= 5 && span < Math.min(8, ts.length * 0.5)) return false;
  if (ts.length >= 8 && trackDuration >= 60 && span < trackDuration * 0.12) return false;
  if (trackDuration > 0 && ts.at(-1) > trackDuration + Math.max(20, trackDuration * 0.1)) return false;
  return true;
}
let kanaWorker = null,
  kanaRequest = 0;
const kanaPending = new Map(),
  kanaCache = new Map();
function kanaStatus(message) {
  ui['kana-status'].textContent = message;
  $('kana-summary').textContent = '假名：' + message;
}
function stopKanaWorker(reason) {
  const worker = kanaWorker;
  kanaWorker = null;
  worker?.terminate();
  for (const p of kanaPending.values()) {
    clearTimeout(p.timer);
    p.reject(new Error(reason));
  }
  kanaPending.clear();
}
function getReadings(texts) {
  if (!kanaWorker) {
    kanaWorker = new Worker('kana-worker.js?v=120final');
    const worker = kanaWorker;
    worker.onmessage = ({ data }) => {
      if (worker !== kanaWorker) return;
      if (Number.isFinite(data.progress)) {
        if (kanaPending.size && lines.some((l) => kanji.test(l.text)))
          kanaStatus(
            `字典載入 ${data.progress}/${data.total}${data.source ? ' · ' + data.source : ''}…`
          );
        return;
      }
      const p = kanaPending.get(data.id);
      if (!p) return;
      clearTimeout(p.timer);
      kanaPending.delete(data.id);
      data.error ? p.reject(new Error(data.error)) : p.resolve(data.tokens);
    };
    worker.onerror = (e) => {
      if (worker === kanaWorker) stopKanaWorker(e.message || '日文字典背景程序失敗');
    };
  }
  const id = ++kanaRequest;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => stopKanaWorker('字典下載逾時，請重試'), 100000);
    kanaPending.set(id, { resolve, reject, timer });
    try {
      kanaWorker.postMessage({ id, texts });
    } catch (e) {
      stopKanaWorker(e.message);
    }
  });
}
// Source-provided readings: keep raw lyrics for existing cache/translation identity.
function lyricParts(text) {
  const out = [];
  let cursor = 0;
  const re =
    /([\p{Script=Han}々〆ヶ0-9０-９]+)[(（]([ぁ-ゖァ-ヺー\u3099\u309a]+)[)）]|[｜|]?([\p{Script=Han}々〆ヶ0-9０-９]+)《([ぁ-ゖァ-ヺー\u3099\u309a]+)》/gu;
  for (const m of text.matchAll(re)) {
    const base = m[1] || m[3],
      reading = m[2] || m[4];
    if (!kanji.test(base)) continue;
    if (m.index > cursor) out.push({ text: text.slice(cursor, m.index) });
    out.push({ text: base, reading: hira(reading.normalize('NFC')) });
    cursor = m.index + m[0].length;
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor) });
  return out;
}
function displayLyric(text) {
  return lyricParts(text)
    .map((p) => p.text)
    .join('');
}
function isCredit(text) {
  return /^\s*(?:作詞(?:・作曲)?|作曲|編曲|編曲者|歌手|歌唱|歌詞|lyrics(?: by)?|music(?: by)?|arrangement|vocal(?:s)?)(?:\s*[:：]\s*)\S/i.test(
    text
  );
}
function renderSourceLine(l, withDictionary = false) {
  const display = displayLyric(l.text);
  const automatic = $('auto-kana-only').checked;
  l.oldSource = '';
  const manual =
    !automatic &&
    typeof correctedTokens === 'function' &&
    resolveReadingConflict(display, correctedTokens(display, l), l, true);
  if (manual) return annotated(l.jp, manual, display);
  const dictionary = withDictionary ? normalSpans(display, kanaCache.get(display)) : [];
  // A manually chosen occurrence or imported reference always wins. A verified
  // performance-specific exception outranks guesses from a different provider.
  const tagged = (list, source) =>
    list.map((s) => ({ ...s, source: s.verified120 ? '本曲核對讀音' : source }));
  const spans = mergeSpans(display, [
    tagged(
      automatic ? [] : resolveReadingConflict(display, referenceFor(display, manualReadings), l, false),
      '自訂參考'
    ),
    tagged(verifiedSongSpans(display, song), '本曲核對讀音'),
    tagged(inlineSpans(l.text), '原文標註'),
    tagged(referenceFor(display), '曲庫參考'),
    tagged(ruleSpans(display, song, 'song'), '本曲讀音'),
    tagged(ruleSpans(display, song, 'common'), '語境規則'),
    tagged(counterSpans(display), '數字量詞'),
    tagged(dictionary, '日文字典'),
  ]);
  const frag = document.createDocumentFragment();
  let pos = 0,
    missing = false;
  for (const r of spans) {
    const gap = display.slice(pos, r.start);
    if (readingNeeded(gap)) missing = true;
    frag.append(document.createTextNode(gap));
    addRuby(frag, display.slice(r.start, r.end), r.reading, r.source);
    pos = r.end;
  }
  const tail = display.slice(pos);
  if (readingNeeded(tail)) missing = true;
  frag.append(document.createTextNode(tail));
  l.jp.replaceChildren(frag);
  return !missing;
}
function addRuby(parent, base, reading, source = '手動修正') {
  const r = document.createElement('ruby'),
    rt = document.createElement('rt');
  r.title = source + ' · ' + reading;
  r.dataset.source = source;
  r.append(document.createTextNode(base));
  rt.textContent = reading;
  r.append(rt);
  parent.append(r);
}
function annotated(parent, tokens, text) {
  if (!Array.isArray(tokens)) {
    parent.textContent = text;
    return false;
  }
  const frag = document.createDocumentFragment();
  let cursor = 0,
    marked = 0,
    missing = 0;
  for (const token of tokens) {
    const base = token.surface_form,
      reading = hira(token.reading || '');
    if (!base) continue;
    const index = text.indexOf(base, cursor);
    if (index < 0) {
      parent.textContent = text;
      return false;
    }
    if (index > cursor) {
      const gap = text.slice(cursor, index);
      frag.append(document.createTextNode(gap));
      if (kanji.test(gap)) missing++;
    }
    cursor = index + base.length;
    if (!kanji.test(base) || !reading || reading === '*') {
      frag.append(document.createTextNode(base));
      if (kanji.test(base)) missing++;
      continue;
    }
    const first = /^[0-9０-９]+\p{Script=Han}/u.test(base) ? 0 : base.search(kanji);
    let last = base.length - 1;
    while (last >= 0 && !kanji.test(base[last])) last--;
    const prefix = base.slice(0, first),
      suffix = base.slice(last + 1),
      a = hira(prefix),
      b = hira(suffix);
    if (reading.startsWith(a) && reading.endsWith(b) && reading.length > a.length + b.length) {
      frag.append(document.createTextNode(prefix));
      addRuby(
        frag,
        base.slice(first, last + 1),
        reading.slice(a.length, reading.length - b.length),
        token.verified120 ? '本曲核對讀音' : undefined
      );
      frag.append(document.createTextNode(suffix));
    } else addRuby(frag, base, reading, token.verified120 ? '本曲核對讀音' : undefined);
    marked++;
  }
  if (cursor < text.length) {
    const tail = text.slice(cursor);
    frag.append(document.createTextNode(tail));
    if (kanji.test(tail)) missing++;
  }
  parent.replaceChildren(frag);
  return marked > 0 && missing === 0;
}
// Older LRCLIB translations and profiles used only the numeric id. Preserve
// that owner and give different ordered text a separate, reversible key.
const originalPrefix = 'kotonoha.v120.original.';
const orderedText = (r) => parseLyrics(r.syncedLyrics || r.plainLyrics || '').map((l) => l.text);
function key(pin = false) {
  if (!song) return null;
  const prefix = 'kotonoha.v1.translation.';
  const rows = orderedText(song);
  if (song.id == null) return prefix + JSON.stringify([song.trackName, song.artistName, rows]);
  const legacy = prefix + 'lrclib:' + song.id,
    marker = originalPrefix + song.id,
    signature = JSON.stringify(rows);
  let owner = '';
  try {
    owner = localStorage.getItem(marker) || '';
  } catch {}
  if (!owner && typeof library !== 'undefined') {
    const saved = Object.values(library)
      .filter((e) => e?.record?.id === song.id)
      .sort((a, b) => a.last - b.last)[0];
    if (saved) owner = JSON.stringify(orderedText(saved.record));
  }
  if (!owner) owner = signature;
  if ((pin || owner !== signature) && !song._provisional && !song._searchPlaceholder) {
    try {
      if (!localStorage.getItem(marker)) localStorage.setItem(marker, owner);
    } catch {}
  }
  return signature === owner ? legacy : legacy + '.text.' + signature;
}
function compatibleProfile(profile, r) {
  if (
    !profile ||
    typeof profile.name !== 'string' ||
    !Number.isFinite(profile.rate) ||
    profile.rate < 0.5 ||
    profile.rate > 2 ||
    !Number.isFinite(profile.offset) ||
    !Number.isFinite(profile.duration) ||
    profile.duration < 0 ||
    typeof profile.lrc !== 'string'
  )
    return false;
  return (
    !profile.lrc ||
    JSON.stringify(orderedText({ syncedLyrics: profile.lrc })) === JSON.stringify(orderedText(r))
  );
}
function readTranslations() {
  try {
    const v = JSON.parse(localStorage.getItem(key()) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function setTranslations(values) {
  let n = 0,
    filled = 0;
  for (const line of lines) {
    if (!line.text) continue;
    line.zh.textContent = values[n++] || '';
    if (line.zh.textContent.trim()) filled++;
  }
  if (typeof queueCenter === 'function') queueCenter();
  $('translation-summary').textContent = n
    ? filled
      ? `中文：${filled}/${n} 句已翻譯`
      : '中文：尚未翻譯 · 點此設定'
    : '中文：等待歌詞';
  updateLibraryTranslation();
}
function timeString(t) {
  t = Math.floor(Math.max(0, t));
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
}
function now() {
  return clamp(
    position +
      (playing
        ? ((performance.now() - anchor) / 1000) *
          (typeof syncLocked === 'function' && syncLocked() ? remote.speed || 1 : 1)
        : 0),
    0,
    duration
  );
}
function setPlaying(on) {
  position = now();
  anchor = performance.now();
  playing = on && timed && duration > 0 && position < duration;
  ui.play.textContent = playing ? 'Ⅱ' : '▶';
  ui.play.setAttribute('aria-label', playing ? '暫停歌詞計時' : '啟動歌詞計時');
  if (playing && !frame) frame = setTimeout(tick, 100);
  if (!playing && frame) {
    clearTimeout(frame);
    frame = 0;
  }
  update();
}
function seek(t) {
  if (typeof syncLocked === 'function' && syncLocked()) return;
  position = clamp(t, 0, duration);
  anchor = performance.now();
  update();
}
function tick() {
  frame = 0;
  if (!playing) return;
  update();
  if (now() >= duration) {
    setPlaying(false);
    return;
  }
  frame = setTimeout(tick, 100);
}
function lineAt(t) {
  let lo = 0,
    hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
function centerActive(behavior = 'smooth') {
  if (!ui.follow.checked || active < 0 || !lines[active]?.el || lines[active].credit) return;
  const panel = ui.lyrics,
    el = lines[active].el,
    pr = panel.getBoundingClientRect(),
    lr = el.getBoundingClientRect();
  const top = clamp(
    panel.scrollTop + lr.top - pr.top - panel.clientTop - (panel.clientHeight - lr.height) / 2,
    0,
    Math.max(0, panel.scrollHeight - panel.clientHeight)
  );
  if (Math.abs(panel.scrollTop - top) > 2)
    panel.scrollTo({
      top,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : behavior,
    });
}
function update() {
  const t = now();
  if (!scrubbing && Math.floor(t) !== lastSecond) {
    lastSecond = Math.floor(t);
    ui.elapsed.textContent = timeString(t);
  }
  if (!scrubbing && Math.round(t * 10) !== lastShown) {
    lastShown = Math.round(t * 10);
    ui.seek.value = String(t);
  }
  if (!timed) return;
  const n = lineAt(t * rate + offset + 1e-7);
  if (n === active) return;
  if (active >= 0) lines[active]?.el.classList.remove('active');
  active = n;
  if (n >= 0) {
    lines[n].el.classList.add('active');
    centerActive();
  } else if (ui.follow.checked) ui.lyrics.scrollTo({ top: 0, behavior: 'instant' });
}
let recenterFrame = 0;
function queueCenter() {
  cancelAnimationFrame(recenterFrame);
  recenterFrame = requestAnimationFrame(() => centerActive('instant'));
}
if (typeof ResizeObserver === 'function') new ResizeObserver(queueCenter).observe(ui.lyrics);
function updateControls() {
  for (const x of ['seek', 'back', 'play', 'forward', 'reset', 'offset-minus', 'offset-plus'])
    ui[x].disabled = !timed;
  if (typeof syncLocked === 'function' && syncLocked()) {
    const usable = loadedKey === remoteKey && !remote.ad;
    const canSeek = usable && duration > 0 && (remote.controls ? remote.controls.seek === true : timed);
    const canPlay = usable && remote.controls?.[remote.playing ? 'pause' : 'play'] === true;
    for (const x of ['seek', 'back', 'forward', 'reset']) ui[x].disabled = !canSeek;
    ui.play.disabled = !canPlay;
    ui.play.textContent = remote.playing ? 'Ⅱ' : '▶';
    ui.play.setAttribute('aria-label', remote.playing ? '暫停音樂' : '繼續播放音樂');
  }
  if (ui.seek.max !== String(duration || 1)) ui.seek.max = String(duration || 1);
  ui.duration.textContent = timeString(duration);
  ui['offset-value'].textContent = (offset > 0 ? '+' : '') + offset.toFixed(1) + ' s';
  renderLyricInfo();
}
let annotationRun = 0;
async function addReadings(g) {
  const run = ++annotationRun,
    valid = () => g === generation && run === annotationRun;
  const retry = $('retry-kana');
  const candidates = lines.filter((l) => !l.credit && readingNeeded(l.text));
  const needed = [
    ...new Set(candidates.filter((l) => !renderSourceLine(l, true)).map((l) => displayLyric(l.text))),
  ];
  notifyReadings();
  retry.disabled = !candidates.length;
  if (!candidates.length) {
    kanaStatus(lines.length ? '沒有需要標註的漢字' : '等待歌詞');
    return;
  }
  if (!needed.length) {
    kanaStatus('已標註 ' + candidates.length + ' 句（特殊唱法可能有誤）');
    queueCenter();
    return;
  }
  kanaStatus('載入日文字典與讀音…');
  try {
    const missing = needed.filter((t) => !kanaCache.has(t));
    if (missing.length) {
      const tokens = await getReadings(missing);
      if (!valid()) return;
      missing.forEach((t, i) => kanaCache.set(t, tokens[i]));
      while (kanaCache.size > Math.max(1200, needed.length))
        kanaCache.delete(kanaCache.keys().next().value);
    }
    if (!valid()) return;
    let failures = 0,
      count = 0;
    const current = lines.slice();
    for (let i = 0; i < current.length; i++) {
      if (!valid()) return;
      const l = current[i];
      if (!l.credit && readingNeeded(l.text)) {
        count++;
        try {
          if (!renderSourceLine(l, true)) failures++;
        } catch {
          failures++;
        }
      }
      if (i % 8 === 7) await new Promise((r) => setTimeout(r, 0));
    }
    if (!valid()) return;
    notifyReadings();
    kanaStatus(
      failures
        ? `已處理 ${count} 句，其中 ${failures} 句含未識別讀音`
        : `已標註 ${count} 句（特殊唱法可能有誤）`
    );
    if (ui.follow.checked && active >= 0) {
      lines[active]?.el.classList.remove('active');
      active = -1;
      update();
    }
  } catch (e) {
    if (valid()) kanaStatus('載入失敗：' + e.message + '；可重試。');
    return false;
  }
}
$('retry-kana').onclick = () => {
  if (!song) return;
  annotationRun++;
  stopKanaWorker('手動重試');
  for (const l of lines) {
    kanaCache.delete(displayLyric(l.text));
    for (const p of lyricParts(l.text)) kanaCache.delete(p.text);
  }
  dictionaryTask = addReadings(generation);
};
$('translation-summary').onclick = () => {
  openAISettings();
};
let dictionaryTask = Promise.resolve(),
  referenceTask = Promise.resolve();
function startSongReadings(fresh = false, records = []) {
  if (fresh) {
    for (const l of lines) kanaCache.delete(displayLyric(l.text));
  }
  const g = generation;
  const cacheKey = refIdentity();
  const disk =
    !song.demo && lines.some((l) => readingNeeded(l.text))
      ? automaticReadings.read(cacheKey)
      : Promise.resolve({});
  referenceTask = findReference(song, g, fresh, records, disk);
  const reference = referenceTask;
  const run = annotationRun;
  dictionaryTask = (async () => {
    // Let real annotations paint first. Do not hold an offline user hostage to
    // a slow provider. Later matches repaint above any provisional dictionary.
    const cached = await disk;
    if (g !== generation || run !== annotationRun) return false;
    if (!fresh && Array.isArray(cached.pairs)) cacheDictionary(cached.pairs);
    await Promise.race([reference.catch(() => {}), new Promise((done) => setTimeout(done, 280))]);
    if (g !== generation || run !== annotationRun) return false;
    return addReadings(g);
  })();
}
$('toggle-reading').onclick = () => {
  showOldReading = !showOldReading;
  repaintReference();
};
$('auto-kana-only').onchange = () => {
  if (!song) return;
  if ($('auto-kana-only').checked && editingKana) $('kana-edit').click();
  repaintReference();
  dictionaryTask = addReadings(generation);
  $('kana-preview-note').hidden = !$('auto-kana-only').checked;
};
let lyricSearchView = null;
function lyricEmpty(state) {
  const messages = {
    searching: '搜尋歌詞中…',
    empty: '沒有可顯示的歌詞。',
    error: '歌詞搜尋連線失敗，請重新搜尋。',
    cancelled: '搜尋已停止，可重新搜尋。',
  };
  ui.lyrics.replaceChildren();
  ui.lyrics.classList.remove('timed');
  ui.lyrics.setAttribute('aria-busy', String(state === 'searching'));
  const p = document.createElement('div');
  p.className = 'empty lyric-empty';
  p.setAttribute('role', 'status');
  if (state === 'searching') {
    const spinner = document.createElement('span');
    spinner.className = 'search-spinner';
    spinner.setAttribute('aria-hidden', 'true');
    p.append(spinner);
  }
  const label = document.createElement('p');
  label.textContent = messages[state] || messages.empty;
  p.append(label);
  ui.lyrics.append(p);
}
function startLyricSearch(title, artist, g) {
  loadSong({ trackName: title, artistName: artist, plainLyrics: '', _searchPlaceholder: true });
  lyricSearchView = g;
  ui['sync-tag'].textContent = '搜尋中';
  ui['track-status'].textContent = '正在搜尋歌詞…';
  lyricEmpty('searching');
}
function finishLyricSearch(g, state) {
  if (lyricSearchView !== g) return;
  lyricSearchView = null;
  ui['sync-tag'].textContent = '未載入';
  lyricEmpty(state);
}
function cancelLyricSearch() {
  if (lyricSearchView !== null) finishLyricSearch(lyricSearchView, 'cancelled');
}
function renderLyricInfo() {
  const box = $('lyric-info');
  if (!box) return;
  const r = song;
  box.hidden = !r || r._searchPlaceholder || !lines.some((l) => l.text);
  if (box.hidden) return;
  const d = Number(r.duration);
  const known = Number.isFinite(d) && d > 0;
  const actual =
    typeof syncLocked === 'function' && syncLocked() && loadedKey === remoteKey && !remote.ad
      ? Number(remote.duration)
      : 0;
  const playbackKnown = Number.isFinite(actual) && actual > 0;
  const fields = {
    'lyric-source': r.demo ? '自創示範' : sourceName(r),
    'lyric-name': r.trackName || '未知歌曲',
    'lyric-artist': r.artistName || '未知歌手',
    'lyric-length': known ? timeString(d) : '未知',
    'lyric-player-length': playbackKnown ? timeString(actual) : '未取得播放器長度',
    'lyric-length-delta':
      known && playbackKnown
        ? (actual - d > 0 ? '+' : '') + (Math.round((actual - d) * 10) / 10).toFixed(1) + ' 秒'
        : '—',
  };
  for (const [id, value] of Object.entries(fields)) {
    const el = $(id);
    if (el.textContent !== value) el.textContent = value;
  }
  $('lyric-provisional').hidden = !r._provisional;
}

function loadSong(record, profile = null) {
  const job = window.kotoRebuildActive;
  const rebuilding = !!job && job.installing === record;
  if (!rebuilding) {
    if (job) {
      job.controller.abort();
      window.kotoRebuildActive = null;
      $('rebuild-song').removeAttribute('aria-busy');
    }
    $('auto-kana-only').checked = false;
    $('kana-preview-note').hidden = true;
    $('rebuild-status').textContent = '';
  }
  if (tap) cancelTap('已切換歌曲，未儲存對時。');
  lyricSearchView = null;
  ui.lyrics.setAttribute('aria-busy', 'false');
  scrubbing = false;
  setPlaying(false);
  generation++;
  if (!profile) {
    originalRecord = record;
    versionName = '';
    rate = 1;
    versionDuration = 0;
    customLrc = '';
  } else {
    versionName = profile.name;
    rate = profile.rate;
    versionDuration = profile.duration;
    customLrc = profile.lrc;
  }
  showOldReading = false;
  $('reading-conflict').hidden = true;
  $('reading-sources').textContent = '';
  song = record;
  $('confirm-match').hidden = !record._provisional;
  $('see-results').hidden = !record._provisional || !ui.results.childElementCount;
  document.body.classList.toggle('provisional-match', !!record._provisional);
  refReadings.clear();
  manualReadings.clear();
  lines = parseLyrics(customLrc || record.syncedLyrics || record.plainLyrics || '');
  timed = validTimeline(lines, customLrc ? versionDuration : Number(record.duration) || 0);
  if (!timed && lines.some((x) => x.t !== null)) {
    const plain = parseLyrics(record.plainLyrics || '');
    lines = (plain.length && plain.every((x) => x.t === null) ? plain : lines).map((x) => ({
      ...x,
      t: null,
    }));
  }
  offset = profile?.offset || 0;
  if (!profile) {
    try {
      offset = JSON.parse(localStorage.getItem(profileKey('')) || '{}').offset || 0;
    } catch {}
  }
  duration = timed
    ? versionDuration ||
      Math.max((Number(record.duration) || 0) / rate, (lines.at(-1).t - offset) / rate + 5)
    : 0;
  position = 0;
  lastShown = -1;
  lastSecond = -1;
  active = -1;
  ui['track-title'].textContent = record.trackName || '自訂歌曲';
  ui['track-title'].title = ui['track-title'].textContent;
  ui['track-artist'].textContent =
    (record.artistName || '未知歌手') +
    (versionName && !/^(YT Music|YouTube) · /.test(versionName) ? ' · ' + versionName : '');
  ui['sync-tag'].textContent = timed ? 'LRC 同步' : '純文字';
  ui['track-status'].textContent =
    '來源：' +
    sourceName(record) +
    '｜' +
    (timed
      ? '手動同步：音樂開始時啟動下方計時器。'
      : '沒有時間戳，暫時只能閱讀；可匯入 LRC 取得同步功能。');
  if (record.demo) ui['track-status'].textContent = '自創句子示範，沒有音訊；按 ▶ 即可測試自動捲動。';
  ui.lyrics.replaceChildren();
  ui.lyrics.classList.toggle('timed', timed);
  const occurrences = new Map();
  for (const l of lines) {
    const visible = displayLyric(l.text);
    l.rubyOccurrence = occurrences.get(visible) || 0;
    occurrences.set(visible, l.rubyOccurrence + 1);
    const el = document.createElement('div');
    el.className = 'line' + (timed ? ' timed' : '');
    const jp = document.createElement('div');
    jp.className = 'jp';
    jp.lang = 'ja';
    l.credit = isCredit(l.text);
    if (l.credit) el.classList.add('lyric-credit');
    jp.textContent = displayLyric(l.text) || '♪';
    const zh = document.createElement('div');
    zh.className = 'zh';
    el.append(jp, zh);
    if (timed) {
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.addEventListener('click', () => seekLyric(l));
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          seekLyric(l);
        }
      });
    }
    l.el = el;
    l.jp = jp;
    l.zh = zh;
    if (l.text && !l.credit) renderSourceLine(l);
    ui.lyrics.append(el);
  }
  if (!lines.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = '沒有可顯示的歌詞。';
    ui.lyrics.append(p);
  }
  ui.lyrics.scrollTop = 0;
  const saved = readTranslations();
  const cached =
    typeof readAITranslation === 'function'
      ? readAITranslation(lines.filter((l) => l.text).map((l) => l.text))
      : [];
  const values = saved.some((x) => typeof x === 'string' && x.trim())
    ? saved
    : cached.length
      ? cached
      : record.translations || [];
  ui['translation-text'].value = values.join('\n');
  ui['translation-status'].textContent = '';
  setTranslations(values);
  updateControls();
  update();
  fillVersionFields();
  $('rebuild-song').disabled = rebuilding || !!record.demo || !lines.some((l) => l.text);
  startSongReadings(rebuilding, rebuilding ? job.records : []);
  if (typeof onAITrackLoaded === 'function') onAITrackLoaded();
  rememberSong();
  refreshCover();
}
let manualSearchController = null;
ui.search.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (matchMedia('(max-width: 900px)').matches) {
    document.activeElement?.blur();
    document.querySelector('.player').scrollIntoView({ block: 'start' });
  }
  const q = ui.query.value.trim(),
    artist = ui.artist.value.trim();
  if (!q) return;
  manualLookup = true;
  pendingMetadata = false;
  const g = ++searchGeneration;
  manualSearchController?.abort();
  manualSearchController = new AbortController();
  requestController?.abort();
  const valid = () => g === searchGeneration;
  ui.results.replaceChildren();
  const queries = queriesFor({ title: q, artist });
  offerAlternateTitles([]);
  sourceLinks(queries[0] || q, artist);
  ui['search-status'].textContent = '搜尋中…';
  loadedKey = '';
  selectedRecord = null;
  startLyricSearch(q, artist, g);
  try {
    const { records, errors } = await searchSources(
      { title: q, artist, duration: 0 },
      queries,
      manualSearchController.signal,
      (m) => {
        if (valid()) ui['search-status'].textContent = m;
      }
    );
    if (!valid()) return;
    resultsList(records);
    const choice = displayChoice(records, { title: q, artist, duration: 0 }, queries);
    if (!choice || choice.provisional) offerAlternateTitles(queries, artist);
    if (choice) {
      const r = {
        ...choice.record,
        ...(choice.provisional || syncLocked() ? { _provisional: true } : {}),
      };
      if (syncLocked()) activateRecord(r);
      else loadSong(r);
      ui['search-status'].textContent =
        `找到 ${records.length} 筆歌詞；已顯示${r._provisional ? '候選（請確認）' : '最佳結果'}。可從清單切換。`;
    } else {
      ui['search-status'].textContent =
        '找不到歌詞，可使用下方連結或手動匯入。' + (errors.length ? ' 部分來源連線失敗。' : '');
      ui['track-status'].textContent = errors.length
        ? '部分曲庫連線失敗，可重新搜尋。'
        : '搜尋完成，未找到歌詞。';
      finishLyricSearch(g, errors.length ? 'error' : 'empty');
    }
  } catch (err) {
    if (valid()) {
      ui['search-status'].textContent = '搜尋失敗：' + err.message;
      ui['track-status'].textContent = '歌詞載入失敗。';
      finishLyricSearch(g, 'error');
    }
  }
});
ui['manual-file'].addEventListener('change', async () => {
  const f = ui['manual-file'].files[0];
  if (f)
    try {
      ui['manual-lyrics'].value = await f.text();
    } catch {
      alert('無法讀取檔案');
    }
});
ui.import.addEventListener('click', () => {
  const text = ui['manual-lyrics'].value;
  if (!parseLyrics(text).length) {
    alert('請輸入歌詞或有效的 LRC 檔案');
    return;
  }
  (typeof selectSyncRecord === 'function' ? selectSyncRecord : loadSong)({
    trackName: ui['manual-title'].value.trim() || '自訂歌曲',
    artistName: ui['manual-artist'].value.trim(),
    syncedLyrics: text,
  });
});
ui['save-translation'].addEventListener('click', () => {
  if (!song) {
    ui['translation-status'].textContent = '請先選擇歌曲';
    return;
  }
  const value = ui['translation-text'].value.split(/\r?\n/);
  setTranslations(value);
  try {
    localStorage.setItem(key(true), JSON.stringify(value));
    ui['translation-status'].textContent = '已儲存於此瀏覽器。';
  } catch {
    ui['translation-status'].textContent = '已套用，但瀏覽器儲存失敗。';
  }
  const count = lines.filter((l) => l.text).length;
  if (value.length !== count)
    ui['translation-status'].textContent += ` 原文有 ${count} 行，目前貼入 ${value.length} 行。`;
});
ui.furigana.addEventListener('change', () => {
  ui.lyrics.classList.toggle('hide-ruby', !ui.furigana.checked);
  queueCenter();
});
ui.translation.addEventListener('change', () => {
  ui.lyrics.classList.toggle('hide-translation', !ui.translation.checked);
  queueCenter();
});
ui.follow.addEventListener('change', () => {
  if (ui.follow.checked) {
    active = -1;
    for (const l of lines) l.el.classList.remove('active');
    update();
  }
});
ui['font-size'].addEventListener('input', () => {
  document.documentElement.style.setProperty('--lyric-size', ui['font-size'].value + 'px');
  ui['font-value'].textContent = ui['font-size'].value;
  queueCenter();
});
ui.play.addEventListener('click', () => {
  if (syncLocked()) {
    sendTransport(remote.playing ? 'pause' : 'play');
    return;
  }
  if (!playing && now() >= duration) seek(0);
  setPlaying(!playing);
});
function jumpPlayback(t) {
  if (syncLocked()) sendTransport('seek', t);
  else seek(t);
}
function beginScrub() {
  if (!scrubbing) {
    scrubbing = true;
    scrubIdentity = syncLocked() ? remoteKey : 'local:' + generation;
  }
}
function endScrub(commit) {
  if (!scrubbing) return;
  const t = Number(ui.seek.value),
    same = scrubIdentity === (syncLocked() ? remoteKey : 'local:' + generation);
  scrubbing = false;
  lastShown = -1;
  lastSecond = -1;
  if (commit && same && !ui.seek.disabled) jumpPlayback(t);
  update();
}
ui.seek.addEventListener('pointerdown', beginScrub);
ui.seek.addEventListener('input', () => {
  beginScrub();
  ui.elapsed.textContent =
    timeString(Number(ui.seek.value)) + '.' + (Math.round(Number(ui.seek.value) * 10) % 10);
  if (!syncLocked()) seek(Number(ui.seek.value));
});
ui.seek.addEventListener('change', () => {
  if (!scrubbing) beginScrub();
  endScrub(true);
});
ui.seek.addEventListener('pointerup', () => setTimeout(() => endScrub(false), 0));
ui.seek.addEventListener('pointercancel', () => endScrub(false));
ui.seek.addEventListener('blur', () => endScrub(false));
ui.seek.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') endScrub(false);
});
ui.back.addEventListener('click', () => jumpPlayback(now() - 5));
ui.forward.addEventListener('click', () => jumpPlayback(now() + 5));
ui.reset.addEventListener('click', () => {
  if (!syncLocked()) setPlaying(false);
  jumpPlayback(0);
});
function adjust(n) {
  offset = clamp(offset + n, -120, 120);
  updateControls();
  update();
  if (song) saveProfile();
}
ui['offset-minus'].addEventListener('click', () => adjust(-0.5));
ui['offset-plus'].addEventListener('click', () => adjust(0.5));
updateControls();

function profileKey(name) {
  return 'kotonoha.v2.version.' + key() + '.' + name;
}
function saveProfile() {
  try {
    key(true);
    localStorage.setItem(
      profileKey(versionName),
      JSON.stringify({ name: versionName, rate, duration: versionDuration, lrc: customLrc, offset })
    );
    $('version-status').textContent = '已儲存於此瀏覽器：' + (versionName || '原始版本');
    if (typeof rememberSyncProfile === 'function') rememberSyncProfile();
    return true;
  } catch {
    $('version-status').textContent = '無法儲存版本（瀏覽器空間不足或已停用）。';
    return false;
  }
}
function formatLrc(rows) {
  return rows
    .map((l) => {
      if (l.t === null) return l.text;
      const cs = Math.round(l.t * 100),
        m = Math.floor(cs / 6000),
        s = Math.floor(cs / 100) % 60;
      return `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}] ${l.text}`;
    })
    .join('\n');
}
function fillVersionFields() {
  $('version-name').value = versionName;
  $('version-rate').value = rate;
  $('version-duration').value = versionDuration || '';
  $('version-lrc').value = formatLrc(lines);
  $('version-status').textContent = versionName ? '目前版本：' + versionName : '目前版本：原始錄音';
  $('ai-status').textContent = '';
}
$('version-load').onclick = () => {
  if (!song) return;
  const name = $('version-name').value.trim();
  if (!name) {
    loadSong(originalRecord);
    return;
  }
  let profile;
  try {
    profile = JSON.parse(localStorage.getItem(profileKey(name)) || 'null');
  } catch {}
  if (profile && !compatibleProfile(profile, originalRecord)) {
    $('version-status').textContent = '此時間軸屬於不同原文，原版本已保留。';
    return;
  }
  loadSong(originalRecord, profile || { name, rate: 1, duration: 0, lrc: '', offset: 0 });
  saveProfile();
};
$('version-original').onclick = () => {
  if (song) loadSong(originalRecord);
};
$('version-save').onclick = () => {
  if (!song) return;
  const name = $('version-name').value.trim(),
    r = Number($('version-rate').value),
    d = Number($('version-duration').value) || 0,
    lrc = $('version-lrc').value;
  const rows = parseLyrics(lrc),
    original = parseLyrics(originalRecord.syncedLyrics || originalRecord.plainLyrics || '');
  if (!name) {
    $('version-status').textContent = '請先輸入版本名稱，例如 Hanon cover。';
    return;
  }
  if (!Number.isFinite(r) || r < 0.5 || r > 2 || d < 0 || d > 7200) {
    $('version-status').textContent = '倍率需為 0.5–2，歌曲長度需為 1–7200 秒或留空。';
    return;
  }
  if (JSON.stringify(rows.map((x) => x.text)) !== JSON.stringify(original.map((x) => x.text))) {
    $('version-status').textContent =
      '請保持原文與句子順序不變，只修改時間戳；每行都需有時間戳（或全部無時間戳）。';
    return;
  }
  loadSong(originalRecord, { name, rate: r, duration: d, lrc, offset });
  saveProfile();
};
const lyricTexts = () => lines.filter((l) => l.text).map((l) => l.text);
const translationPrompt = () =>
  `請將以下我提供的日文原文依照完整上下文翻譯成自然的台灣繁體中文，保留情感，不要自行添加句子。輸出 JSON 字串陣列（不要 Markdown），每個原文對應一個字串，順序相同，保留重複句，總數必須為 ${lyricTexts().length}。\n原文 JSON：\n${JSON.stringify(lyricTexts())}`;
$('copy-prompt').onclick = async () => {
  if (!song) return;
  try {
    await navigator.clipboard.writeText(translationPrompt());
    $('translation-status').textContent = '已複製，可貼到 AI 對話；將回傳的 JSON 貼回文字框再按匯入。';
  } catch {
    $('translation-status').textContent = '剪貼簿無法使用，請手動複製下方指令。';
    $('translation-text').value = translationPrompt();
  }
};
function applyAI(values) {
  if (
    !Array.isArray(values) ||
    values.length !== lyricTexts().length ||
    values.some((x) => typeof x !== 'string' || /[\r\n]/.test(x))
  )
    throw new Error('翻譯行數或格式不符，未覆蓋原本翻譯');
  ui['translation-text'].value = values.join('\n');
  ui['save-translation'].click();
}
$('import-json').onclick = () => {
  if (!song) return;
  try {
    applyAI(JSON.parse(ui['translation-text'].value.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')));
  } catch (e) {
    $('translation-status').textContent = e.message;
  }
};
