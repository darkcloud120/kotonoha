'use strict';
// Readings are overlays only: never change raw lyrics, timestamps, or translation keys.
const refReadings = new Map(),
  manualReadings = new Map(),
  refCache = new Map();
const autoRefPrefix = 'kotonoha.v105.reference.';
let refAbort = null;
const refKey = (r) => JSON.stringify([r?.trackName || '', r?.artistName || '']);
const refIdentity = () => JSON.stringify([refKey(song), lines.map((l) => l.text)]);
const manualRefPrefix = 'kotonoha.rc6.reference.';
const compactKanaText = (s) => s.replace(/\s/gu, '');
const digitReading = ['', 'いち', 'に', 'さん', 'よん', 'ご', 'ろく', 'なな', 'はち', 'きゅう'];
function numberReading(n) {
  if (!Number.isInteger(n) || n < 0 || n > 9999) return '';
  if (!n) return 'ぜろ';
  let r = '';
  const th = Math.floor(n / 1000),
    hu = Math.floor(n / 100) % 10,
    te = Math.floor(n / 10) % 10,
    one = n % 10;
  if (th)
    r += th === 1 ? 'せん' : th === 3 ? 'さんぜん' : th === 8 ? 'はっせん' : digitReading[th] + 'せん';
  if (hu)
    r +=
      hu === 1
        ? 'ひゃく'
        : hu === 3
          ? 'さんびゃく'
          : hu === 6
            ? 'ろっぴゃく'
            : hu === 8
              ? 'はっぴゃく'
              : digitReading[hu] + 'ひゃく';
  if (te) r += (te === 1 ? '' : digitReading[te]) + 'じゅう';
  return r + digitReading[one];
}
const thingReading = [
  '',
  'ひとつ',
  'ふたつ',
  'みっつ',
  'よっつ',
  'いつつ',
  'むっつ',
  'ななつ',
  'やっつ',
  'ここのつ',
];
const days = [
  '',
  '',
  'ふつか',
  'みっか',
  'よっか',
  'いつか',
  'むいか',
  'なのか',
  'ようか',
  'ここのか',
  'とおか',
];
function counterSound(n, unit) {
  const base = numberReading(n);
  const last = n % 10;
  if (unit === '時' || unit === '時間') {
    if (n > 24 && unit === '時') return '';
    const h =
      n === 0
        ? 'れい'
        : last === 4
          ? base.slice(0, -2) + 'よ'
          : last === 7
            ? base.slice(0, -2) + 'しち'
            : last === 9
              ? base.slice(0, -3) + 'く'
              : base;
    return h + (unit === '時間' ? 'じかん' : 'じ');
  }
  if (!n) return '';
  if (unit === '月' && n <= 12) return ({ 4: 'し', 7: 'しち', 9: 'く' }[n] || base) + 'がつ';
  if (unit === '日中') return n === 1 ? 'いちにちじゅう' : '';
  if (unit === '日' && n >= 2 && n <= 31) {
    return (
      days[n] ||
      {
        14: 'じゅうよっか',
        17: 'じゅうしちにち',
        19: 'じゅうくにち',
        20: 'はつか',
        24: 'にじゅうよっか',
        27: 'にじゅうしちにち',
        29: 'にじゅうくにち',
      }[n] ||
      base + 'にち'
    );
  }
  if (!['分', '本', '歩'].includes(unit) || n >= 100) return '';
  const contracted =
    last === 0
      ? base.slice(0, -3) + 'じゅっ'
      : [1, 6, 8].includes(last)
        ? base.slice(0, -1) + 'っ'
        : base;
  if (unit === '歩') return contracted + ([0, 1, 3, 6, 8].includes(last) ? 'ぽ' : 'ほ');
  if (unit === '本')
    return contracted + (last === 3 ? 'ぼん' : [0, 1, 6, 8].includes(last) ? 'ぽん' : 'ほん');
  return contracted + ([0, 1, 3, 4, 6, 8].includes(last) ? 'ぷん' : 'ふん');
}
function counterSpans(text) {
  const out = [];
  const put = (m, r) => {
    if (r) out.push({ start: m.index, end: m.index + m[0].length, reading: r });
  };
  for (const m of text.matchAll(
    /(?<![\d０-９一二三四五六七八九十百千万億兆零〇第.,．，])([0-9０-９]{1,4})(人|年|回|秒|歳)(?![称前組]|三脚)/gu
  )) {
    const n = Number(m[1].normalize('NFKC')),
      unit = m[2],
      base = numberReading(n);
    if (!base || n === 0) continue;
    if (unit === '人') {
      const r =
        n === 1
          ? 'ひとり'
          : n === 2
            ? 'ふたり'
            : n % 10 === 4
              ? base.slice(0, -2) + 'よにん'
              : n === 7
                ? 'しちにん'
                : base + 'にん';
      put(m, r);
    } else if (unit === '年') put(m, (n % 10 === 4 ? base.slice(0, -2) + 'よ' : base) + 'ねん');
    else if (unit === '秒') put(m, base + 'びょう');
    else {
      if (unit === '歳' && n === 20) {
        put(m, 'はたち');
        continue;
      }
      let r = base;
      if (n % 10 === 1) r = r.slice(0, -2) + 'いっ';
      else if (n % 10 === 8) r = r.slice(0, -2) + 'はっ';
      else if (unit === '回' && n % 10 === 6) r = r.slice(0, -2) + 'ろっ';
      else if (n % 10 === 0 && r.endsWith('じゅう')) r = r.slice(0, -3) + 'じゅっ';
      put(m, r + (unit === '回' ? 'かい' : 'さい'));
    }
  }
  for (const m of text.matchAll(
    /(?<![\d０-９一二三四五六七八九十百千万億兆零〇第])([12１２])人(?:称|前)/gu
  )) {
    const n = Number(m[1].normalize('NFKC'));
    if (m[0].endsWith('称')) put(m, (n === 1 ? 'いち' : 'に') + 'にんしょう');
    else put(m, n === 1 ? 'いちにんまえ' : 'ににんまえ');
  }
  for (const m of text.matchAll(
    /(?<![\d０-９一二三四五六七八九十百千万億兆零〇第.,．，])[2２]人(?:組|三脚)/gu
  ))
    put(m, m[0].endsWith('組') ? 'ふたりぐみ' : 'ににんさんきゃく');
  for (const m of text.matchAll(
    /(?<![\d０-９一二三四五六七八九十百千万億兆零〇第.,．，])([1-9１-９])つ/gu
  ))
    out.push({
      start: m.index,
      end: m.index + 1,
      reading: thingReading[Number(m[1].normalize('NFKC'))].slice(0, -1),
      numeric: true,
    });
  for (const m of text.matchAll(
    /(?<![\d０-９一二三四五六七八九十百千万億兆零〇第.,．，])([0-9０-９]{1,3})(時間|時(?!間|代|点)|分(?!割|析|別|の[0-9０-９一二三四五六七八九十])|日中|日(?!中|本|光|常)|月(?!間)|本(?!気|当)|歩(?!道))/gu
  )) {
    const n = Number(m[1].normalize('NFKC'));
    if (m[2] === '日' && n === 1 && /[0-9０-９]月$/u.test(text.slice(0, m.index))) put(m, 'ついたち');
    else put(m, counterSound(n, m[2]));
  }
  return out.sort((a, b) => a.start - b.start);
}
const readingNeeded = (t) => kanji.test(t) || counterSpans(t).length > 0;
function inlineSpans(text) {
  let i = 0;
  const out = [];
  for (const p of lyricParts(text)) {
    if (p.reading) out.push({ start: i, end: i + p.text.length, reading: p.reading });
    i += p.text.length;
  }
  return out;
}
function normalSpans(text, tokens) {
  const out = [];
  let pos = 0;
  for (const t of tokens || []) {
    const b = t.surface_form,
      r = hira(t.reading || '');
    if (!b) continue;
    const at = text.indexOf(b, pos);
    if (at < 0) return [];
    pos = at + b.length;
    if (!kanji.test(b) || !r || r === '*' || !/^[ぁ-ゖー]+$/u.test(r)) continue;
    const first = b.search(kanji);
    let last = b.length - 1;
    while (last >= 0 && !kanji.test(b[last])) last--;
    const a = hira(b.slice(0, first)),
      z = hira(b.slice(last + 1));
    if (r.startsWith(a) && r.endsWith(z) && r.length > a.length + z.length)
      out.push({
        start: at + first,
        end: at + last + 1,
        reading: r.slice(a.length, r.length - z.length),
      });
    else out.push({ start: at, end: pos, reading: r });
  }
  return out;
}
function readingTitle(value) {
  const clean = withoutCredits(value)
    .replace(/[\u200b\u2060\ufeff]/gu, '')
    .replace(
      /\s*(?:\((?:instrumental|off vocal|cover|official mv|[^()]*remix)\)|-\s*[^-]*remix\s*-?)\s*$/iu,
      ''
    )
    .trim();
  if (
    /^(?:おにけもだんす|onikemo\s*dance|onikemo\s*dansu)$/iu.test(clean) ||
    (clean.includes('おにけもだんす') && titleQueries(clean)[0] === 'おにけもだんす')
  )
    return 'おにけもだんす';
  return clean;
}
const targetReading = /七[\s\u200b\ufeff]*[変變][\s\u200b\ufeff]*化/u;
function verifiedSongSpans(text, record) {
  if (!targetReading.test(text) || readingTitle(record?.trackName) !== 'おにけもだんす') return [];
  return [...text.matchAll(new RegExp(targetReading.source, 'gu'))].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    reading: 'しちへんげ',
  }));
}
// Narrow, reversible migration. Keep original bytes; only an old, known
// conflicting reading at this exact lyric is shadowed. Explicit new edits win.
let showOldReading = false;
function resolveReadingConflict(text, items, line, manualTokens) {
  if (
    !items?.length ||
    !targetReading.test(text) ||
    !/一二三で七[変變]化/u.test(text.replace(/[\s\u200b\ufeff]/gu, '')) ||
    readingTitle(song?.trackName) !== 'おにけもだんす'
  )
    return items;
  const fragment = (t) =>
    (manualTokens ? t.surface_form : text.slice(t.start, t.end)).replace(/[\s\u200b\ufeff]/gu, '');
  const changes = new Map();
  for (const [i, t] of items.entries()) {
    if (t.chosen120) continue;
    const word = fragment(t);
    if (/七[変變]化$/u.test(word) && t.reading.endsWith('ななへんげ')) {
      changes.set(t, t.reading.replace(/ななへんげ$/u, 'しちへんげ'));
    } else if (word === '七' && t.reading === 'なな') {
      const rest = items.slice(i + 1, i + 3);
      for (let n = 1; n <= rest.length; n++) {
        const suffix = rest.slice(0, n);
        if (
          suffix.every((x) => !x.chosen120) &&
          /^[変變]化$/u.test(suffix.map(fragment).join('')) &&
          suffix.map((x) => x.reading).join('') === 'へんげ'
        )
          changes.set(t, 'しち');
      }
    }
  }
  if (!changes.size) return items;
  line.oldSource = manualTokens ? '手動修正' : '匯入標註';
  if (showOldReading) return items;
  return items.map((t) => (changes.has(t) ? { ...t, reading: changes.get(t), verified120: true } : t));
}
function notifyReadings() {
  const conflict = lines.find((l) => l.oldSource);
  $('reading-conflict').hidden = !conflict;
  if (conflict) {
    $('conflict-note').textContent = showOldReading
      ? '七変化 · ななへんげ（舊' + conflict.oldSource + '）'
      : '七変化 · しちへんげ（已保留舊' + conflict.oldSource + '）';
    $('toggle-reading').textContent = showOldReading ? '使用核對讀音' : '顯示舊讀音';
  }
  const counts = new Map();
  for (const r of ui.lyrics.querySelectorAll('ruby[data-source]')) {
    const k = r.dataset.source;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  $('reading-sources').textContent = [...counts].map(([k, n]) => k + ' ' + n + ' 處').join(' · ');
}
function ruleSpans(text, record, kind = 'all') {
  const out = [];
  const add = (re, reading) => {
    for (const m of text.matchAll(re))
      out.push({
        start: m.index,
        end: m.index + m[0].length,
        reading: typeof reading === 'function' ? reading(m[0]) : reading,
      });
  };
  // No overrides in counters such as 十一人 or compounds 一人称/一人前.
  if (kind !== 'song')
    add(
      /(?<![一二三四五六七八九十百千万億兆零〇0-9０-９第])(?:一人(?![称前組])|二人(?![称前組]|三脚))/gu,
      (b) => (b === '一人' ? 'ひとり' : 'ふたり')
    );
  if (kind !== 'song') {
    add(/(?<![\p{Script=Han}])二十歳(?![\p{Script=Han}])/gu, 'はたち');
    add(/(?<![\p{Script=Han}])一昨日(?![\p{Script=Han}])/gu, 'おととい');
    add(/(?<![一二三四五六七八九十百千万億兆零〇0-9０-９第])二人組/gu, 'ふたりぐみ');
    add(/七変化/gu, 'しちへんげ');
    add(/山桜桃梅/gu, 'ゆすらうめ');
    add(/梅雨時(?!期)/gu, 'つゆどき');
    add(/見惚(?=れ)/gu, 'みと');
    add(/彷徨(?=[うっわえおい])/gu, 'さまよ');
    add(/(?<=手を)叩(?=[かきくけこい])/gu, 'たた');
    add(/(?<=昨日)人(?=を)/gu, 'ひと');
    add(/(?<=あちこち|そこら|ここら|いたるところ|至る所)中(?![学生毒])/gu, 'じゅう');
    add(/(?<![\p{Script=Han}])金(?=を(?:盗|借|貸|稼|払))/gu, 'かね');
    add(/(?<![\p{Script=Han}])額(?=[のに]汗)/gu, 'ひたい');
    add(/(?<![\p{Script=Han}])日(?=が(?:昇|沈|暮|差|射))/gu, 'ひ');
    // Context, not a global replacement of homographs.
    add(/(?<![一二三四五六七八九十百千万億兆零〇第])一日中(?![\p{Script=Han}])/gu, 'いちにちじゅう');
    add(/(?<![一二三四五六七八九十百千万億兆零〇])一歩(?!堂)/gu, 'いっぽ');
    add(/(?<![\p{Script=Han}])二人三脚/gu, 'ににんさんきゃく');
    add(
      /(?<=君の|僕の|私の|あなたの|きみの|ぼくの|わたしの|ずっと|すぐ)[側傍](?=に|で|へ|を|から|まで|$)|(?<![\p{Script=Han}])[側傍](?=に(?:い|居|寄|来|おい|置|いて))/gu,
      'そば'
    );
    add(
      /(?<![\p{Script=Han}])人気(?=(?:の|が)(?:ない|無い|なくなった)\s*(?:街|駅|道|路地|廊下|公園|教室|校舎|海辺|夜道|ホーム))/gu,
      'ひとけ'
    );
    add(/辛(?=い(?:カレー|料理|ラーメン|食べ物|唐辛子|スープ))/gu, 'から');
    add(/(?<![\p{Script=Han}])大勢(?=の(?:人|友|仲間|客)|で)/gu, 'おおぜい');
    add(/(?<![\p{Script=Han}])宝物(?![\p{Script=Han}])/gu, 'たからもの');
    add(/(?<![一二三四五六七八九十百千万億兆零〇0-9０-９第])一番星/gu, 'いちばんぼし');
    add(/(?<![一二三四五六七八九十百千万億兆零〇0-9０-９第])一粒(?![\p{Script=Han}])/gu, 'ひとつぶ');
    add(/(?<![\p{Script=Han}])変(?=わ[っらりるれろ])/gu, 'か');
    add(/(?<![\p{Script=Han}])重(?=な[っらりるれろ])/gu, 'かさ');
    add(/(?<![\p{Script=Han}])人(?=を(?:信じ|愛し|待|想|好き))/gu, 'ひと');
    add(/手繰(?=[っらりるれろ])/gu, 'たぐ');
    add(/(?<![\p{Script=Han}])着(?=くず[すしせさ])/gu, 'き');
    add(/(?<![\p{Script=Han}])放(?=と[うぅ])/gu, 'はな');
    add(/(?<![\p{Script=Han}])土(?=も光)/gu, 'つち');
    add(/罰(?=ゲーム)/gu, 'ばつ');
    add(/(?<![\p{Script=Han}])君(?=[にがもへをとのは]|だけ|から|なら)/gu, 'きみ');
    add(/(?<![\p{Script=Han}])愛(?=し(?:て|た|ます))/gu, 'あい');
    add(/(?<=見せ|笑い|抱き|分け|語り|認め|愛し|支え|信じ|助け)合(?=[いうえおっわ])/gu, 'あ');
    add(/然(?=うし)/gu, 'そ');
    add(/燃(?=ゆる)/gu, 'も');
    add(/出(?=でよ)/gu, 'い');
    add(/幸(?=あれ)/gu, 'さち');
    add(/圧(?=を?かけ)/gu, 'あつ');
    add(/稲荷寿司/gu, 'いなりずし');
    add(/目蓋/gu, 'まぶた');
    add(/羊雲/gu, 'ひつじぐも');
    add(/(?<=いつも|思い|言った|予定|望み|狙い)通(?=り)/gu, 'どお');
    add(/(?<=涙を|涙|笑いを|息を|声を|痛みを)堪(?=え)/gu, 'こら');
    add(/(?<=音|歌を|音を|曲を|愛を)奏(?=で)/gu, 'かな');
    add(/(?<![\p{Script=Han}])夜(?=が明け)/gu, 'よ');
    add(/(?<![\p{Script=Han}])晴(?=る(?:の|風|を|と|に|$))/gu, 'は');
  }
  if (kind === 'common') return out;
  const title = readingTitle(record?.trackName);
  if (title === '花に雨を、君に歌を' || title === '花に雨を君に歌を') {
    add(/(?<=雨の)音(?=と)/gu, 'ね');
    add(/(?<![\p{Script=Han}])詩(?=に)/gu, 'うた');
    add(/景色(?=は)/gu, 'せかい');
    add(/(?<![\p{Script=Han}])明日(?![\p{Script=Han}])/gu, 'あす');
    add(/(?<=る)詞(?=も)/gu, 'し');
    add(/(?<=の)夜(?=に奏)/gu, 'よ');
  }
  if (title === 'キョリ感') add(/側(?=で|に)/gu, 'そば');
  if (title === '晴る') {
    add(/晴(?=る)/gu, 'は');
    add(/土(?=を)/gu, 'つち');
    add(/春風/gu, 'はるかぜ');
  }
  if (title === 'W/X/Y') {
    add(/洗濯物/gu, 'せんたくもの');
    add(/弛(?=ま)/gu, 'たゆ');
    add(/戯(?=れ)/gu, 'たわむ');
    add(/(?<=[2２二]人)対/gu, 'つい');
  }
  if (title === '夜に駆ける') {
    add(/寂(?=し)/gu, 'さみ');
    add(/明日/gu, 'あす');
    add(/溢(?=れ)/gu, 'こぼ');
  }
  if (title === 'ただ君に晴れ') {
    add(/頬/gu, 'ほほ');
    add(/塵/gu, 'ごみ');
  }
  if (title === '好きだから。') {
    add(/観(?=た|る|て)/gu, 'み');
    add(/愛(?=し[いく])/gu, 'いと');
  }
  if (title === '星座になれたら') add(/(?<=線\s{0,3})解(?=かな)/gu, 'ほど');
  if (title === '泥中に咲く') {
    add(/濁世/gu, 'じょくせ');
    add(/身体(?=を)/gu, 'からだ');
  }
  if (title === '残酷な天使のテーゼ') add(/(?<![\p{Script=Han}])宇宙(?=を)/gu, 'そら');
  if (/^星降る海(?:$|\s*[-(（～~])/u.test(title))
    add(/(?<![\p{Script=Han}])宙(?![\p{Script=Han}])/gu, 'そら');
  if (/^キラキラだとか夢だとか(?:$|[\s~～(（])/u.test(title))
    add(/(?<=["“「『])音楽(?=["”」』])|音楽(?=["”」』]?\s*という)/gu, 'きずな');
  // Track-scoped pronunciation dictionary, not a copy of the song lyrics.
  if (/^おにけもだんす$/u.test(title.trim())) {
    const overrides = {
      電気通信網: 'いんたーねっと',
      超課金伝書鳩: 'すーぱーちゃっと',
      御人: 'おひと',
      狛犬: 'こまいぬ',
      狐: 'きつね',
      一二三: 'ひふみ',
      物怪: 'もののけ',
      怪物: 'もののけ',
      偶像: 'あいどる',
      神仏: 'かみほとけ',
      仮想: 'ばーちゃる',
      現世: 'りある',
      大好: 'だいす',
      凸: 'とつ',
    };
    for (const [word, reading] of Object.entries(overrides))
      add(new RegExp(word === '大好' ? '大好(?=こ)' : word, 'gu'), reading);
    add(/(?<![\p{Script=Han}])余(?![\p{Script=Han}])/gu, 'よ');
    add(/天晴(?=れ)/gu, 'あっぱ');
    add(/天晴(?!れ)/gu, 'あっぱれ');
    add(/(?<=も)獣(?=も)/gu, 'けもの');
    add(/(?<=を)行(?=け)/gu, 'ゆ');
    add(/(?<![\p{Script=Han}])柵(?=は)/gu, 'さく');
    add(/(?<=の)後(?=には)/gu, 'あと');
    add(/(?<!大)好(?=こ|る)/gu, 'す');
  }
  return out;
}
function mergeSpans(text, groups) {
  const out = [];
  const valid = (s) =>
    Number.isInteger(s.start) &&
    Number.isInteger(s.end) &&
    s.start >= 0 &&
    s.end <= text.length &&
    s.start < s.end &&
    (kanji.test(text.slice(s.start, s.end)) ||
      (s.numeric === true && /^[1-9１-９]$/u.test(text.slice(s.start, s.end)))) &&
    /^[ぁ-ゖー]+$/u.test(s.reading);
  for (const group of groups)
    for (const input of group || []) {
      if (!valid(input)) continue;
      let s = { ...input };
      for (const h of out
        .filter((x) => x.start < s.end && s.start < x.end)
        .sort((a, b) => a.start - b.start)) {
        if (h.start <= s.start && h.end >= s.end) {
          s = null;
          break;
        }
        if (h.start === s.start && h.end < s.end) {
          const word = text.slice(h.start, h.end);
          const alternatives = [
            h.reading,
            ...(/^(?:一|1|１)人$/u.test(word)
              ? ['いちにん']
              : /^(?:二|2|２)人$/u.test(word)
                ? ['ににん']
                : []),
          ];
          const r = alternatives.find((r) => s.reading.startsWith(r));
          if (!r) {
            s = null;
            break;
          }
          s = { ...s, start: h.end, end: s.end, reading: s.reading.slice(r.length) };
        } else if (h.end === s.end && h.start > s.start && s.reading.endsWith(h.reading)) {
          s = { ...s, start: s.start, end: h.start, reading: s.reading.slice(0, -h.reading.length) };
        } else {
          s = null;
          break;
        }
      }
      if (s && valid(s) && !out.some((x) => x.start < s.end && s.start < x.end)) out.push(s);
    }
  return out.sort((a, b) => a.start - b.start);
}
function referenceFor(text, map = refReadings) {
  const data = map.get(compactKanaText(text));
  if (!Array.isArray(data)) return [];
  const chars = [];
  for (let i = 0; i < text.length; i++) if (!/\s/u.test(text[i])) chars.push(i);
  return data
    .map((s) => ({
      start: chars[s.start],
      end: chars[s.end - 1] + 1,
      reading: s.reading,
      ...(s.chosen120 ? { chosen120: true } : {}),
    }))
    .filter((s) => Number.isInteger(s.start) && Number.isInteger(s.end));
}
// Match punctuation-insensitive sequences of up to three lines in each version.
// Preserve original line offsets for display and never rewrite the timed text.
function matchChars(text) {
  const chars = [],
    indices = [];
  for (const m of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const ch = m[0],
      at = m.index;
    for (let c of ch.normalize('NFKC')) {
      if (/[\s\p{P}]/u.test(c)) continue;
      if (
        /^[1-9]$/.test(c) &&
        !/[0-9０-９一二三四五六七八九十百千万億兆零〇第]/u.test(text[at - 1] || '') &&
        /^人/u.test(text.slice(at + ch.length))
      )
        c = '一二三四五六七八九'[Number(c) - 1];
      chars.push(c);
      indices.push({ start: at, end: at + ch.length });
    }
  }
  return { key: chars.join(''), indices };
}
function referenceMap(rawRows, currentRows, { excerpt = false, sameRecording = false } = {}) {
  const current = currentRows
    .map((raw) => {
      const text = displayLyric(raw);
      return { text, ...matchChars(text) };
    })
    .filter((x) => x.key);
  const other = rawRows
    .map((raw) => {
      const text = displayLyric(raw);
      return { text, spans: inlineSpans(raw), ...matchChars(text) };
    })
    .filter((x) => x.key);
  if (!current.length || !other.length) return new Map();
  // Short excerpts are enabled only for explicit user imports. Require exact,
  // unique, complete lines, and never apply a fragment to a repeated chorus.
  if (excerpt && other.length <= 3 && other.length < current.length) {
    const out = new Map();
    for (const row of other) {
      if (!row.spans.length) continue;
      const hits = current.filter((v) => compactKanaText(v.text) === compactKanaText(row.text));
      if (hits.length !== 1 || out.has(compactKanaText(row.text))) return new Map();
      out.set(
        compactKanaText(row.text),
        row.spans.map((s) => ({
          start: compactKanaText(row.text.slice(0, s.start)).length,
          end: compactKanaText(row.text.slice(0, s.end)).length,
          reading: s.reading,
        }))
      );
    }
    if (out.size) return out;
    if (other.length === 1) return new Map();
  }
  // Plain alternate versions cannot supply a ruby. Skip their alignment
  // entirely. Never promote inferred pronunciations from a different singer.
  if (!other.some((r) => r.spans.length)) return new Map();
  const windows = (rows) => {
    const out = new Map();
    for (let i = 0; i < rows.length; i++) {
      let key = '';
      const items = [];
      for (let j = i; j < Math.min(i + 3, rows.length); j++) {
        items.push({ row: rows[j], index: j, offset: Array.from(key).length });
        key += rows[j].key;
        if (!out.has(key)) out.set(key, []);
        out.get(key).push(items.slice());
      }
    }
    return out;
  };
  const cw = windows(current),
    ow = windows(other),
    covered = new Set(),
    pending = new Map(),
    conflicts = new Set();
  const insert = (key, s) => {
    const list = pending.get(key) || [];
    const id = JSON.stringify([key, s.start, s.end]);
    if (conflicts.has(id)) return;
    const prev = list.find((x) => x.start === s.start && x.end === s.end);
    if (prev && prev.reading !== s.reading) {
      conflicts.add(id);
      list.splice(list.indexOf(prev), 1);
    } else if (!prev) list.push(s);
    pending.set(key, list);
  };
  for (const [key, groups] of cw) {
    const refs = ow.get(key);
    if (!refs) continue;
    for (const group of groups) {
      for (const part of group) covered.add(part.index);
      for (const ref of refs)
        for (const entry of ref)
          for (const span of entry.row.spans) {
            const ids = entry.row.indices
              .map((v, i) => (v.start >= span.start && v.end <= span.end ? i : -1))
              .filter((i) => i >= 0);
            if (!ids.length) continue;
            const start = entry.offset + ids[0],
              end = entry.offset + ids.at(-1) + 1;
            const dest = group.find((v) => start >= v.offset && end <= v.offset + v.row.indices.length);
            if (!dest) continue;
            const startRaw = dest.row.indices[start - dest.offset].start,
              endRaw = dest.row.indices[end - dest.offset - 1].end;
            const text = dest.row.text,
              k = compactKanaText(text);
            insert(k, {
              start: compactKanaText(text.slice(0, startRaw)).length,
              end: compactKanaText(text.slice(0, endRaw)).length,
              reading: span.reading,
            });
          }
    }
  }
  const distinct = new Set(current.map((x) => x.key)),
    matched = new Set([...covered].map((i) => current[i].key));
  // A shorter, explicitly annotated edition can omit verses. Allow a
  // subset only if it is from the same recording and has several long anchors.
  const referenceKeys = new Set(other.map((r) => r.key));
  const anchors = [...referenceKeys].filter((k) => distinct.has(k) && Array.from(k).length >= 6);
  const subset =
    sameRecording &&
    anchors.length >= 3 &&
    anchors.join('').length >= 24 &&
    anchors.length >= Math.ceil(referenceKeys.size * 0.8);
  if (
    !subset &&
    (matched.size < Math.min(3, distinct.size) || matched.size < Math.ceil(distinct.size * 0.55))
  )
    return new Map();
  return new Map([...pending].filter(([, v]) => v.length));
}
function combineReferenceMaps(maps) {
  const all = new Map(),
    out = new Map();
  for (const m of maps)
    for (const [key, spans] of m) {
      if (!all.has(key)) all.set(key, []);
      for (const span of spans) {
        const list = all.get(key);
        if (
          !list.some((x) => x.start === span.start && x.end === span.end && x.reading === span.reading)
        )
          list.push(span);
      }
    }
  for (const [key, spans] of all) {
    const valid = spans.filter((a) => !spans.some((b) => a !== b && a.start < b.end && b.start < a.end));
    if (valid.length)
      out.set(
        key,
        valid.sort((a, b) => a.start - b.start)
      );
  }
  return out;
}
// Imported reference is authoritative where it marks a word, but should not block the remaining lookup.
function mergeManualReferences(manual, network) {
  const out = new Map(network);
  for (const [k, spans] of manual) {
    const others = (network.get(k) || []).filter(
      (b) => !spans.some((a) => a.start < b.end && b.start < a.end)
    );
    out.set(
      k,
      [...spans, ...others].sort((a, b) => a.start - b.start)
    );
  }
  return out;
}
// Count covered individual kanji, not merely lines containing at least one reading.
function referenceCoverage(raw, map) {
  let covered = 0,
    total = 0;
  const unique = new Map();
  for (const row of raw) {
    const text = displayLyric(row),
      t = compactKanaText(text);
    const spans = inlineSpans(row).map((s) => ({
      start: compactKanaText(text.slice(0, s.start)).length,
      end: compactKanaText(text.slice(0, s.end)).length,
      reading: s.reading,
    }));
    if (!unique.has(t) || spans.length > unique.get(t).length) unique.set(t, spans);
  }
  for (const [t, inline] of unique) {
    const spans = mergeSpans(t, [inline, map.get(t) || []]);
    for (let i = 0; i < t.length; i++) {
      if (!kanji.test(t[i])) continue;
      total++;
      if (spans.some((s) => i >= s.start && i < s.end)) covered++;
    }
  }
  return total ? covered / total : 1;
}
function referenceRows(r) {
  return [
    ...parseLyrics(r.syncedLyrics || '').map((l) => l.text),
    ...parseLyrics(r.plainLyrics || '').map((l) => l.text),
  ];
}
// Always align explicit ruby against the recording. Identical spelling in
// two songs is insufficient, and an unannotated version cannot cast a vote.
async function queryAnnotations(
  record,
  raw,
  { signal, force = false, freshRecords = [], online = true, manual = new Map(), partial = () => {} }
) {
  const title = record.trackName || '',
    base = readingTitle(title);
  const lookup =
    aliasesFor(base).find((t) => /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(t)) || base || title;
  const artist = record.artistName || originalHint(base) || '';
  const exact = [],
    other = [],
    seen = new Set();
  let errors = 0;
  const collect = (records) => {
    for (const r of records || []) {
      if (
        !r ||
        typeof r.trackName !== 'string' ||
        searchTitleKey(readingTitle(r.trackName)) !== searchTitleKey(base)
      )
        continue;
      if (r !== record && differentEdition(r.trackName, record.trackName)) continue;
      const same =
        r === record ||
        (!!artistKey(record.artistName) &&
          artistKey(record.artistName) === artistKey(r.artistName) &&
          Number(record.duration) > 0 &&
          Number(r.duration) > 0 &&
          Math.abs(record.duration - r.duration) <= 4);
      if (
        !same &&
        new Set(raw.filter(Boolean)).size < 3 &&
        artistKey(record.artistName) !== artistKey(r.artistName)
      )
        continue;
      for (const text of [r.syncedLyrics, r.plainLyrics]) {
        if (typeof text !== 'string' || !text || text.length > 160000 || !/[（(《<]/u.test(text))
          continue;
        const key = Number(same) + '/' + text;
        if (seen.has(key)) continue;
        seen.add(key);
        const annotated = /<ruby[ >]|class=["']ruby["']/iu.test(text)
          ? rubyClipboardText(text) || text
          : text;
        if (!inlineSpans(annotated).length) continue;
        const m = referenceMap(
          parseLyrics(annotated).map((x) => x.text),
          raw,
          { sameRecording: same }
        );
        if (m.size) (same ? exact : other).push(m);
      }
    }
  };
  collect([record]);
  const recent = searchedRecords.get(searchTitleKey(title));
  const reuseSearch =
    recent &&
    Date.now() - recent.at < 30000 &&
    (!force || freshRecords.some((r) => recent.records.includes(r)));
  if (force) collect(freshRecords);
  else if (recent && Date.now() - recent.at < 300000) collect(recent.records);
  const merged = () => mergeManualReferences(combineReferenceMaps(exact), combineReferenceMaps(other));
  let map = merged();
  const enough = () => referenceCoverage(raw, mergeManualReferences(manual, map)) >= 1;
  if (!online || !lookup || enough()) return { map, errors };
  if (map.size) partial(map);
  const request = async (baseURL, params, ms, convert) => {
    if (signal.aborted) return;
    if (reuseSearch && recent.lookedUp) {
      for (const url of recent.lookedUp) {
        if (!url.startsWith(baseURL)) continue;
        const q = new URL(url).searchParams;
        if (
          Object.entries(params).every(([k, v]) => q.get(k) === v) &&
          (params.artist || (!q.has('artist') && !q.has('artist_name')))
        )
          return;
      }
    }
    try {
      const d = await lyricFetch(baseURL + new URLSearchParams(params), signal, ms, { reuse: !force });
      if (signal.aborted) return;
      collect(convert(d));
      map = merged();
      if (map.size) partial(map);
    } catch {
      errors++;
    }
  };
  const lr = 'https://lrclib.net/api/search?',
    lq = 'https://api.liriqo-alfarrizi.my.id/v1/lyrics?';
  const fromLq = (v) => liriqoRecords(v, [title, lookup]);
  if (
    !freshRecords.some(
      (r) => r.source === 'LRCLIB' && searchTitleKey(r.trackName) === searchTitleKey(lookup)
    )
  )
    await request(lr, { track_name: lookup }, 4500, (d) => (Array.isArray(d) ? d : []));
  if (!signal.aborted && !enough() && !freshRecords.some((r) => r.source?.startsWith('LiriQo / ')))
    await request(lq, { Q: lookup, fast: '1' }, 5500, fromLq);
  if (
    !signal.aborted &&
    !enough() &&
    artist &&
    Date.now() >= lqCooldown &&
    !freshRecords.some(
      (r) => r.source?.startsWith('LiriQo / ') && artistKey(artist) === artistKey(r.artistName)
    )
  )
    await request(lq, { title: lookup, artist, fast: '1' }, 5500, fromLq);
  return { map, errors };
}
async function findReference(record, g, force = false, freshRecords = [], disk = null) {
  refAbort?.abort();
  refAbort = null;
  refReadings.clear();
  manualReadings.clear();
  const valid = () => g === generation;
  const label = $('ref-status');
  const title = record?.trackName || '';
  const baseTitle = readingTitle(title);
  const artist = originalHint(baseTitle) || record?.artistName || '';
  const url = $('ref-link');
  const known =
    songReadingPage(baseTitle) ||
    (titleKey(title) === titleKey('好きだから。')
      ? 'https://utaten.com/lyric/ma21063004/'
      : normalized(title) === 'psycho' && /hakos\s*baelz|ハコス[・･ ]?ベールズ/iu.test(artist)
        ? 'https://utaten.com/lyric/hw23050921/'
        : normalized(title) === normalized('おにけもだんす')
          ? 'https://utaten.com/lyric/mi22092863/'
          : title === '星降る海'
            ? 'https://utaten.com/lyric/sz25120805/'
            : title.startsWith('キラキラだとか夢だとか')
              ? 'https://utaten.com/lyric/ya17021530/'
              : '');
  url.href =
    known ||
    'https://www.google.com/search?' +
      new URLSearchParams({
        q: [title, artist, '歌詞 ふりがな site:utaten.com'].filter(Boolean).join(' '),
      });
  if (!title || record.demo || !lines.some((l) => readingNeeded(l.text))) {
    label.textContent = '等待日文歌曲';
    return;
  }
  const key = JSON.stringify([refKey(record), lines.map((l) => l.text)]),
    raw = lines.filter((l) => !l.credit).map((l) => l.text);
  let manualMap = new Map();
  try {
    const stored = JSON.parse(localStorage.getItem(manualRefPrefix + key) || 'null');
    if (Array.isArray(stored)) manualMap = new Map(stored);
  } catch {}
  for (const [k, v] of manualMap) manualReadings.set(k, v);
  const use = (map, status) => {
    if (!valid()) return;
    refReadings.clear();
    for (const [k, v] of map) refReadings.set(k, v);
    label.textContent = (manualMap.size ? `自訂參考 ${manualMap.size} 句・` : '') + status;
    repaintReference();
  };
  if (manualMap.size) {
    use(new Map(), '背景補查其他讀音');
    if (!force && !$('auto-kana-only').checked && referenceCoverage(raw, manualMap) >= 1) {
      label.textContent = '已載入完整自訂參考讀音';
      return;
    }
  }
  const controller = new AbortController(),
    signal = controller.signal;
  refAbort = controller;
  const live = () => valid() && !signal.aborted;
  const at = Date.now();
  let previous = refCache.get(key);
  const saved = await (disk || automaticReadings.read(key));
  if (!live()) return false;
  if (
    !previous &&
    Array.isArray(saved.refs) &&
    Date.now() - saved.refAt < (saved.refs.length ? 30 : 0.25) * 86400000
  )
    previous = new Map(saved.refs);
  const currentMatches = searchedRecords.get(searchTitleKey(title));
  const newMatch =
    currentMatches &&
    Date.now() - currentMatches.at < 30000 &&
    currentMatches.records.some(
      (r) =>
        /[（(《<]/u.test((r.plainLyrics || '') + (r.syncedLyrics || '')) &&
        (inlineSpans(r.plainLyrics || '').length || inlineSpans(r.syncedLyrics || '').length)
    );
  if (!force && previous && !newMatch) {
    use(
      previous,
      previous.size
        ? '已載入網路參考讀音 ' + previous.size + ' 句'
        : '未找到可對照的標註版本，使用字典與規則'
    );
    return true;
  }
  label.textContent = '正在搜尋有讀音的其他歌詞版本…';
  const result = await queryAnnotations(record, raw, {
    signal,
    force,
    freshRecords,
    manual: force || $('auto-kana-only').checked ? new Map() : manualMap,
    partial: (m) => {
      if (live()) use(m, '已對照 ' + m.size + ' 句，補查其他讀音中…');
    },
  });
  if (!live()) return false;
  const { errors } = result;
  let best = result.map;
  if (errors) {
    if (!previous) {
      try {
        const legacy = JSON.parse(localStorage.getItem(autoRefPrefix + key) || 'null');
        if (Array.isArray(legacy?.map)) previous = new Map(legacy.map);
      } catch {}
    }
    if (previous?.size) best = mergeManualReferences(best, previous);
  } else {
    cacheReference(key, best);
    const savedOK = await automaticReadings.write(key, {
      refs: [...best],
      refAt: at,
      ...(force ? { pairs: [] } : {}),
    });
    if (!live()) return false;
    if (force && savedOK)
      try {
        localStorage.removeItem(autoRefPrefix + key);
      } catch {}
  }
  use(
    best,
    best.size
      ? '曲庫標註 ' + best.size + ' 句' + (errors ? '（部分來源未連線，保留可用舊標註）' : '')
      : errors
        ? '部分來源未連線，使用字典與規則'
        : '未找到可對照的標註版本，使用字典與規則'
  );
  return errors === 0;
}

function repaintReference() {
  for (const l of lines) {
    if (!l.credit && readingNeeded(l.text)) renderSourceLine(l, true);
  }
  notifyReadings();
  queueCenter();
}
function importReference() {
  if (!song || song.demo || !lines.length) {
    $('ref-status').textContent = '請先選擇歌曲';
    return;
  }
  const text = $('ref-text').value.trim();
  if (!text || text.length > 30000) {
    $('ref-status').textContent = '請貼上有括號讀音的歌詞，每行一句，最多 30,000 字元。';
    return;
  }
  const raw = parseLyrics(text).map((l) => l.text),
    current = lines.filter((l) => !l.credit).map((l) => l.text),
    m = referenceMap(raw, current, { excerpt: true });
  if (!m.size) {
    $('ref-status').textContent = '沒有足夠的相符原句或括號假名，未套用。';
    return;
  }
  if ($('auto-kana-only').checked) $('restore-kana').click();
  refAbort?.abort();
  for (const spans of m.values()) for (const span of spans) span.chosen120 = true;
  const merged = mergeManualReferences(m, manualReadings);
  manualReadings.clear();
  for (const [k, v] of merged) {
    manualReadings.set(k, v);
  }
  let saved = true;
  try {
    localStorage.setItem(manualRefPrefix + refIdentity(), JSON.stringify([...merged]));
  } catch {
    saved = false;
  }
  $('ref-status').textContent =
    `自訂參考讀音：已對照 ${m.size} 句${saved ? '，已儲存' : '，僅本次開頁'}`;
  $('ref-text').value = '';
  repaintReference();
  if (saved) referenceTask = findReference(song, generation);
}

// Rich-text paste supports standard ruby and common .ruby/.rb/.rt markup.
// Never mount the pasted HTML; extract text only from an inert template.
function rubyClipboardText(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const chunks = [];
  let marked = 0;

  function visit(node) {
    if (node.nodeType === 3) {
      chunks.push(node.nodeValue);
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    if (node.nodeType === 1) {
      const tag = node.tagName;
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'IMG', 'RT', 'RP'].includes(tag)) return;
      if (tag === 'RUBY' || node.classList.contains('ruby')) {
        // Support interleaved base/rt and grouped rb/rt pairs. Reject
        // ambiguous groupings instead of attaching a first reading to all bases.
        const clone = node.cloneNode(true);
        const values = [...clone.querySelectorAll('rt,.rt')].map((rt) =>
          hira(rt.textContent.trim().normalize('NFC'))
        );
        clone.querySelectorAll('rp,.rp,script,style,iframe,object').forEach((el) => el.remove());
        const bases = [...clone.querySelectorAll('rb,.rb')].map((el) => el.textContent.trim());
        let pairs = [];
        if (bases.length === values.length && bases.length > 1) {
          pairs = bases.map((b, i) => [b, values[i]]);
        } else {
          let b = '';
          for (const child of clone.childNodes) {
            if (child.matches?.('rt,.rt')) {
              pairs.push([b.trim(), values[pairs.length]]);
              b = '';
            } else b += child.textContent;
          }
          if (b.trim()) pairs = [];
        }
        clone.querySelectorAll('rt,.rt').forEach((el) => el.remove());
        const raw = clone.textContent.trim();
        if (
          pairs.length &&
          pairs.map(([b]) => b).join('') === raw.replace(/\s/gu, '') &&
          pairs.every(
            ([b, r]) =>
              /^[\p{Script=Han}々〆ヶ0-9０-９]+$/u.test(b) && kanji.test(b) && /^[ぁ-ゖー]+$/u.test(r)
          )
        ) {
          for (const [b, r] of pairs) {
            // A delimiter prevents an adjacent unmarked kanji joining this ruby.
            const explicit = /[\p{Script=Han}々〆ヶ0-9０-９]$/u.test(chunks.at(-1) || '');
            chunks.push(explicit ? '｜' + b + '《' + r + '》' : b + '(' + r + ')');
            marked++;
          }
        } else chunks.push(raw);
        return;
      }
      if (tag === 'BR') {
        chunks.push('\n');
        return;
      }
    }
    for (const child of node.childNodes) visit(child);
    if (node.nodeType === 1 && ['DIV', 'P', 'LI', 'SECTION'].includes(node.tagName)) chunks.push('\n');
  }
  visit(template.content);
  return marked ? chunks.join('').trim() : '';
}
