'use strict';
// Original-song hints contain metadata only, never lyric text.
const originalHints = {
  '絶対称賛！': 'HoneyWorks feat.ハコニワリリィ',
  魔法少女とチョコレゐト: 'ピノキオピー',
  威風堂々: '梅とら',
  'そこに命はありますか。': 'DIVELA',
  'DAYBREAK FRONTLINE': 'Orangestar',
  カタオモイ: 'Aimer',
  'Say!ファンファーレ!': '白上フブキ',
  SUPERNOVA: '白上フブキ',
  '好きだから。': 'ユイカ',
  KING: 'Kanaria',
  フォニイ: 'ツミキ',
  Henceforth: 'Orangestar',
  '#あくあ色ぱれっと': '湊あくあ',
  おにけもだんす: 'いろはにほへっと あやふぶみ',
  'Cotton Days': 'Sizuk',
  チューリングラブ: 'ナナヲアカリ',
  ラビットホール: 'DECO*27',
  'ねぇねぇねぇ。': 'ピノキオピー',
  教室に青: '星街すいせい',
  'W/X/Y': 'Tani Yuuki',
  初めての恋が終わる時: 'supercell',
  初めての恋が終わるとき: 'supercell',
};
const knownPages = {
  '絶対称賛！': [['歌ネット', 'https://www.uta-net.com/song/381021/']],
  '好きだから。': [['UtaTen（含假名）', 'https://utaten.com/lyric/ma21063004/']],
  おにけもだんす: [
    ['UtaTen（含假名）', 'https://utaten.com/lyric/mi22092863/'],
    ['官方 MV', 'https://www.youtube.com/watch?v=4Hg0Nchl3HU'],
  ],
  教室に青: [
    ['歌ネット', 'https://www.uta-net.com/song/350749/'],
    ['UtaTen（含假名）', 'https://utaten.com/lyric/hw24022875/'],
  ],
};
// Links and single-word pronunciation hints only, never source lyrics.
function songReadingPage(title) {
  const path = new Map([
    ['きみも悪い人でよかった', 'yb16112320'],
    ['花に雨を、君に歌を', 'nm21022501'],
    ['教室に青', 'hw24022875'],
    ['おにけもだんす', 'mi22092863'],
    ['星座になれたら', 'ym23010406'],
    ['泥中に咲く', 'iz19041132'],
    ['残酷な天使のテーゼ', 'ja00003143'],
    ['桜ノ雨', 'jb51202069'],
    ['キョリ感', 'hw22040524'],
    ['君の隣は空気が美味しい', 'mi25122322'],
    ['晴る', 'mi24010501'],
    ['コガネゾラ', 'mi21081646'],
    ['ビビデバ', 'hw24032609'],
    ['可愛くてごめん', 'mi22092649'],
    ['誇り高きアイドル', 'tt21033007'],
  ]).get(title);
  return path ? 'https://utaten.com/lyric/' + path + '/' : '';
}
function originalHint(title) {
  const n = titleKey(title);
  return Object.entries(originalHints).find(([t]) => titleKey(t) === n)?.[1] || '';
}
function sourceName(r) {
  return r.source || (r.id != null ? 'LRCLIB' : '自行匯入');
}
function sourceLinks(title, artist) {
  const el = $('source-links');
  el.replaceChildren();
  if (!title) return;
  const hint = originalHint(title);
  const psycho =
    normalized(title) === 'psycho' && /hakos\s*baelz|ハコス[・･ ]?ベールズ/iu.test(artist || '');
  const known = psycho
    ? [
        ['UtaTen（含假名）', 'https://utaten.com/lyric/hw23050921/'],
        ['歌ネット', 'https://www.uta-net.com/song/336850/'],
      ]
    : Object.entries(knownPages).find(([t]) => normalized(t) === normalized(title))?.[1] || [];
  const links = [
    ...known,
    [
      '搜尋日文歌詞',
      'https://www.google.com/search?' +
        new URLSearchParams({ q: [title, hint || artist, '歌詞'].filter(Boolean).join(' ') }),
    ],
  ];
  for (const [name, url] of links) {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = name;
    el.append(a, document.createTextNode('　'));
  }
}
// Titles offered after an uncertain search become explicit manual searches.
// No candidate is saved as a playback mapping without confirmation.
function offerAlternateTitles(queries, artist = '') {
  const el = $('search-alternatives');
  el.replaceChildren();
  const choices = queries
    .filter((v, i) => i !== 0 || artist)
    .filter((v) => v.length <= 100 && !/[【】]|covered?\s+by|歌ってみた|official|字幕|歌詞付/iu.test(v))
    .slice(0, 3);
  if (!choices.length) return;
  el.append('試試只用歌名搜尋');
  for (const v of choices) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ghost';
    b.textContent = v;
    b.onclick = () => {
      ui.query.value = v;
      ui.artist.value = '';
      ui.search.requestSubmit();
    };
    el.append(b);
  }
}
function liriqoRecords(data, queries) {
  if (!data || data.error) return [];
  const meta = data.metadata || {},
    title = String(meta.title || '');
  if (!title || !queries.some((q) => searchTitleKey(q) === searchTitleKey(title))) return [];
  const d =
    typeof meta.duration === 'string' && /^\d+:\d+$/.test(meta.duration)
      ? meta.duration.split(':').reduce((a, b) => a * 60 + Number(b), 0)
      : Number(meta.duration) || 0;
  const tracks = Array.isArray(data.tracks) && data.tracks.length ? data.tracks : [data.primary];
  return tracks.filter(Boolean).flatMap((t) => {
    const rows = Array.isArray(t.timed) ? t.timed : [];
    const ownTitle = typeof t.title === 'string' && t.title.trim() ? t.title.trim() : title;
    const usable = rows.filter(
      (l) =>
        typeof l?.text === 'string' &&
        l.text.trim() &&
        Number.isFinite(l.start) &&
        l.start >= 0 &&
        !l.isCue &&
        !l.isInstrumental
    );
    const plain =
      typeof t.plain === 'string'
        ? t.plain.trim()
        : rows
            .map((l) => l?.text || '')
            .filter(Boolean)
            .join('\n');
    let lrc = usable
      .map((l) => {
        const ms = Math.round(l.start);
        return `[${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}] ${l.text.replace(/\r?\n/g, ' ')}`;
      })
      .join('\n');
    if (!validTimeline(parseLyrics(lrc), d)) {
      const alt = typeof t.lrc === 'string' ? t.lrc : '';
      lrc = validTimeline(parseLyrics(alt), d) ? alt : '';
    }
    if (!plain && !lrc) return [];
    return [
      {
        trackName: ownTitle,
        artistName: String(t.artist || meta.artist || ''),
        albumName: String(meta.album || ''),
        duration: d,
        source: 'LiriQo / ' + String(t.upstreamProvider || t.lyricsSource || t.provider || '未知來源'),
        plainLyrics: plain,
        syncedLyrics: lrc || null,
      },
    ];
  });
}
// Shared rate-limit cooldown and a small result cache for background reading lookup.
let lrCooldown = 0,
  lqCooldown = 0;
const searchedRecords = new Map();
const lyricResponses = new Map();
function rememberSearchRecords(queries, records, lookedUp = new Set()) {
  for (const k of new Set(queries.map(searchTitleKey))) {
    searchedRecords.set(k, {
      lookedUp,
      at: Date.now(),
      records: records.filter((r) => searchTitleKey(r.trackName) === k),
    });
  }
  while (searchedRecords.size > 40) searchedRecords.delete(searchedRecords.keys().next().value);
}
async function lyricFetch(url, signal, ms, { reuse = false } = {}) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const saved = lyricResponses.get(url);
  if (reuse && saved && Date.now() - saved.at < 120000) return saved.data;
  const lr = new URL(url).hostname === 'lrclib.net';
  const lq = new URL(url).hostname === 'api.liriqo-alfarrizi.my.id';
  if (lq && Date.now() < lqCooldown) throw Error('LiriQo 暫時限流，稍後重試');
  if (lr && Date.now() < lrCooldown) throw Error('LRCLIB 暫時限流，稍後重試');
  const ctrl = new AbortController(),
    abort = () => ctrl.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal, ...(reuse ? {} : { cache: 'no-store' }) });
    if ((lr || lq) && res.status === 429) {
      const h = res.headers.get('Retry-After'),
        n = h && /^\d+$/.test(h) ? Number(h) * 1000 : Date.parse(h) - Date.now();
      const until = Date.now() + Math.max(30000, Number.isFinite(n) ? n : 60000);
      if (lr) lrCooldown = until;
      else lqCooldown = until;
    }
    if (res.status === 404) return null;
    if (!res.ok) throw Error('HTTP ' + res.status);
    const data = await res.json();
    if (data && (!Array.isArray(data) || data.length) && !data.error)
      lyricResponses.set(url, { at: Date.now(), data });
    while (lyricResponses.size > 60) lyricResponses.delete(lyricResponses.keys().next().value);
    return data;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
// Some Music sessions expose a URL. Only extract exact YouTube IDs for lookup.
// The original media ID remains untouched for manual mappings and playback.
function lookupVideoId(s) {
  const raw = s.videoId || '';
  if (/^[\w-]{11}$/.test(raw)) return raw;
  if (s.source !== 'android' || !raw.startsWith('https://')) return '';
  try {
    const u = new URL(raw);
    if (u.username || u.password || u.port) return '';
    const id =
      u.hostname === 'youtu.be'
        ? u.pathname.slice(1)
        : ['youtube.com', 'www.youtube.com', 'music.youtube.com'].includes(u.hostname) &&
            u.pathname === '/watch'
          ? u.searchParams.get('v')
          : '';
    return /^[\w-]{11}$/.test(id || '') ? id : '';
  } catch {
    return '';
  }
}
async function searchSources(s, queries, signal, onStatus = () => {}, { allowSaved = true } = {}) {
  const lookedUp = new Set();
  const records = new Map(),
    errors = [];
  const add = (r) => {
    if (
      !r ||
      typeof r.trackName !== 'string' ||
      (r.syncedLyrics != null && typeof r.syncedLyrics !== 'string') ||
      (r.plainLyrics != null && typeof r.plainLyrics !== 'string')
    )
      return;
    if (r?.syncedLyrics && !hasTimedLyrics(r)) {
      r = {
        ...r,
        plainLyrics:
          r.plainLyrics ||
          parseLyrics(r.syncedLyrics)
            .map((x) => x.text)
            .join('\n'),
        syncedLyrics: null,
      };
    }
    if (
      r &&
      (r.syncedLyrics?.trim() || r.plainLyrics?.trim()) &&
      parseLyrics(r.syncedLyrics || r.plainLyrics).some((l) => l.text)
    ) {
      const key = JSON.stringify([
        sourceName(r),
        r.id ?? null,
        r.trackName,
        r.artistName,
        r.duration,
        r.syncedLyrics || '',
        r.plainLyrics || '',
      ]);
      records.set(key, r);
    }
  };
  const alive = () => {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  };
  const title = queries[0];
  if (!title) return { records: [], errors: [] };
  const primary = preferredArtist(s, queries),
    all = () => [...records.values()];
  const rank = prepareRanking(s, queries);
  const best = () => chooseAutoRecord(all(), s, queries, { rank }),
    strict = () => chooseAutoRecord(all(), s, queries, { strict: true, rank });
  const finish = () => {
    alive();
    rememberSearchRecords(queries, all(), lookedUp);
    const ordered = all().sort((a, b) => candidateOrder(rank(a), rank(b)));
    const preferred = best() || preferSynced(ordered.map((r) => ({ r, ...rank(r) })))?.r;
    const at = ordered.indexOf(preferred);
    if (at > 0) ordered.unshift(...ordered.splice(at, 1));
    return { records: ordered, errors: [...new Set(errors)] };
  };
  const lr = (params) => ({
    name: 'LRCLIB',
    url: 'https://lrclib.net/api/search?' + new URLSearchParams(params),
    ms: 4500,
    convert: (data) =>
      (Array.isArray(data) ? data : data ? [data] : []).map((r) => ({ ...r, source: 'LRCLIB' })),
  });
  const lq = (params) => ({
    name: 'LiriQo',
    url: 'https://api.liriqo-alfarrizi.my.id/v1/lyrics?' + new URLSearchParams(params),
    ms: 8000,
    convert: (data) => liriqoRecords(data, queries),
  });
  const durationParam = Number(s.duration) > 0 ? { duration: Math.round(s.duration) } : {};
  const titleOnly = lq({ Q: title, fast: '1', ...durationParam });
  let startedSecond = false;
  async function phase(tasks, overlap = false) {
    alive();
    const c = new AbortController();
    const abort = () => c.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    let timer,
      slowTimer,
      closed = false;
    try {
      await new Promise((resolve) => {
        let left = tasks.length;
        const done = () => {
          if (closed) return;
          closed = true;
          clearTimeout(timer);
          c.abort();
          resolve();
        };
        c.signal.addEventListener('abort', done, { once: true });
        if (!left || c.signal.aborted) {
          done();
          return;
        }
        const launch = async (t) => {
          try {
            const data = await (t.run
              ? t.run(c.signal)
              : lyricFetch(t.url, c.signal, t.ms, { reuse: allowSaved }));
            if (!closed) {
              t.convert(data).forEach(add);
              if (t.url && !data?.error) lookedUp.add(t.url);
            }
          } catch (e) {
            if (!closed) errors.push(t.name + ': ' + e.message);
          } finally {
            if (closed) return;
            if (--left === 0) done();
            else if (strict() && !timer)
              timer = setTimeout(() => {
                if (strict()) done();
                else timer = null;
              }, 180);
          }
        };
        // Overlap a slow primary lookup without doubling normal requests.
        if (overlap)
          slowTimer = setTimeout(() => {
            if (closed || c.signal.aborted || strict()) return;
            left++;
            startedSecond = true;
            launch(titleOnly);
          }, 800);
        for (const t of tasks) launch(t);
      });
    } finally {
      clearTimeout(slowTimer);
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      c.abort();
    }
    alive();
  }
  onStatus('先依歌名找同步歌詞…');
  const first = [lr({ track_name: title })];

  if (allowSaved && typeof localSongCandidates === 'function') {
    const local = localSongCandidates(s, queries);
    local.forEach(add);
    if (strict()) return finish();
  }
  if (allowSaved && typeof sharedSongTask === 'function') {
    const shared = sharedSongTask(s, queries);
    if (shared) first.push(shared);
  }
  await phase(first, true);
  if (strict() || (best() && hasTimedLyrics(best())) || uniqueTimedTitle(all(), queries, rank))
    return finish();
  onStatus('比對其他歌名及備用曲庫…');
  const hintList = Array.isArray(s.titleHints)
    ? s.titleHints
        .filter((t) => typeof t === 'string' && t.length <= 500)
        .slice(0, 4)
        .flatMap((t) => titleQueries(t, s.artist))
    : [];
  const alt =
    hintList.find(
      (q) =>
        normalized(q) !== normalized(title) &&
        /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(q) &&
        queries.includes(q)
    ) ||
    queries.find(
      (q) => normalized(q) !== normalized(title) && searchTitleKey(q) === searchTitleKey(title)
    );
  // Providers can index punctuation differently. Use one spelling retry
  // in the existing second round rather than issuing every permutation.
  const spelling =
    aliasesFor(title).find((v) => v !== title && normalized(v) === normalized(title)) ||
    (/[、。・!?！？]/u.test(title) && normalized(title).length >= 4
      ? title.replace(/[、。・!?！？]/gu, '').trim()
      : '');

  // The second provider gets a title-only lookup even if the player
  // supplied an artist. A partial / ambiguous first result merits a tie-break.
  const second = startedSecond ? [] : [titleOnly];
  const ambiguous = records.size > 0;
  const byArtist = primary && lq({ title, artist: primary, fast: '1', ...durationParam });
  if (ambiguous && primary) second.push(byArtist);
  if (alt) second.push(lr({ track_name: alt }));
  else {
    const candidate = queries.find(
      (q) => titleKey(q) !== titleKey(title) && !artistMatches(q, s.artist)
    );
    if (spelling) second.push(lr({ track_name: spelling }));
    else if (candidate) second.push(lr({ track_name: candidate }));
    else if (primary && ambiguous) second.push(lr({ track_name: title, artist_name: primary }));
  }
  await phase(second);
  // A plain-text match does not exhaust the title-only or video lookups.
  if ((best() && hasTimedLyrics(best())) || uniqueTimedTitle(all(), queries, rank)) return finish();
  // A bounded final round: no sequential 8 + 8 + 3.5 second waterfall.
  const fallback = [];
  const lookupId = lookupVideoId(s);
  if (lookupId) fallback.push(lq({ v: lookupId, fast: '1', ...durationParam }));
  if (primary && !ambiguous) fallback.push(byArtist);
  if (alt && hintList.includes(alt)) fallback.push(lq({ Q: alt, fast: '1', ...durationParam }));
  const lrArtist = primary && lr({ track_name: title, artist_name: primary });
  if (
    lrArtist &&
    !second.some((t) => t.url === lrArtist.url) &&
    1 + Number(startedSecond) + second.length + fallback.length < 6
  )
    fallback.push(lrArtist);
  if (primary && !all().some((r) => titleKey(r.trackName) === titleKey(title))) {
    fallback.push({
      name: 'lyrics.ovh',
      url: 'https://api.lyrics.ovh/v1/' + encodeURIComponent(primary) + '/' + encodeURIComponent(title),
      ms: 3500,
      convert: (d) =>
        typeof d?.lyrics === 'string' && d.lyrics.trim()
          ? [
              {
                trackName: title,
                artistName: primary,
                source: 'lyrics.ovh',
                plainLyrics: d.lyrics.trim(),
              },
            ]
          : [],
    });
  }
  if (fallback.length) await phase(fallback);
  return finish();
}
