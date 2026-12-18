'use strict';
let durationRetryKey = '',
  remoteSearchPending = false,
  pendingMetadata = false,
  manualLookup = false;
function metadataCanHelp() {
  return !loadedKey || song?._provisional;
}
function retryMetadata() {
  if (
    !pendingMetadata ||
    !syncLocked() ||
    remote.ad ||
    manualLookup ||
    !metadataCanHelp() ||
    remoteSearchPending
  )
    return;
  pendingMetadata = false;
  findRemote(remote);
}
let remote = null,
  remoteKey = '',
  loadedKey = '',
  remoteSeen = 0,
  syncRequest = 0,
  requestController = null,
  syncNote = '',
  selectedRecord = null;
const syncCache = new Map();
const syncStatus = $('connection-status'),
  syncInfo = $('playing-info'),
  auto = $('auto-sync'),
  retry = $('retry-sync');
try {
  auto.checked = localStorage.getItem('kotonoha.v3.auto') !== 'off';
} catch {}
function syncLocked() {
  return auto.checked && !!remote && Date.now() - remoteSeen < 15000;
}
function songIdentity(s) {
  return JSON.stringify([s.videoId || '', s.title, s.artist]);
}
function mappingKey(k) {
  return 'kotonoha.v3.map.' + k;
}
function getMapping(k) {
  try {
    return JSON.parse(localStorage.getItem(mappingKey(k)) || 'null');
  } catch {
    return null;
  }
}
function putMapping(k, m) {
  try {
    localStorage.setItem(mappingKey(k), JSON.stringify(m));
    return true;
  } catch {
    readerNote('本機空間不足，目前配對未能儲存。');
    return false;
  }
}
const autoCacheKey = 'kotonoha.v109.autoCache';
function readAutoCache(k) {
  try {
    const e = JSON.parse(localStorage.getItem(autoCacheKey) || '{}')[k];
    if (e && Date.now() - e.at < 30 * 86400000) return e.record;
  } catch {}
}
function writeAutoCache(k, record, s, queries) {
  if (!chooseAutoRecord([record], s, queries, { strict: true })) return;
  try {
    const data = JSON.parse(localStorage.getItem(autoCacheKey) || '{}');
    data[k] = { record, at: Date.now() };
    const keys = Object.keys(data).sort((a, b) => data[b].at - data[a].at);
    for (const x of keys.slice(40)) delete data[x];
    localStorage.setItem(autoCacheKey, JSON.stringify(data));
  } catch {}
}
function disableAutoSync() {
  auto.checked = false;
  changeAuto();
}
function changeAuto() {
  manualLookup = false;
  pendingMetadata = false;
  remoteSearchPending = false;
  try {
    localStorage.setItem('kotonoha.v3.auto', auto.checked ? 'on' : 'off');
  } catch {}
  syncRequest++;
  requestController?.abort();
  manualSearchController?.abort();
  searchGeneration++;
  cancelLyricSearch();
  loadedKey = '';
  remoteKey = '';
  selectedRecord = null;
  setPlaying(false);
  updateControls();
  retry.disabled = !syncLocked();
  if (!auto.checked) {
    syncStatus.textContent = '手動模式';
    ui['track-status'].textContent = '手動模式：音樂開始時啟動歌詞計時器。';
  } else if (syncLocked()) receive(remote);
  else syncStatus.textContent = '等待擴充功能連線…';
}
auto.addEventListener('change', changeAuto);
function normalized(t) {
  return String(t || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '');
}
// Song aliases are metadata only. Keep original spellings for provider queries.
const titleAliases = [
  ['チューリングラブ', 'Turing Love', '圖靈之戀', '图灵之恋'],
  ['ラビットホール', 'Rabbit Hole'],
  ['ねぇねぇねぇ。', 'Nee Nee Nee.', 'ねえねえねえ。'],
  ['初めての恋が終わる時', '初めての恋が終わるとき'],
  ['好きだから。', 'Sukidakara', 'すきだから'],
  ['フォニイ', 'Phony'],
  ['カタオモイ', 'Kataomoi'],
  ['Say!ファンファーレ!', 'Say! Fanfare!'],
  ['花に雨を、君に歌を', '花に雨を君に歌を'],
  ['#あくあ色ぱれっと', 'あくあ色ぱれっと', 'Aqua Iro Palette'],
  ['そこに命はありますか。', '那裏存在著生命嗎。', '那裡存在著生命嗎。'],
  ['威風堂々', 'Ifuudoudou'],
];
function trimFeature(t) {
  return String(t || '')
    .normalize('NFKC')
    .replace(/\s*[（(\[【]\s*(?:feat(?:uring)?\.?|ft\.?)\s+[^)）\]】]+[)）\]】]/giu, ' ')
    .replace(/\s+(?:feat(?:uring)?\.?|ft\.?)\s*[^/|｜]+$/iu, '')
    .replace(/^[《〈「『【\[]+|[》〉」』】\]]+$/gu, '')
    .trim();
}
const indexedTitles = new Map();
for (const group of titleAliases)
  for (const spelling of group) indexedTitles.set(normalized(spelling), group);
function titleKey(t) {
  const n = normalized(trimFeature(t));
  const group = indexedTitles.get(n);
  return group ? normalized(group[0]) : n;
}
function aliasesFor(t) {
  return indexedTitles.get(normalized(trimFeature(t))) || [];
}
function queriesFor(s) {
  const base = titleQueries(String(s.title || '').replace(/[\u200b\u2060\ufeff]/gu, ''), s.artist);
  if (!base.length && s.title) base.push(trimFeature(s.title) || s.title);
  const extra = Array.isArray(s.titleHints)
    ? s.titleHints
        .filter((x) => typeof x === 'string' && x.length <= 500)
        .slice(0, 4)
        .flatMap((t) => titleQueries(t, s.artist))
    : [];
  const seen = new Set();
  return [...base, ...extra]
    .filter((x) => {
      const n = normalized(x);
      if (!n || seen.has(n)) return false;
      seen.add(n);
      return true;
    })
    .slice(0, 10);
}
// Candidate order expresses confidence, not just the number of bracketed strings.
function legacyTitleQueries(t, artist = '') {
  const raw = String(t || '')
    .normalize('NFKC')
    .trim();
  const promo =
    /^(?:original(?:\s*(?:mv|pv|music\s*video|song))?|official(?:\s*(?:mv|pv|music\s*video|video|audio))?|(?:lyric|lyrics|music)\s*video|mv|pv|cover(?:ed)?|歌ってみた|翻唱|live|hd|full\s*ver\.?|shorts?)$/iu;
  const junk =
    /(?:主題歌|オープニング|エンディング|楽曲(?:好評)?配信|配信中|字幕|切り抜き|歌枠|耐久|公開中|ホロライブ\/|hololive\/)/iu;
  const clean = raw
    .split(/\s*[／/|｜-]?\s*(?=(?:TV\s*アニメ|テレビアニメ|TV\s*anime|アニメ[「『]))/iu)[0]
    .replace(/[【\[（(]([^】\]）)]+)[】\]）)]/gu, (m, v) =>
      promo.test(v.trim()) || junk.test(v) || /^(?:cover(?:ed)?\s+by|feat\.?)/iu.test(v) ? ' ' : m
    )
    .replace(/\s*(?:covered\s+by|cover\s+by).*$/iu, '')
    .trim();
  const pieces = clean
    .split(/\s*[｜|–—]+\s*|\s+[/-]\s+/u)
    .map((v) => v.trim())
    .filter(Boolean);
  const unwrap = (v) => v.replace(/^[《〈「『【\[]+|[》〉」』】\]]+$/gu, '').trim();
  const artistLike = (v) => artistMatches(v, artist);
  const strong = [],
    weak = [];
  for (const piece of pieces) {
    const stripped = trimFeature(
      unwrap(
        piece
          .replace(/\s+(?:cover|official)\s*$/iu, '')
          .replace(/[【\[]([^】\]]+)[】\]]/gu, (m, v) => (promo.test(v) || junk.test(v) ? ' ' : m))
          .trim()
      )
    );
    if (
      !stripped ||
      promo.test(stripped) ||
      junk.test(stripped) ||
      (pieces.length > 1 && artistLike(stripped))
    )
      continue;
    const quoted = [...stripped.matchAll(/[「『《〈]([^」』》〉]+)[」』》〉]/gu)].filter(
      (m) => !promo.test(m[1]) && !junk.test(m[1])
    );
    if (quoted.length && artistLike(stripped.slice(0, quoted[0].index))) strong.push(quoted[0][1]);
    strong.push(stripped);
    for (const m of quoted) weak.push(m[1]);
  }
  // The first side of an artist - title video is often the uploader, even if the channel spelling differs.
  if (pieces.length >= 2 && /\s[-–—]\s/u.test(clean) && strong.length >= 2 && artistLike(pieces[0]))
    strong.shift();
  const seen = new Set();
  const out = [];
  for (const v of [...strong, ...weak])
    for (const x of [...aliasesFor(v), v]) {
      const n = normalized(x);
      if (!n || seen.has(n) || promo.test(x) || junk.test(x) || artistLike(x)) continue;
      seen.add(n);
      out.push(x);
    }
  return out.slice(0, 6);
}
// Remove explicit tie-in advertising, not a quoted song after a show title.
function stripTieIn(t) {
  const promoTail =
    /(?:OP|ED)\s*(?:テーマ|主題歌|曲)|(?:^|[^a-z])(?:OP|ED)(?=$|[^a-z])|オープニング|エンディング|主題歌|挿入歌|theme\s*song/iu;
  const showStart = /(?:TV\s*アニメ|テレビアニメ|TV\s*anime|アニメ|映画|ドラマ)/iu;
  let v = t.replace(/\s*\(([^()]*)\)\s*/gu, (m, inner) =>
    showStart.test(inner) && promoTail.test(inner) ? ' ' : m
  );
  v = v.replace(/\s*[【\[]([^】\]]*)[】\]]\s*/gu, (m, inner) =>
    showStart.test(inner) && promoTail.test(inner) ? ' ' : m
  );
  // For a trailing explicit tie-in, keep the preceding song and performer text.
  const tail = v.match(
    /(?:\s+|\s*[/|]\s*)(?=(?:TV\s*アニメ|テレビアニメ|TV\s*anime|アニメ|映画|ドラマ)\s*[「『])/iu
  );
  if (
    tail &&
    tail.index > 0 &&
    promoTail.test(v.slice(tail.index)) &&
    !/^[\s【\[】\]MVpv]*$/iu.test(v.slice(0, tail.index))
  )
    v = v.slice(0, tail.index);
  // An explicit anime-first title may still contain the real quoted song after OP/ED.
  v = v.replace(
    /^(?:TV\s*アニメ|テレビアニメ|TV\s*anime|アニメ|映画|ドラマ)\s*[「『][^」』]+[」』]\s*(?:の)?\s*(?:(?:OP|ED)\s*(?:テーマ|主題歌|曲)?|オープニング(?:テーマ|主題歌)?|エンディング(?:テーマ|主題歌)?|主題歌)\s*[:：]?\s*(?=[「『])/iu,
    ''
  );
  return v.trim();
}
// Structural candidates: preserve slashes in actual names and keep the original as fallback.
// Preserve historical titleKey() for shared cache keys. Only the search path
// interprets compact feat. credits, which are common on Music and studio releases.
function withoutCredits(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/\s*[(【\[]\s*(?:feat(?:uring)?|ft)(?:\.\s*|\s+)[^)】\]]+[)】\]]/giu, ' ')
    .replace(/(?<![a-z0-9])(?:feat(?:uring)?|ft)(?:\.\s*|\s+).+$/iu, '')
    .trim();
}
function searchTitleKey(value) {
  return titleKey(withoutCredits(value) || value);
}
function differentEdition(a, b) {
  const edition = (v) =>
    String(v || '')
      .normalize('NFKC')
      .toLowerCase()
      .match(
        /(?:^|[\s(\[【\-/])(?:instrumental|off\s*vocal|karaoke|カラオケ|弾き語り|アコースティック|acoustic|live|ライブ|remix|リミックス|shorts?|sped[ -]?up|slowed|tv\s*(?:size|ver\.?))(?=$|[\s)\]】.\-/])/iu
      )?.[0]
      .replace(/[\s(\[【\-/]/gu, '') || '';
  const left = edition(a),
    right = edition(b);
  return left !== right && !!(left || right);
}
function featuredArtist(value, name) {
  const key = artistKey(name);
  if (!key || key.length < 3) return false;
  const credit = String(value || '')
    .normalize('NFKC')
    .match(/(?<![a-z0-9])(?:feat(?:uring)?|ft)(?:\.\s*|\s+)([^)】\]|/]+)/iu);
  return !!credit && credit[1].split(/\s*(?:[,&、×]|\band\b)\s*/iu).some((a) => artistKey(a) === key);
}
function cleanupVideoTitle(raw) {
  // Keep unknown brackets: 【推しの子】 and hashtags can be part of the song.
  const promo =
    /^(?:(?:(?:official|original|公式|オリジナル)\s*)?(?:mv|pv|audio|music\s*video|lyrics?(?:\s*video)?|video|song|楽曲|曲)|歌ってみた|cover(?:ed)?(?:\s+by\s*.+)?|中(?:日|英|日英)?(?:文|雙語)?(?:字幕|歌詞)|(?:繁中|繁體中文|日文|日中|中文)(?:歌詞|字幕)|歌詞付[き]?|cc字幕|期間限定(?:公開)?|[48]k|フル(?:ver\.?)?|#\S+\s+(?:original|cover|mv))$/iu;
  let t = stripTieIn(raw.normalize('NFKC'))
    .replace(/[【\[(]([^】\]()]+)[】\])]/gu, (tag, label) => (promo.test(label.trim()) ? ' ' : tag))
    .replace(
      /(?:\s*[|/–—-]\s*|\s+|(?<=[」』》〉]))(?:cover(?:ed)?\s+by|歌ってみた(?:よ)?(?:\s*by)?)\s*.*$/iu,
      ''
    )
    .replace(
      /(?:\s+[|/–—-]?\s*|[|/])(?:official\s+)?(?:music\s*video|lyrics?\s*video|official\s*audio|歌詞付き|mv|pv)\s*$/iu,
      ''
    )
    .trim();
  // A bracketed production credit preceding a song is metadata only when
  // other credit markers are present, or the label is an explicit channel tag.
  const credit = /(?:\bfeat\.|\bft\.|\bMV\b|歌ってみた|cover|字幕)/iu.test(raw);
  if (credit)
    t = t.replace(/^【(?:HoneyWorks|ホロライブ|hololive|[^】]+(?:公式|チャンネル))】\s*(?=\S)/iu, '');
  t = withoutCredits(t)
    .replace(/\s*[(][^()]*\s[×&]\s[^()]*[)]\s*$/u, (m) => (t.includes('/') ? '' : m))
    .trim();
  return t;
}
function titleQueries(t, artist = '') {
  const raw = String(t || '').trim();
  const cleaned = cleanupVideoTitle(raw);
  if (!cleaned) return structuralTitles(raw, artist);
  const out = [];
  const add = (v) => {
    const key = normalized(v);
    if (key && !out.some((q) => normalized(q) === key)) out.push(v);
  };
  // A fullwidth slash with credits is much stronger evidence than an ASCII slash.
  // An explicit artist on the left reverses the order.
  const parts = cleaned.match(/^([^/]+?)\s*\/\s*([^/]+)$/u);
  const marked = raw.includes('／') && /【|字幕|cover|歌ってみた|\s[×&]\s/iu.test(raw);
  if (parts && !/^[a-z0-9]$/iu.test(parts[1])) {
    const right = parts[2].replace(/\s*【[^】]+】\s*$/u, '').trim();
    const left = parts[1].trim();
    const isCredit = (x) => artistMatches(x, artist) || indexedArtists.has(normalized(cleanArtist(x)));
    const first =
      isCredit(left) && !isCredit(right)
        ? right
        : (marked || isCredit(right)) && !isCredit(left)
          ? left
          : '';
    if (first) structuralTitles(first, artist).forEach(add);
  }
  structuralTitles(cleaned, artist, raw).forEach(add);
  // The unmodified parser remains a fallback for ambiguous boundaries.
  if (cleaned !== raw.normalize('NFKC') && !out.length) structuralTitles(raw, artist).forEach(add);
  return out.slice(0, 8);
}
function structuralTitles(t, artist = '', original = t) {
  const raw = String(t || '')
    .normalize('NFKC')
    .trim();
  const promo =
    /^(?:original(?:\s*(?:mv|pv|song|music video))?|official(?:\s*(?:mv|pv|video))?|オリジナル(?:曲|MV)?|歌ってみた|cover|mv|pv|lyrics? video|music video|歌唱|original song)$/iu;
  const isPromo = (v) =>
    promo.test(v.trim()) ||
    v
      .trim()
      .split(/\s*[/|｜・]\s*/u)
      .every((x) => x && promo.test(x));
  const cleaned = stripTieIn(
    raw.replace(/[【\[（(]([^】\]）)]+)[】\]）)]/gu, (m, v) => (isPromo(v) ? ' ' : m)).trim()
  )
    .replace(/\s*(?:歌ってみた|covered by|cover by)\s*[:：]?\s*$/iu, '')
    .trim();
  const out = [],
    add = (x) => {
      x = trimFeature(String(x || '').trim())
        .replace(/\s+歌ってみた.*$/u, '')
        .trim();
      if (!x || promo.test(x) || artistMatches(x, artist)) return;
      for (const v of [...aliasesFor(x), x])
        if (!out.some((y) => normalized(y) === normalized(v))) out.push(v);
    };
  // Decorative cover separators are not part of the song when the other side identifies the channel.
  const coverCredit = /cover|歌ってみた|翻唱/iu.test(original);
  // Preserve spaced initialisms such as W / X / Y. A slash can also
  // delimit credits, but only split a tight slash with evidence of a cover.
  const initials = cleaned.match(/^([a-z0-9](?:\s*\/\s*[a-z0-9]){2,})(?=$|\s+\/\s+|\s+[-|])/iu);
  if (initials) {
    add(initials[1].replace(/\s/g, ''));
    if (initials[0] === cleaned) return out;
  }
  if (coverCredit) {
    const credit = cleaned.match(/^([^/]+?)\s*\/\s*([^/]+)$/u);
    if (
      credit &&
      !artistMatches(credit[1], artist) &&
      (/(?:×|＆|&|、|cover|歌ってみた)/iu.test(credit[2]) || artistMatches(credit[2], artist))
    )
      add(credit[1]);
  }
  const decorative = cleaned.split(coverCredit ? /\s*[♡♥❤✦✧]\s*|\s+×\s+/u : /\s+[♡♥❤✦✧×]\s+/u);
  if (decorative.length > 1) {
    const tail = decorative.slice(1).join(' ');
    const who = tail.split(/[&＆×、・/]/u)[0].trim();
    if (coverCredit || artistMatches(who, artist) || artistMatches(tail, artist)) add(decorative[0]);
  }
  // A quoted title followed by cover credits, even without whitespace.
  // A video title often has no spaces before the credit or its anime tie-in.
  const credited = cleaned.match(
    /^(.+?)\s*[/|]\s*[^/|]+?(?:\s+(?:feat(?:uring)?\.?|ft\.?)\s*|\s*\((?:TV\s*)?アニメ)/iu
  );
  if (credited && !artistMatches(credited[1], artist) && !/^(?:[a-z]\s*[/|])+[a-z]$/iu.test(cleaned))
    add(credited[1]);
  const leading = cleaned.match(/^[「『《〈]([^」』》〉]+)[」』》〉]/u);
  if (leading) add(leading[1]);

  // Prefer the explicit Japanese original inside parentheses when the outer title is localized.
  const localized = cleaned.match(/^([^()]+?)\s*\(([^()]+)\)(?=\s*(?:[/|]|$))/u);
  if (
    localized &&
    /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(localized[2]) &&
    !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(localized[1]) &&
    !artistMatches(localized[2], artist)
  )
    add(localized[2].trim());
  // A clean title between a promo prefix and a bracketed list of performers.
  const bracketed = cleaned.match(/^([^【\[]+?)\s*[【\[]([^】\]]+)[】\]]\s*$/u);
  if (bracketed && (/[/|]/u.test(bracketed[2]) || artistMatches(bracketed[2], artist)))
    add(bracketed[1]);
  const quotes = [...cleaned.matchAll(/[「『《〈]([^」』》〉]+)[」』》〉]/gu)];
  // A quoted title near the beginning or after an anime name is informative, not a trailing anime promotion.
  if (
    quotes.length &&
    !/(?:TV\s*アニメ|主題歌|オープニング|エンディング)/iu.test(cleaned.slice(0, quotes[0].index))
  )
    add(quotes[0][1]);
  // Only split tight slash when the trailing portion looks like the uploader or a cover credit.
  const slash = cleaned.match(/^(.+?)\s+\/\s+(.+)$/u) || cleaned.match(/^(.+)\/([^/]+)$/u);
  if (slash) {
    const tail = slash[2].replace(/\s*\(?cover\)?\s*$/iu, '').trim();
    const known = /^(?:白上フブキ|夏色まつり|星街すいせい|結城さくな|百鬼あやめ)$/u.test(tail);
    if (
      known ||
      artistMatches(tail, artist) ||
      artistMatches(tail.split(/\s*feat\.?\s*/iu)[0], artist) ||
      /cover|歌ってみた/iu.test(slash[2]) ||
      /\s\/\s/u.test(cleaned)
    ) {
      const left = slash[1].trim();
      const par = left.match(/^(.+?)\s*\(([^()]+)\)$/u);
      if (par && !promo.test(par[2])) add(par[1]);
      add(left);
    }
  }
  // A parenthetical original artist on a cover is a separate candidate.
  const parent = cleaned.match(/^([^()]+?)\s*\(([^()]+)\)(?:\s*\/|\s*$)/u);
  if (parent && !promo.test(parent[2])) add(parent[1]);
  for (const x of legacyTitleQueries(cleaned, artist)) add(x);
  if (!out.length && cleaned && !isPromo(cleaned)) out.push(trimFeature(cleaned) || cleaned);
  return out.slice(0, 8);
}
function hasTimedLyrics(r) {
  return validTimeline(parseLyrics(r.syncedLyrics || ''), Number(r.duration) || 0);
}
function sourceNoise(r) {
  const rows = parseLyrics(r.syncedLyrics || r.plainLyrics || '');
  return rows.filter((l) => isCredit(l.text)).length;
}
function cleanArtist(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/\s*\(?cover\)?\s*$/iu, '')
    .replace(
      /\s*(?:[-–—]\s*Topic|Ch\.?\s*(?:hololive.*)?|Official(?:\s+Channel)?|公式チャンネル|Channel)\s*$/iu,
      ''
    )
    .trim();
}
const artistAliases = [
  ['星街すいせい', 'Hoshimachi Suisei', 'Suisei', 'Suisei Channel'],
  ['博衣こより', 'Hakui Koyori', 'Koyori'],
  ['音乃瀬奏', 'Otonose Kanade', 'Kanade'],
  ['ハコス・ベールズ', 'Hakos Baelz', 'Baelz'],
  ['いろはにほへっと あやふぶみ', 'Irohanihohetto Ayafubumi', 'AyaFubuMi'],
  ['ナナヲアカリ', 'Nanao Akari', 'Nana Akari', 'NANAWOAKARI', 'Nanaoakari'],
  ['DECO*27', 'DECO27'],
  ['ウォルピスカーター', 'Wolpis Carter'],
  ['結束バンド', 'Kessoku Band'],
  ['高橋洋子', 'Yoko Takahashi'],
  ['紫咲シオン', 'Murasaki Shion', 'Shion Ch. 紫咲シオン'],
  ['ピノキオピー', 'PinocchioP', 'ピノキオピー PINOCCHIOP'],
  ['ユイカ', 'Yuika', '『ユイカ』'],
  ['湊あくあ', 'Minato Aqua', 'Aqua Ch. 湊あくあ'],
  ['百鬼あやめ', 'Nakiri Ayame', 'Nakiri Ayame Ch. 百鬼あやめ'],
  ['結城さくな', 'Yuki Sakuna', 'Sakuna Ch. 結城さくな'],
  ['ツミキ', 'Tsumiki'],
  ['Kanaria', 'カナリア'],
  ['白上フブキ', 'Shirakami Fubuki', 'フブキCh・白上フブキ', 'フブキCh. 白上フブキ'],
  ['Aimer', 'エメ'],
  ['7!!', 'Seven Oops', 'セブンウップス'],
];
const indexedArtists = new Map();
for (const group of artistAliases)
  for (const spelling of group) indexedArtists.set(normalized(cleanArtist(spelling)), group);
function artistKey(a) {
  const n = normalized(cleanArtist(a));
  const group = indexedArtists.get(n);
  return group ? normalized(group[0]) : n;
}
function artistMatches(a, b) {
  a = artistKey(a);
  b = artistKey(b);
  return (
    !!a && !!b && (a === b || (Math.min(a.length, b.length) >= 5 && (a.includes(b) || b.includes(a))))
  );
}
function trustedHint(s, queries) {
  const hint =
    originalHint(queries[0] || '') ||
    (titleKey(queries[0]) === titleKey('オレンジ') && /四月は君の嘘/iu.test(s.title) ? '7!!' : '');
  if (!hint) return '';
  if (titleKey(queries[0]) === 'supernova' && !/白上フブキ|fubuki/iu.test(s.title + ' ' + s.artist))
    return '';
  if (
    titleKey(queries[0]) === 'henceforth' &&
    !/cover|歌ってみた|orangestar|結城さくな|sakuna/iu.test(s.title + ' ' + s.artist)
  )
    return '';
  if (
    titleKey(queries[0]) === 'king' &&
    !/cover|歌ってみた|kanaria|カナリア|百鬼あやめ|nakiri ayame/iu.test(s.title + ' ' + s.artist)
  )
    return '';
  const group = aliasesFor(queries[0]);
  if (!group.length) return hint;
  const raw = [
    s.title,
    ...(Array.isArray(s.titleHints)
      ? s.titleHints.filter((x) => typeof x === 'string').slice(0, 4)
      : []),
  ].map(normalized);
  const canonical = normalized(group[0]);
  return artistMatches(s.artist, hint) ||
    raw.some(
      (t) =>
        t.includes(canonical) ||
        group.slice(1).some((a) => /[\p{Script=Han}]/u.test(a) && t.includes(normalized(a)))
    )
    ? hint
    : '';
}
function artistCandidates(s, queries) {
  const raw = stripTieIn(String(s.title || '').normalize('NFKC')).replace(
      /\s*\(\s*official\s*\)\s*$/iu,
      ''
    ),
    channel = cleanArtist(s.artist),
    out = [];
  const add = (x) => {
    x = cleanArtist(x);
    if (x && x.length <= 100 && !out.some((y) => normalized(y) === normalized(x))) out.push(x);
  };
  const parts = raw
    .replace(/[【\[][^】\]]*(?:MV|music video|official|cover|歌ってみた|配信中)[^】\]]*[】\]]/giu, ' ')
    .split(/\s*[|｜]+\s*|\s+[-–—/]\s+/u)
    .map((x) => x.trim())
    .filter(Boolean);
  const first = normalized(queries[0]);
  if (parts.length === 2) {
    const pos = parts.findIndex((x) => normalized(x) === first);
    if (pos >= 0) {
      const other = parts[1 - pos];
      if (
        !/主題歌|アニメ|covered|歌ってみた|music video|official|lyrics|配信/iu.test(other) &&
        (!channel || artistMatches(other, channel) || /\|\|/.test(raw))
      )
        add(other);
    }
  }
  if (first === 'psycho' && /hakos\s*baelz|ハコス[・･ ]?ベールズ/iu.test(raw + ' ' + channel)) {
    add('Hakos Baelz');
    add('ハコス・ベールズ');
  }
  add(parentArtist(s, queries));
  add(channel);
  add(trustedHint(s, queries));
  const group = out.map((v) => indexedArtists.get(normalized(cleanArtist(v)))).find(Boolean);
  if (group) for (const a of group) add(a);
  return out.slice(0, 4);
}
function parentArtist(s, queries) {
  const m = String(s.title || '')
    .normalize('NFKC')
    .match(/^(.+?)\s*\(([^()]+)\)\s*\//u);
  if (
    !m ||
    titleKey(m[1]) !== titleKey(queries[0]) ||
    !/cover|歌ってみた/iu.test(s.title) ||
    /^(?:original|official|mv|pv|cover|live|ver\.?|remix|lyrics? video|music video)$/iu.test(m[2].trim())
  )
    return '';
  return m[2].trim();
}
function preferredArtist(s, queries) {
  const hint = trustedHint(s, queries);
  return hint || parentArtist(s, queries) || artistCandidates(s, queries)[0] || '';
}
// Memoize expensive lyric parsing; the same result is ranked repeatedly during a search.
const recordQuality = new WeakMap();
function qualityOf(r) {
  let q = recordQuality.get(r);
  if (!q) {
    q = { timed: hasTimedLyrics(r), noise: sourceNoise(r) };
    recordQuality.set(r, q);
  }
  return q;
}
function prepareRanking(s, queries) {
  const names = queries.map(searchTitleKey),
    artists = artistCandidates(s, queries),
    original = trustedHint(s, queries);
  const cover = /cover|歌ってみた|翻唱/iu.test(s.title);
  const scores = new WeakMap();
  return (r) => {
    if (scores.has(r)) return scores.get(r);
    const title = searchTitleKey(r.trackName || r.name),
      titleRank = names.indexOf(title),
      exact = !!title && titleRank >= 0;
    const direct = artistMatches(s.artist, r.artistName);
    // A featured singer alone cannot establish a match. Require a close
    // runtime and primary title, and never elevate this to a strict cache hit.
    const feature =
      titleRank === 0 &&
      featuredArtist(r.trackName, s.artist) &&
      Number(s.duration) > 0 &&
      Number(r.duration) > 0 &&
      Math.abs(s.duration - r.duration) <= 5;
    const sameArtist = direct || artists.some((a) => artistMatches(a, r.artistName));
    const isOriginal = artistMatches(original, r.artistName);
    const knownDuration = Number(s.duration) > 0 && Number(r.duration) > 0;
    const delta = knownDuration ? Math.abs(s.duration - r.duration) : Infinity;
    const { timed, noise } = qualityOf(r);
    const conflict =
      (timed &&
        !knownDuration &&
        Number(s.duration) > 0 &&
        !validTimeline(parseLyrics(r.syncedLyrics), Number(s.duration))) ||
      (knownDuration && delta > Math.max(20, Number(s.duration) * 0.12)) ||
      differentEdition(s.title, r.trackName);
    const savedBonus =
      (r._sharedCache || r._localLibrary) &&
      exact &&
      (sameArtist || isOriginal || (knownDuration && delta <= 5))
        ? 22
        : 0;
    const score =
      (exact ? 200 : 0) +
      (titleRank === 0 ? 140 : titleRank < 0 ? 0 : Math.max(20, 115 - titleRank * 12)) +
      (isOriginal ? 35 : 0) +
      (sameArtist ? 35 : 0) +
      (direct ? 55 : feature ? 50 : 0) +
      (direct && normalized(s.artist) === normalized(r.artistName) ? 8 : 0) +
      (timed ? 65 : 0) +
      (knownDuration ? Math.max(-70, 100 - delta * 3) : 0) -
      Math.min(35, noise * 2) +
      savedBonus -
      (conflict ? 120 : 0);
    const result = {
      exact,
      titleRank,
      direct,
      feature,
      sameArtist,
      delta,
      knownDuration,
      isOriginal,
      noise,
      timed,
      score,
      conflict,
      cover,
    };
    scores.set(r, result);
    return result;
  };
}
function scoreRecord(r, s, queries) {
  return prepareRanking(s, queries)(r);
}
// Identical lyrics from different providers are not competing songs. Compare normalized
// lyric text, not punctuation or timestamps; do not collapse short/empty records.
const fingerprints = new WeakMap();
function lyricFingerprint(r) {
  if (fingerprints.has(r)) return fingerprints.get(r);
  const text = parseLyrics(r.syncedLyrics || r.plainLyrics || '')
    .filter((x) => !isCredit(x.text))
    .map((x) => normalized(displayLyric(x.text)))
    .join('');
  const fp = text.length >= 45 ? text : '';
  fingerprints.set(r, fp);
  return fp;
}
function equivalent(a, b) {
  if (titleKey(a.r.trackName || a.r.name) !== titleKey(b.r.trackName || b.r.name)) return false;
  const x = lyricFingerprint(a.r),
    y = lyricFingerprint(b.r);
  return artistMatches(a.r.artistName, b.r.artistName) || !!(x && x === y);
}
function uniqueGroup(rows) {
  return !!rows.length && rows.every((r) => equivalent(rows[0], r) || r === rows[0]);
}
// Prefer a usable timeline only within the same recording. A matching name
// alone must not let a cover, clip, or remix displace the correct lyrics.
function preferSynced(rows) {
  const top = rows[0];
  if (!top || top.timed || !top.exact || top.conflict) return top;
  const candidate = rows.find(
    (other) =>
      other.timed &&
      other.exact &&
      !other.conflict &&
      other.titleRank === top.titleRank &&
      artistKey(other.r.artistName) &&
      artistKey(other.r.artistName) === artistKey(top.r.artistName) &&
      (!other.knownDuration || other.delta <= Math.max(8, Number(other.r.duration) * 0.035)) &&
      (!(Number(top.r.duration) > 0 && Number(other.r.duration) > 0) ||
        Math.abs(other.r.duration - top.r.duration) <= Math.max(8, top.r.duration * 0.035))
  );
  return candidate || top;
}
function candidateOrder(a, b) {
  // An unrelated query variant cannot beat an exact main title merely
  // because it shares the uploader. Keep incompatible editions at the bottom.
  const tier = (m) => (m.conflict ? -1 : m.titleRank === 0 ? 2 : m.exact ? 1 : 0);
  return tier(b) - tier(a) || b.score - a.score;
}
function uniqueTimedTitle(records, queries, rank) {
  const key = searchTitleKey(queries[0]);
  if (/^[a-z0-9]{1,12}$/i.test(key) || Array.from(key).length < 4) return false;
  const rows = records.map((r) => ({ r, ...rank(r) })).filter((m) => m.titleRank === 0 && !m.conflict);
  return (
    uniqueGroup(rows) &&
    rows.some((m) => m.timed && m.knownDuration && m.delta <= 4 && m.r.source !== 'lyrics.ovh')
  );
}
function chooseAutoRecord(
  records,
  s,
  queries,
  { strict = false, rank = prepareRanking(s, queries) } = {}
) {
  if (!queries.length) return;
  const ranked = records
    .map((r) => ({ r, ...rank(r) }))
    .filter((m) => m.exact && !m.conflict)
    .sort(candidateOrder);
  if (!ranked.length) return;
  const primary = searchTitleKey(queries[0]),
    generic = /^[a-z0-9]{1,12}$/i.test(primary) || Array.from(primary).length <= 2;
  const close = (m) => m.knownDuration && m.delta <= Math.max(8, Number(s.duration) * 0.035);
  const acceptable = (m) => {
    if (m.titleRank !== 0 && (!m.direct || !close(m))) return false;
    if (m.r.source === 'lyrics.ovh') return false;
    if (m.direct) return true;
    if (m.feature && !strict && !generic && m.timed) return true;
    if (m.isOriginal) {
      const hint = trustedHint(s, queries);
      if (s.artist && !m.cover && !normalized(s.title).includes(normalized(hint))) return false;
      if (generic && s.artist && !m.cover && !artistMatches(s.artist, hint)) return false;
      return true;
    }
    if (m.sameArtist && !generic) return true;
    // A unique title never overrides a contradictory named artist.
    return (
      !strict &&
      !generic &&
      (!s.artist || m.cover) &&
      ((close(m) && m.timed) || (!m.knownDuration && !s.artist && primary.length >= 4))
    );
  };
  const candidates = ranked.filter(acceptable);
  if (candidates[0]?.titleRank > 0 && ranked.some((m) => m.titleRank === 0 && close(m) && m.timed))
    return;
  const best = preferSynced(candidates);
  if (!best) return;
  if (strict && (!best.timed || !close(best) || !best.sameArtist)) return;
  const competitors = ranked.filter(
    (m) =>
      m.score >= candidates[0].score - 25 && m.titleRank === best.titleRank && (m.direct || !best.direct)
  );
  if (!uniqueGroup(competitors)) return;
  return best.r;
}
function displayChoice(records, s, queries) {
  const rank = prepareRanking(s, queries);
  const best = chooseAutoRecord(records, s, queries, { rank });
  return best
    ? { record: best, provisional: false }
    : records.length
      ? {
          record: preferSynced(records.map((r) => ({ r, ...rank(r) })).sort(candidateOrder)).r,
          provisional: true,
        }
      : null;
}
function versionFor(s) {
  return `${s.source === 'youtube' ? 'YouTube' : 'YT Music'} · ${s.title} · ${s.artist}${s.videoId ? ' [' + s.videoId + ']' : ''}`;
}
function applyRemote() {
  if (!syncLocked() || loadedKey !== remoteKey || !song) return;
  const actual = remote.duration;
  if (actual > 0 && Math.abs(duration - actual) > 0.2) {
    duration = actual;
    updateControls();
  }
  const elapsed =
    remote.playing && !remote.ad
      ? Math.max(0, Math.min(3, (Date.now() - remote.observedAt) / 1000)) * (remote.speed || 1)
      : 0;
  const target = clamp(remote.position + elapsed, 0, duration);
  const shouldPlay = remote.playing && !remote.ad && timed && target < duration;
  position = target;
  anchor = performance.now();
  if (playing !== shouldPlay) setPlaying(shouldPlay);
  else update();
  updateControls();
  const message = remote.ad ? '廣告期間暫停同步' : remote.playing ? '播放中' : '暫停 / 等待播放';
  syncStatus.textContent = '已連線 · ' + message;
  ui['track-status'].textContent =
    syncNote +
    (timed ? '｜時間由播放裝置同步。' : '｜此歌詞沒有有效時間戳，不能逐句同步；可重新搜尋或逐句對時。');
}
function activateRecord(record, manual = false, rebuildProfile = null) {
  if (manual && record._provisional) {
    record = { ...record };
    delete record._provisional;
  }
  if (!syncLocked()) {
    loadSong(record);
    return;
  }
  selectedRecord = record;
  loadedKey = remoteKey;
  const mapping = getMapping(remoteKey);
  const profileName = rebuildProfile?.name || mapping?.profile || versionFor(remote);
  song = record;
  originalRecord = record;
  let profile = null;
  try {
    profile = JSON.parse(localStorage.getItem(profileKey(profileName)) || 'null');
  } catch {}
  if (rebuildProfile) profile = rebuildProfile;
  if (!compatibleProfile(profile, record)) profile = null;
  if (profile?.lrc && hasTimedLyrics(record) && !hasTimedLyrics({ syncedLyrics: profile.lrc })) {
    profile = { ...profile, lrc: '' };
  }
  loadSong(record, profile || { name: profileName, rate: 1, duration: 0, lrc: '', offset: 0 });
  const match = scoreRecord(record, remote, queriesFor(remote));
  syncNote =
    (record._provisional ? '暫時顯示第一筆候選，請確認歌曲。｜' : '') +
    '來源：' +
    sourceName(record) +
    ' · ' +
    (record.artistName || '未知歌手') +
    (!match.sameArtist || match.delta > 4 ? '｜可能為不同錄音，請確認時間軸。' : '');
  let persisted = true;
  if (manual) {
    persisted = putMapping(remoteKey, { record, profile: profileName });
    syncCache.set(remoteKey, record);
  }
  applyRemote();
  return persisted;
}
function selectSyncRecord(record) {
  manualLookup = false;
  pendingMetadata = false;
  remoteSearchPending = false;
  searchGeneration++;
  manualSearchController?.abort();
  syncRequest++;
  requestController?.abort();
  if (syncLocked()) {
    const stored = activateRecord(record, true);
    ui['search-status'].textContent = stored
      ? '已選擇並記住目前播放版本的歌詞。'
      : '已選擇本次歌詞，儲存配對失敗。';
    return stored;
  } else loadSong(record);
  return true;
}
function rememberSyncProfile() {
  if (syncLocked() && loadedKey === remoteKey && selectedRecord && !selectedRecord._provisional)
    putMapping(remoteKey, { record: selectedRecord, profile: versionName || versionFor(remote) });
}
function resultsList(records) {
  ui.results.replaceChildren();
  for (const r of records.slice(0, 25)) {
    const b = document.createElement('button');
    b.className = 'result';
    b.textContent = r.trackName || r.name || '未知歌曲';
    const small = document.createElement('small');
    small.textContent = [
      r.artistName,
      r.albumName,
      Number(r.duration) > 0 ? timeString(Number(r.duration)) : '長度未知',
      hasTimedLyrics(r) ? '有同步' : '純文字',
      sourceName(r),
    ]
      .filter(Boolean)
      .join(' · ');
    b.append(small);
    b.onclick = () => {
      selectSyncRecord(r);
      if (matchMedia('(max-width: 900px)').matches)
        document.querySelector('.player').scrollIntoView({ block: 'start' });
    };
    ui.results.append(b);
  }
}
async function findRemote(s, force = false) {
  manualLookup = false;
  pendingMetadata = false;
  const k = remoteKey,
    g = ++syncRequest,
    sg = ++searchGeneration;
  requestController?.abort();
  manualSearchController?.abort();
  requestController = new AbortController();
  const controller = requestController;
  remoteSearchPending = true;
  const valid = () => g === syncRequest && sg === searchGeneration && k === remoteKey && auto.checked;
  const q = queriesFor(s);
  ui.query.value = q[0] || s.title;
  ui.artist.value = preferredArtist(s, q) || s.artist;
  offerAlternateTitles([]);
  sourceLinks(ui.query.value, ui.artist.value);
  $('import-current').disabled = false;
  ui.results.replaceChildren();
  ui['search-status'].textContent = '正在自動搜尋歌詞…';
  const manualSaved = getMapping(k)?.record;
  const cached = syncCache.get(k) || readAutoCache(k);
  const saved =
    !force &&
    (manualSaved ||
      (cached && hasTimedLyrics(cached) && chooseAutoRecord([cached], s, q, { strict: true })
        ? cached
        : null));
  if (saved && (manualSaved || !saved.syncedLyrics || hasTimedLyrics(saved))) {
    activateRecord(saved);
    ui['search-status'].textContent = '已載入上次使用的歌詞。';
    remoteSearchPending = false;
    return;
  }
  // Never show the previous track's lyrics under a new track.
  loadedKey = '';
  selectedRecord = null;
  startLyricSearch(s.title, s.artist, sg);
  ui['track-status'].textContent = '正在搜尋目前播放的歌曲…';
  try {
    const { records: ranked, errors } = await searchSources(
      s,
      q,
      controller.signal,
      (m) => {
        if (valid()) ui['search-status'].textContent = m;
      },
      { allowSaved: !force }
    );
    if (!valid()) return;
    resultsList(ranked);
    const choice = displayChoice(ranked, s, q);
    if (!choice || choice.provisional) offerAlternateTitles(q, ui.artist.value);
    if (choice) {
      const best =
        choice.provisional || (force && manualSaved) || (s.source === 'android' && !s.duration)
          ? { ...choice.record, _provisional: true }
          : choice.record;
      if (!best._provisional && chooseAutoRecord([best], s, q, { strict: true })) {
        syncCache.set(k, best);
        writeAutoCache(k, best, s, q);
      }
      if (syncCache.size > 50) syncCache.delete(syncCache.keys().next().value);
      activateRecord(best);
      ui['search-status'].textContent =
        (force && getMapping(k) ? '已重新搜尋，原手動對應仍保留。' : '') +
        (best._provisional
          ? '暫時載入候選（可切換或確認）・'
          : best._sharedCache
            ? '已載入私人雲端歌詞・'
            : best._localLibrary
              ? '已載入本機歌曲庫・'
              : '已自動載入 ') +
        sourceName(best) +
        (hasTimedLyrics(best) ? ' 同步歌詞。' : ' 純文字歌詞（無時間戳）。');
    } else {
      ui['search-status'].textContent =
        (ranked.length
          ? '已找到候選歌詞，但有同名歧義或資料不足，請選擇。'
          : '所有已搜尋曲庫均未找到確定歌詞，請使用下方連結或匯入。') +
        (errors.length ? ' 部分來源連線失敗：' + errors.join('；') : '');
      ui['track-status'].textContent = ranked.length
        ? '候選歌詞待確認，請從左側選擇。'
        : '目前沒有找到歌詞，可使用下方連結或手動匯入。';
      finishLyricSearch(sg, errors.length ? 'error' : 'empty');
    }
  } catch (e) {
    if (valid()) {
      ui['search-status'].textContent = '自動搜尋失敗：' + e.message + '。可按重新搜尋。';
      ui['track-status'].textContent = '歌詞載入失敗。';
      finishLyricSearch(sg, 'error');
    }
  } finally {
    if (g === syncRequest) {
      remoteSearchPending = false;
      if (valid()) retryMetadata();
    }
  }
}
$('see-results').onclick = () => {
  if (focusMode) setFocus(false);
  ui.results.scrollIntoView({ block: 'center' });
  ui.results.querySelector('button')?.focus({ preventScroll: true });
};
$('confirm-match').onclick = () => {
  if (!song?._provisional) return;
  const r = { ...song };
  delete r._provisional;
  if (!selectSyncRecord(r)) return;
  ui['search-status'].textContent = syncLocked()
    ? '已確認目前播放版本的歌詞。'
    : '已確認歌曲並加入本機歌曲庫。';
};
function receive(s) {
  try {
    receivePlayback(s);
  } finally {
    refreshCover();
  }
}
function receivePlayback(s) {
  const prevHints = JSON.stringify(remote?.titleHints || []),
    prevDuration = Number(remote?.duration) || 0;
  remote = s;
  remoteSeen = Date.now();
  syncInfo.textContent = s.title + (s.artist ? ' · ' + s.artist : '');
  retry.disabled = !auto.checked || s.ad;
  if (!auto.checked) {
    syncStatus.textContent = '已偵測歌曲 · 手動模式';
    return;
  }
  syncStatus.textContent = '已連線 · ' + (s.ad ? '廣告' : s.playing ? '播放中' : '暫停 / 等待播放');
  if (s.ad) {
    if (playing) setPlaying(false);
    updateControls();
    return;
  }
  const k = songIdentity(s);
  if (k !== remoteKey) {
    durationRetryKey = '';
    remoteKey = k;
    findRemote(s);
    return;
  }
  if (!manualLookup && (metadataCanHelp() || remoteSearchPending)) {
    if (prevDuration <= 0 && s.duration > 0 && durationRetryKey !== k) {
      durationRetryKey = k;
      pendingMetadata = true;
    }
    if (Array.isArray(s.titleHints) && s.titleHints.length && JSON.stringify(s.titleHints) !== prevHints)
      pendingMetadata = true;
    retryMetadata();
  }
  applyRemote();
}
window.addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin || e.data?.type !== 'kotonoha-extension-v03')
    return;
  const s = e.data.state;
  if (
    !s ||
    typeof s.title !== 'string' ||
    !s.title.trim() ||
    s.title.length > 500 ||
    typeof s.artist !== 'string' ||
    s.artist.length > 500 ||
    typeof s.videoId !== 'string' ||
    s.videoId.length > 2048 ||
    (s.speed != null && (!Number.isFinite(s.speed) || s.speed <= 0)) ||
    !Number.isFinite(s.position) ||
    s.position < 0 ||
    !Number.isFinite(s.duration) ||
    s.duration < 0 ||
    !Number.isFinite(s.observedAt) ||
    Math.abs(Date.now() - s.observedAt) > 30000
  )
    return;
  receive(s);
});
retry.onclick = () => {
  if (syncLocked()) {
    remoteKey = songIdentity(remote);
    findRemote(remote, !!loadedKey);
  }
};
setInterval(() => {
  if (auto.checked && remote && Date.now() - remoteSeen >= 15000) {
    remote = null;
    remoteKey = '';
    loadedKey = '';
    syncRequest++;
    searchGeneration++;
    requestController?.abort();
    manualSearchController?.abort();
    cancelLyricSearch();
    setPlaying(false);
    updateControls();
    retry.disabled = true;
    syncStatus.textContent = '連線中斷，請確認播放器分頁與擴充功能。';
    ui['track-status'].textContent = '已停止自動同步；可關閉跟隨後手動操作。';
  }
}, 2000);

$('import-current').onclick = () => {
  if (!remote) return;
  ui['manual-title'].value = queriesFor(remote)[0] || remote.title;
  ui['manual-artist'].value = preferredArtist(remote, queriesFor(remote)) || remote.artist;
  ui['manual-lyrics'].closest('details').open = true;
  ui['manual-lyrics'].focus();
  ui['manual-lyrics'].scrollIntoView({ block: 'center', behavior: 'smooth' });
};
