'use strict';
// Local library, reader appearance, and live timestamp editor. No credentials in backups.
const libraryKey = 'kotonoha.rc1.library',
  prefKey = 'kotonoha.rc1.preferences';
const readLocal = (k, d) => {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null') ?? d;
  } catch {
    return d;
  }
};
let library = readLocal(libraryKey, {}),
  libFilter = 'all',
  focusMode = false,
  tap = null;
if (!library || Array.isArray(library) || typeof library !== 'object') library = {};
const itemKey = (r) =>
  JSON.stringify([
    r.trackName || '',
    r.artistName || '',
    r.id ?? '',
    parseLyrics(r.syncedLyrics || r.plainLyrics || '').map((x) => x.text),
  ]);
function persistLibrary() {
  const warning = $('storage-warning');
  try {
    localStorage.setItem(libraryKey, JSON.stringify(library));
    warning.hidden = true;
    return true;
  } catch {
    warning.hidden = false;
    readerNote(warning.textContent);
    return false;
  }
}
function currentItem() {
  return song && !song.demo && !song._provisional && lyricTexts().length ? itemKey(song) : null;
}
function rememberSong() {
  const k = currentItem();
  if (k) {
    const old = library[k];
    library[k] = {
      record: song,
      favorite: !!old?.favorite,
      last: Date.now(),
      translated: !!old?.translated || anyTranslation(),
    };
    persistLibrary();
  }
  paintFavorite();
  shareCurrentSong();
}
function paintFavorite() {
  const k = currentItem(),
    on = !!(k && library[k]?.favorite);
  $('favorite').disabled = !k;
  $('favorite').textContent = on ? '♥' : '♡';
  $('favorite').setAttribute('aria-pressed', String(on));
}
$('favorite').onclick = () => {
  const k = currentItem();
  if (!k) return;
  if (!library[k]) rememberSong();
  library[k].favorite = !library[k].favorite;
  persistLibrary();
  paintFavorite();
};
function renderLibrary() {
  const q = normalized($('library-filter').value);
  const entries = Object.entries(library).sort((a, b) => b[1].last - a[1].last);
  $('library-list').replaceChildren();
  for (const [k, e] of entries) {
    if (!e?.record) continue;
    if (
      (libFilter === 'favorites' && !e.favorite) ||
      (libFilter === 'translated' && !e.translated) ||
      (q && !normalized(e.record.trackName + ' ' + e.record.artistName).includes(q))
    )
      continue;
    const row = document.createElement('div');
    row.className = 'library-row';
    const b = document.createElement('button');
    b.className = 'result';
    b.textContent = e.record.trackName;
    const sm = document.createElement('small');
    sm.textContent =
      (e.record.artistName || '') + (e.translated ? ' · 已翻譯' : '') + (e.favorite ? ' · ♥' : '');
    b.append(sm);
    b.onclick = () => {
      disableAutoSync();
      loadSong(e.record);
      $('library').close();
    };
    const remove = document.createElement('button');
    remove.textContent = '移除';
    remove.onclick = () => {
      delete library[k];
      persistLibrary();
      paintFavorite();
      renderLibrary();
    };
    row.append(b, remove);
    $('library-list').append(row);
  }
  if (!$('library-list').children.length) $('library-list').textContent = '沒有符合的歌曲。';
  for (const b of document.querySelectorAll('[data-lib]'))
    b.setAttribute('aria-pressed', String(b.dataset.lib === libFilter));
}
$('library-open').onclick = () => {
  renderLibrary();
  $('library').showModal();
};
$('library-close').onclick = () => $('library').close();
$('library-filter').oninput = renderLibrary;
for (const b of document.querySelectorAll('[data-lib]'))
  b.onclick = () => {
    libFilter = b.dataset.lib;
    renderLibrary();
  };
function setFocus(on) {
  focusMode = on;
  document.body.classList.toggle('focus-mode', on);
  $('focus').setAttribute('aria-pressed', String(on));
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const stroke = document.createElementNS(icon.namespaceURI, 'path');
  stroke.setAttribute(
    'd',
    on ? 'M3 9H9V3M15 3V9H21M21 15H15V21M9 21V15H3' : 'M9 3H3V9M15 3H21V9M21 15V21H15M3 15V21H9'
  );
  icon.append(stroke);
  $('focus').replaceChildren(icon);
  $('focus').setAttribute('aria-label', on ? '退出全畫面' : '純歌詞模式');
  $('focus').title = on ? '退出全畫面' : '純歌詞模式';
  if (active >= 0) {
    lines[active]?.el.classList.remove('active');
    active = -1;
    update();
  }
}
setFocus(false);
$('focus').onclick = () => setFocus(!focusMode);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && focusMode && !$('library').open) setFocus(false);
});
const prefs = readLocal(prefKey, {});
if (typeof prefs.furigana === 'boolean') ui.furigana.checked = prefs.furigana;
if (typeof prefs.follow === 'boolean') ui.follow.checked = prefs.follow;
if (Number.isFinite(prefs.font)) ui['font-size'].value = clamp(prefs.font, 18, 42);
for (const id of ['furigana', 'follow', 'font-size']) {
  const ev = id === 'font-size' ? 'input' : 'change';
  ui[id].dispatchEvent(new Event(ev));
  ui[id].addEventListener(ev, () => {
    try {
      localStorage.setItem(
        prefKey,
        JSON.stringify({
          furigana: ui.furigana.checked,
          follow: ui.follow.checked,
          font: Number(ui['font-size'].value),
        })
      );
    } catch {}
  });
}
let coverId = '';
function refreshCover() {
  const id = syncLocked() ? lookupVideoId(remote) : '';
  if (id === coverId) return;
  coverId = id;
  const c = document.querySelector('.cover');
  c.replaceChildren();
  document.documentElement.style.removeProperty('--art-hue');
  if (!id) {
    c.textContent = '♫';
    return;
  }
  const img = new Image();
  img.alt = '影片封面';
  img.referrerPolicy = 'no-referrer';
  img.onload = () => {
    if (coverId !== id) return;
    const sampler = new Image();
    sampler.crossOrigin = 'anonymous';
    sampler.onload = () => {
      if (coverId !== id) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(sampler, 0, 0, 16, 16);
        const pixels = ctx.getImageData(0, 0, 16, 16).data;
        let sx = 0,
          sy = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]],
            mx = Math.max(r, g, b),
            mn = Math.min(r, g, b),
            d = mx - mn;
          if (d < 35 || mx < 45) continue;
          const h =
            ((mx === r ? (g - b) / d : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * Math.PI) / 3;
          sx += Math.cos(h) * d;
          sy += Math.sin(h) * d;
        }
        if (Math.hypot(sx, sy) > 100) {
          document.documentElement.style.setProperty(
            '--art-hue',
            String(((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360)
          );
        }
      } catch {}
    };
    sampler.src = img.src;
  };
  img.onerror = () => {
    if (coverId === id) c.textContent = '♫';
  };
  img.src = 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg';
  c.append(img);
}
function updateLibraryTranslation() {
  const k = currentItem();
  if (k && library[k] && anyTranslation() && !library[k].translated) {
    library[k].translated = true;
    persistLibrary();
  }
}
auto.addEventListener('change', refreshCover);
setInterval(refreshCover, 3000);
// The timestamp editor captures the player clock, not the old lyric profile.
function tapClock() {
  if (syncLocked()) {
    return Math.max(
      0,
      remote.position +
        (remote.playing && !remote.ad
          ? Math.max(0, Math.min(3, (Date.now() - remote.observedAt) / 1000)) * (remote.speed || 1)
          : 0)
    );
  }
  return now();
}
function tapUI() {
  for (const id of ['tap-next', 'tap-undo', 'tap-save', 'tap-cancel']) $(id).hidden = !tap;
  $('tap-start').hidden = !!tap;
  if (!tap) return;
  $('tap-next').disabled = tap.times.length >= tap.rows.length;
  $('tap-save').disabled = tap.times.length !== tap.rows.length;
  $('tap-undo').disabled = !tap.times.length;
  $('tap-note').textContent =
    tap.times.length === tap.rows.length
      ? '已全部記錄，請儲存。'
      : `${tap.times.length + 1}/${tap.rows.length} 下一句：${tap.rows[tap.times.length].text || '（間奏）'}`;
}
function cancelTap(note = '已取消，原時間軸未變更。') {
  tap = null;
  tapUI();
  $('tap-note').textContent = note;
}
$('tap-start').onclick = () => {
  if (!originalRecord || !lines.length) return ($('tap-note').textContent = '請先選歌。');
  if (!syncLocked() && !timed)
    return ($('tap-note').textContent = '純文字歌詞需連接播放器才能取得時間。');
  tap = { rows: lines.map((l) => ({ text: l.text })), times: [], g: generation, remote: syncLocked() };
  tapUI();
};
function markTap() {
  if (!tap || tap.g !== generation || tap.times.length >= tap.rows.length) return;
  if (tap.remote && !syncLocked()) return ($('tap-note').textContent = '同步中斷，請重新連線再記錄。');
  if (syncLocked() && remote.ad) return ($('tap-note').textContent = '廣告期間不能記錄。');
  const t = Math.round(tapClock() * 100) / 100;
  if (tap.times.length && t < tap.times.at(-1))
    return ($('tap-note').textContent = '時間不能倒退，可先按上一步。');
  tap.times.push(t);
  tapUI();
}
$('tap-next').onclick = markTap;
$('tap-undo').onclick = () => {
  tap?.times.pop();
  tapUI();
};
$('tap-cancel').onclick = () => cancelTap();
document.addEventListener('keydown', (e) => {
  if (
    tap &&
    e.code === 'Space' &&
    !e.repeat &&
    !['INPUT', 'TEXTAREA', 'BUTTON', 'SELECT', 'SUMMARY'].includes(document.activeElement?.tagName) &&
    !document.activeElement?.isContentEditable
  ) {
    e.preventDefault();
    markTap();
  }
});
$('tap-save').onclick = () => {
  if (!tap || tap.times.length !== tap.rows.length) return;
  const lrc = formatLrc(tap.rows.map((r, i) => ({ ...r, t: tap.times[i] })));
  if (!validTimeline(parseLyrics(lrc), syncLocked() ? remote.duration : duration)) {
    $('tap-note').textContent = '時間重複、過短或超出曲長，請按上一步修正。';
    return;
  }
  const profile = {
    name: versionName || (syncLocked() ? versionFor(remote) : '自訂逐句時間軸'),
    rate: 1,
    duration: syncLocked() ? remote.duration : duration,
    lrc,
    offset: 0,
  };
  const previous = tap;
  tap = null;
  tapUI();
  loadSong(originalRecord, profile);
  const ok = saveProfile();
  if (syncLocked()) applyRemote();
  if (!ok) {
    tap = { ...previous, g: generation };
    tapUI();
    $('tap-note').textContent = '儲存失敗，請先備份或釋出空間再試。';
    return;
  }
  $('tap-note').textContent = '逐句時間軸已儲存。';
};
// Whitelist only data prefixes, not Worker configuration, access tokens or session storage.
const allowedBackup = (k) =>
  k === libraryKey ||
  k === prefKey ||
  ['kotonoha.v6.mode', 'kotonoha.v109.theme', 'kotonoha.v3.auto', 'kotonoha.v110.shared'].includes(k) ||
  [
    originalPrefix,
    'kotonoha.v120.ruby.',
    'kotonoha.v1.translation.',
    'kotonoha.v2.version.',
    'kotonoha.v3.map.',
    'kotonoha.v6.kana.',
    'kotonoha.rc4.kana.',
    'kotonoha.rc6.reference.',
    'kotonoha.v103.reference.',
    'kotonoha.v105.reference.',
    aiCachePrefix,
  ].some((p) => k.startsWith(p));
$('backup-export').onclick = () => {
  const data = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && allowedBackup(k)) data[k] = localStorage.getItem(k);
  }
  data[libraryKey] = JSON.stringify(library);
  const url = URL.createObjectURL(
    new Blob([JSON.stringify({ format: 'kotonoha-backup-v1', data }, null, 2)], {
      type: 'application/json',
    })
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'kotonoha-backup.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  $('backup-status').textContent =
    '已要求下載；不包含 API 密碼。Android WebView 若無法下載請在電腦備份。';
};
const isObject = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
function validLibraryRecord(r) {
  return (
    isObject(r) &&
    typeof r.trackName === 'string' &&
    (!r.artistName || typeof r.artistName === 'string') &&
    (!r.translations ||
      (Array.isArray(r.translations) && r.translations.every((x) => typeof x === 'string'))) &&
    ['syncedLyrics', 'plainLyrics'].some((k) => typeof r[k] === 'string' && r[k].trim())
  );
}
function validLibrary(x) {
  return isObject(x) && Object.values(x).every((e) => isObject(e) && validLibraryRecord(e.record));
}
function validateStoredField(k, x) {
  if (k === 'kotonoha.v6.mode') return ['auto', 'cache', 'off'].includes(x);
  if (k === 'kotonoha.v109.theme')
    return ['auto', 'violet', 'blue', 'mint', 'gray', 'amber', 'pink'].includes(x);
  if (k === 'kotonoha.v3.auto' || k === 'kotonoha.v110.shared') return ['on', 'off'].includes(x);
  const value = JSON.parse(x);
  if (k === prefKey) return isObject(value);
  if (k.startsWith('kotonoha.v3.map.'))
    return validLibraryRecord(value?.record) && (!value.profile || typeof value.profile === 'string');
  if (k.startsWith('kotonoha.v2.version.'))
    return (
      isObject(value) &&
      Number.isFinite(value.rate) &&
      Number.isFinite(value.offset) &&
      Number.isFinite(value.duration) &&
      typeof value.lrc === 'string' &&
      typeof value.name === 'string'
    );
  if (
    k.startsWith(aiCachePrefix) ||
    k.startsWith('kotonoha.v1.translation.') ||
    k.startsWith(originalPrefix)
  )
    return Array.isArray(value) && value.every((t) => typeof t === 'string');
  if (k.includes('.reference.')) {
    const rows = Array.isArray(value) ? value : value?.map;
    return (
      Array.isArray(rows) &&
      rows.every(
        (a) =>
          Array.isArray(a) &&
          typeof a[0] === 'string' &&
          Array.isArray(a[1]) &&
          a[1].every(
            (s) => Number.isInteger(s?.start) && Number.isInteger(s.end) && typeof s.reading === 'string'
          )
      )
    );
  }
  return (
    Array.isArray(value) &&
    value.every((t) => typeof t?.surface_form === 'string' && typeof t.reading === 'string')
  );
}
function mergeBackup(data, store = localStorage) {
  const writes = new Map();
  let next = library;
  for (const [k, x] of Object.entries(data)) {
    if (!allowedBackup(k)) continue;
    if (typeof x !== 'string') throw Error('備份欄位格式錯誤');
    if (k === libraryKey) {
      const entries = JSON.parse(x);
      if (!validLibrary(entries)) throw Error('歌曲庫資料不完整');
      next = { ...library, ...entries };
      writes.set(k, JSON.stringify(next));
    } else {
      if (!validateStoredField(k, x)) throw Error('備份資料不完整或格式錯誤');
      writes.set(k, x);
    }
  }
  if (!writes.size) throw Error('沒有可匯入的資料');
  if (!confirm('合併備份？同名資料會以備份覆蓋，不包含連線密碼。')) return null;
  if (
    writes.get('kotonoha.v6.mode') === 'auto' &&
    readerMode !== 'auto' &&
    !confirm('備份有開啟自動 AI，重新整理後可能使用額度。要一併啟用嗎？取消會保留本機模式。')
  )
    writes.delete('kotonoha.v6.mode');
  if (
    writes.get('kotonoha.v110.shared') === 'on' &&
    store.getItem('kotonoha.v110.shared') !== 'on' &&
    !confirm('備份有啟用私人歌詞上傳。要在重新整理後啟用嗎？取消會保留本機設定。')
  )
    writes.delete('kotonoha.v110.shared');
  // localStorage has no transactions. Roll back synchronous write failures in reverse order.
  const prior = new Map([...writes.keys()].map((k) => [k, store.getItem(k)])),
    done = [];
  try {
    for (const [k, x] of writes) {
      store.setItem(k, x);
      done.push(k);
    }
  } catch (e) {
    let complete = true;
    for (const k of done.reverse()) {
      try {
        const old = prior.get(k);
        if (old === null) store.removeItem(k);
        else store.setItem(k, old);
      } catch {
        complete = false;
      }
    }
    throw Error(complete ? '寫入失敗，已復原本次變更。' : '未能完整復原，請保留備份並確認可用空間。');
  }
  library = next;
  aiState.memory.clear();
  syncCache.clear();
  refCache.clear();
  renderLibrary();
  paintFavorite();
  return writes.size;
}
$('backup-import').onchange = async (e) => {
  const input = e.target;
  try {
    const f = input.files[0];
    if (!f) return;
    if (f.size > 32 * 1024 * 1024) throw Error('備份過大');
    const v = JSON.parse(await f.text());
    if (v.format !== 'kotonoha-backup-v1' || !isObject(v.data)) throw Error('備份格式不符');
    const n = mergeBackup(v.data);
    $('backup-status').textContent =
      n === null ? '已取消。' : '已匯入 ' + n + ' 筆，歌曲庫已更新。重新整理後套用其餘設定。';
  } catch (err) {
    $('backup-status').textContent = '匯入中止：' + err.message;
  } finally {
    input.value = '';
  }
};
window.addEventListener('storage', (e) => {
  if (e.key === libraryKey && e.newValue) {
    try {
      const next = JSON.parse(e.newValue);
      if (validLibrary(next)) {
        library = next;
        paintFavorite();
        if ($('library').open) renderLibrary();
      }
    } catch {}
  }
  if (e.key?.startsWith(aiCachePrefix)) aiState.memory.delete(e.key.slice(aiCachePrefix.length));
});
paintFavorite();
refreshCover();
