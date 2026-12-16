'use strict';
// Optional private cache, independent of translation mode. Never calls the paid endpoint.
const sharedToggle = $('shared-library-enabled'),
  sharedStatus = $('shared-library-status'),
  sharedUpload = $('shared-library-upload');
const sharedPref = 'kotonoha.v110.shared';
try {
  sharedToggle.checked = localStorage.getItem(sharedPref) === 'on';
} catch {}
sharedToggle.onchange = () => {
  if (
    sharedToggle.checked &&
    !confirm(
      '啟用私人歌詞快取？只將你有權保存的已確認歌詞、歌曲資訊及原始時間軸傳至你的私人 Worker，並供同一密碼的裝置查詢。'
    )
  )
    sharedToggle.checked = false;
  try {
    localStorage.setItem(sharedPref, sharedToggle.checked ? 'on' : 'off');
  } catch {}
  sharedStatus.textContent = sharedToggle.checked
    ? '已啟用；兩台裝置都需設定同一 Worker。'
    : '已停用本機查詢與上傳（不刪除已同步的雲端資料）。';
};
function cleanSharedRecord(r) {
  if (
    !r ||
    r.demo ||
    r._provisional ||
    r._searchPlaceholder ||
    typeof r.trackName !== 'string' ||
    !r.trackName.trim()
  )
    return null;
  const o = {
    trackName: r.trackName.slice(0, 500),
    artistName: String(r.artistName || '').slice(0, 500),
    albumName: String(r.albumName || '').slice(0, 500),
    source: String(sourceName(r)).slice(0, 100),
    duration: Math.max(0, Math.min(7200, Number(r.duration) || 0)),
    plainLyrics: typeof r.plainLyrics === 'string' ? r.plainLyrics : '',
    syncedLyrics: typeof r.syncedLyrics === 'string' ? r.syncedLyrics : '',
  };
  if (typeof r.id === 'number' || typeof r.id === 'string') o.id = r.id;
  if (
    o.plainLyrics.length + o.syncedLyrics.length > 22000 ||
    (!o.plainLyrics.trim() && !o.syncedLyrics.trim())
  )
    return null;
  return o;
}
function sharedKeys(q) {
  return [...new Set(q.map(titleKey).filter((x) => x && x.length <= 250))].slice(0, 3);
}
function localSongCandidates(s, q) {
  const keys = sharedKeys(q);
  return Object.values(library)
    .filter((e) => keys.includes(titleKey(e?.record?.trackName)))
    .sort(
      (a, b) =>
        Number(artistMatches(b.record.artistName, s.artist)) -
          Number(artistMatches(a.record.artistName, s.artist)) || b.last - a.last
    )
    .slice(0, 15)
    .map((e) => cleanSharedRecord(e.record))
    .filter(Boolean)
    .map((r) => ({ ...r, _localLibrary: true }));
}
function sharedSongTask(s, q) {
  const c = aiState.config,
    keys = sharedKeys(q);
  if (!sharedToggle.checked || !c || !keys.length) return null;
  return {
    name: '私人歌詞快取',
    run: (signal) => cloudCall(c, '/song-cache', { action: 'get', keys }, 2200, signal),
    convert: (v) =>
      (Array.isArray(v?.records) ? v.records : [])
        .map(cleanSharedRecord)
        .filter((r) => r && keys.includes(titleKey(r.trackName)))
        .map((r) => ({ ...r, _sharedCache: true })),
  };
}
const sharedSent = new Set();
let sharedQueue = Promise.resolve();
function publishShared(r, c, force = false) {
  const record = cleanSharedRecord(r),
    key = record && titleKey(record.trackName);
  if (!key || key.length > 250 || !c) return Promise.resolve(false);
  const sig = c.url + '\n' + JSON.stringify(record);
  if (!force && sharedSent.has(sig)) return Promise.resolve(true);
  const task = async () => {
    if (!sharedToggle.checked || aiState.config !== c || (!force && sharedSent.has(sig))) return false;
    await cloudCall(c, '/song-cache', { action: 'put', key, record }, 10000);
    sharedSent.add(sig);
    if (sharedSent.size > 300) sharedSent.delete(sharedSent.values().next().value);
    return true;
  };
  const next = sharedQueue.then(task);
  sharedQueue = next.catch(() => {});
  return next;
}
function shareCurrentSong() {
  if (
    !sharedToggle.checked ||
    !aiState.config ||
    !song ||
    song._sharedCache ||
    song._localLibrary ||
    window.kotoRebuildActive
  )
    return;
  publishShared(song, aiState.config).catch(() => {
    sharedStatus.textContent = '自動同步未完成，請檢查連線或歌曲大小。本機歌曲仍保留。';
  });
}
sharedUpload.onclick = async () => {
  const c = aiState.config;
  if (!c) {
    sharedStatus.textContent = '請先儲存私人 Worker 網址與密碼。';
    return;
  }
  if (!sharedToggle.checked) {
    sharedStatus.textContent = '請先勾選私人跨裝置歌詞快取。';
    return;
  }
  if (!confirm('將此裝置歌曲庫中已確認且有權保存的歌詞與時間軸同步到私人 Worker？不呼叫 AI。')) return;
  sharedUpload.disabled = true;
  try {
    const cap = await capability(c);
    if (!cap?.checks?.songCache) throw Error('尚未部署支援歌詞快取的新版 Worker，或未綁定 KV。');
    const records = Object.values(library)
      .sort((a, b) => b.last - a.last)
      .map((e) => cleanSharedRecord(e.record))
      .filter(Boolean);
    let ok = 0,
      failed = 0;
    for (const r of records) {
      if (!sharedToggle.checked || aiState.config !== c) break;
      try {
        if (await publishShared(r, c, true)) ok++;
        else failed++;
      } catch {
        failed++;
      }
      sharedStatus.textContent = `已同步 ${ok}/${records.length} 首，失敗 ${failed} 首。`;
    }
    sharedStatus.textContent = `同步結束：成功 ${ok} 首，失敗 ${failed} 首，歌曲庫共 ${records.length} 筆；未呼叫 AI。`;
  } catch (e) {
    sharedStatus.textContent = e.message;
  } finally {
    sharedUpload.disabled = false;
  }
};
