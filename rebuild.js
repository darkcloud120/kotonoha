'use strict';
// Rebuild never starts a paid translation, regardless of the reader mode.
$('rebuild-song').onclick = async () => {
  const old = song,
    oldItem = currentItem(),
    g = generation,
    sg = searchGeneration,
    rg = syncRequest,
    remoteAtStart = syncLocked(),
    k = remoteKey;
  if (!old || old.demo || old._provisional || !lyricTexts().length)
    return readerNote('請先載入並確認要重製的歌曲。');
  if (window.kotoRebuildActive) return;
  if (aiState.inflight.size) return readerNote('目前正在翻譯，請完成後再重製。');
  if (
    !confirm(
      '重新搜尋這首歌、更新假名及歌曲庫？不會呼叫 AI 翻譯；既有翻譯、手動讀音及相容時間軸會保留。'
    )
  )
    return;
  const source = remoteAtStart
    ? { ...remote }
    : { title: old.trackName, artist: old.artistName, duration: Number(old.duration) || 0 };
  const queries = queriesFor(source),
    controller = new AbortController(),
    btn = $('rebuild-song');
  btn.disabled = true;
  window.kotoRebuildActive = true;
  readerEpoch++;
  clearTimeout(aiState.timer);
  rebuildNoAI = g;
  const valid = () =>
    generation === g &&
    searchGeneration === sg &&
    syncRequest === rg &&
    (!remoteAtStart || (syncLocked() && remoteKey === k));
  const oldText = lyricTexts(),
    oldValues = lines.filter((l) => l.text).map((l) => l.zh?.textContent || ''),
    oldProfile = { name: versionName, rate, duration: versionDuration, lrc: customLrc, offset };
  let completedGen = null;
  try {
    readerNote('重製：重新搜尋歌詞…');
    const { records } = await searchSources(
      source,
      queries,
      controller.signal,
      (m) => {
        if (valid()) readerNote('重製：' + m);
      },
      { allowSaved: false }
    );
    if (!valid()) return;
    resultsList(records);
    const choice = displayChoice(records, source, queries);
    const record = choice?.record;
    if (!record) {
      readerNote('未找到新歌詞；舊資料保留。');
      return;
    }
    const rows = parseLyrics(record.syncedLyrics || record.plainLyrics || '');
    const same = JSON.stringify(rows.map((x) => x.text).filter(Boolean)) === JSON.stringify(oldText);
    if (!rows.some((l) => l.text)) {
      readerNote('新歌詞為空；舊資料保留。');
      return;
    }
    if (
      !same &&
      !confirm(
        `新候選：${record.trackName} / ${record.artistName || '未知歌手'}。原文不同，確定使用？舊版歌詞、翻譯和自訂時間軸仍會保留在舊紀錄中。`
      )
    ) {
      readerNote('已取消；保留舊資料。');
      return;
    }
    if (
      same &&
      choice.provisional &&
      !confirm(
        `新候選：${record.trackName} / ${record.artistName || '未知歌手'}。原文相同但配對不確定，確定使用？`
      )
    )
      return;
    if (!valid()) return;
    const wasFavorite = !!library[oldItem]?.favorite;
    key(true);
    const refId = JSON.stringify([refKey(record), rows.map((l) => l.text)]);
    refCache.delete(refId);
    try {
      localStorage.removeItem(autoRefPrefix + refId);
    } catch {}
    if (remoteAtStart) {
      const name = same
        ? oldProfile.name || versionFor(remote)
        : versionFor(remote) + ' · 重製 ' + Date.now();
      putMapping(k, { record, profile: name });
      syncCache.set(k, record);
      writeAutoCache(k, record, source, queries);
      activateRecord(record);
      if (
        same &&
        (oldProfile.lrc !== customLrc || oldProfile.offset !== offset || oldProfile.rate !== rate)
      ) {
        loadSong(record, { ...oldProfile, name });
        applyRemote();
        saveProfile();
      }
    } else {
      loadSong(record, same ? oldProfile : null);
      if (same && oldProfile.name) saveProfile();
    }
    rebuildNoAI = generation;
    completedGen = generation;
    if (JSON.stringify(lyricTexts()) === JSON.stringify(oldText) && oldValues.some((x) => x.trim())) {
      applyAI(oldValues);
    } else if (!same && old.id != null && old.id === record.id) {
      const exactCache = readAITranslation(lyricTexts());
      ui['translation-text'].value = exactCache.join('\n');
      setTranslations(exactCache);
    }
    const item = currentItem();
    if (item && library[item]) {
      library[item].favorite = wasFavorite || library[item].favorite;
      library[item].translated = anyTranslation();
      persistLibrary();
      paintFavorite();
    }
    readerNote('重製完成：歌詞已更新，讀音背景補查中；未呼叫 AI 翻譯。');
  } catch (e) {
    if (valid()) readerNote('重製失敗：' + e.message + '；舊資料未主動刪除。');
    else if (song === old) readerNote('重製未完成。');
  } finally {
    controller.abort();
    window.kotoRebuildActive = false;
    btn.disabled = false;
    if (completedGen === generation) {
      readerTrack();
    } else if (generation !== g) {
      readerTrack();
    }
  }
};
