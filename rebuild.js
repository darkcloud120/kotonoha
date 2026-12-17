'use strict';
// Treat a stored, untimed instrumental label as a possible provider mistake.
// Never rewrite the identity of a song that the actual player calls instrumental.
function rebuildSource(old, player, wasTimed) {
  if (player) return { ...player };
  let title = String(old.trackName || '');
  if (!wasTimed) {
    const clean = title
      .normalize('NFKC')
      .replace(/\s*\(\s*(?:instrumental|off\s*vocal)\s*\)\s*$/iu, '')
      .trim();
    if (clean) title = clean;
  }
  return { title, artist: old.artistName || '', duration: Number(old.duration) || 0 };
}

async function waitForReadings(job) {
  // Retrying the dictionary or importing a reference may replace a task.
  while (window.kotoRebuildActive === job) {
    const d = dictionaryTask,
      r = referenceTask;
    const done = await Promise.allSettled([d, r]);
    if (d === dictionaryTask && r === referenceTask)
      return done.map((t) => t.status === 'fulfilled' && t.value !== false);
  }
  return [false, false];
}

$('rebuild-song').onclick = async () => {
  const old = song,
    oldItem = currentItem(),
    g = generation,
    sg = searchGeneration,
    rg = syncRequest,
    k = remoteKey;
  const fromPlayer = syncLocked() && loadedKey === k && !!k;
  const btn = $('rebuild-song'),
    status = $('rebuild-status');
  if (!old || old.demo || !lyricTexts().length) return readerNote('請先選一首歌。');
  if (window.kotoRebuildActive) return;
  if (aiState.inflight.size) return readerNote('正在翻譯，請等翻譯完成後再重製。');
  if (
    !confirm(
      '完整重製這首歌？\n重新搜尋曲庫，優先選用相符的同步版，再重新比對和標註假名。\n保留手動修正、舊配對與既有翻譯，不會呼叫 AI 翻譯。'
    )
  )
    return;

  const wasTimed = timed,
    source = rebuildSource(old, fromPlayer ? remote : null, wasTimed),
    queries = queriesFor(source);
  const job = { controller: new AbortController(), records: [], installing: null };
  window.kotoRebuildActive = job;
  const active = () => window.kotoRebuildActive === job;
  const current = () =>
    active() &&
    g === generation &&
    sg === searchGeneration &&
    rg === syncRequest &&
    (!fromPlayer || (syncLocked() && remoteKey === k && !remote.ad));
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  readerEpoch++;
  clearTimeout(aiState.timer);
  rebuildNoAI = g;
  const previousText = lyricTexts(),
    favorite = !!library[oldItem]?.favorite;
  let installed = false;
  try {
    const note = (m) => {
      if (current()) status.textContent = '1/3 · ' + m;
    };
    note('重新搜尋歌詞…');
    const { records, errors } = await searchSources(source, queries, job.controller.signal, note, {
      allowSaved: false,
    });
    if (!current()) {
      if (active()) status.textContent = '播放狀態已變更，已停止本次重製。';
      return;
    }
    job.records = records;
    resultsList(records);
    offerAlternateTitles([]);
    const choice = displayChoice(records, source, queries);
    const record = choice?.record;
    const incomingTimed = !!record && hasTimedLyrics(record);
    const rows = record ? parseLyrics(record.syncedLyrics || record.plainLyrics || '') : [];
    const same =
      JSON.stringify(rows.map((x) => x.text).filter(Boolean)) === JSON.stringify(previousText);
    const preserve =
      !record ||
      !rows.some((l) => l.text) ||
      (wasTimed && !incomingTimed) ||
      (choice.provisional && scoreRecord(record, source, queries).conflict);
    const savedMapping = fromPlayer && getMapping(k)?.record;
    const draft = ui['translation-text'].value;
    const values = lines.filter((l) => l.text).map((l) => l.zh?.textContent || '');
    const unsaved = draft !== values.join('\n') && draft.trim();
    if (preserve) {
      status.textContent = '2/3 · 保留目前歌詞，重新比對讀音…';
      startSongReadings(true, records);
    } else {
      const changedEdition = differentEdition(old.trackName, record.trackName);
      if (!same || choice.provisional || changedEdition) {
        const reason = [
          !same ? '歌詞原文或分行不同' : '',
          choice.provisional ? '配對仍不確定' : '',
          changedEdition ? '版本標記不同' : '',
        ]
          .filter(Boolean)
          .join('、');
        const label = [
          record.trackName,
          record.artistName,
          sourceName(record),
          incomingTimed ? '有同步' : '純文字',
        ]
          .filter(Boolean)
          .join(' · ');
        if (unsaved) {
          status.textContent = '有尚未儲存的翻譯草稿，請先儲存再更換歌詞。';
          return;
        }
        if (
          !confirm(
            label + '\n' + reason + '。要載入這份歌詞嗎？\n舊紀錄仍保留，原文不同時不會套用舊翻譯。'
          )
        ) {
          status.textContent = '已取消，保留目前版本。';
          return;
        }
      }
      if (!current()) return;
      status.textContent =
        '2/3 · ' + (incomingTimed ? '已選同步版' : '未找到相符的同步版，使用純文字') + '，重新標註假名…';
      const profile = { name: versionName, rate, duration: versionDuration, lrc: customLrc, offset };
      const keepProfile =
        same &&
        compatibleProfile(profile, record) &&
        (!profile.lrc ||
          validTimeline(parseLyrics(profile.lrc), profile.duration || Number(record.duration) || 0));
      key(true);
      job.installing = record;
      if (fromPlayer) {
        const next = keepProfile
          ? { ...profile, name: profile.name || versionFor(remote) }
          : { name: versionFor(remote), rate: 1, duration: 0, lrc: '', offset: 0 };
        activateRecord(record, false, next);
        // A manual mapping always remains the authority on the next play.
        if (!savedMapping && chooseAutoRecord([record], source, queries, { strict: true })) {
          syncCache.set(k, record);
          writeAutoCache(k, record, source, queries);
        }
      } else {
        originalRecord = record;
        loadSong(record, keepProfile ? profile : null);
      }
      job.installing = null;
      installed = true;
      rebuildNoAI = generation;
      if (same && JSON.stringify(lyricTexts()) === JSON.stringify(previousText)) {
        if (values.some((t) => t.trim()) && !anyTranslation()) applyAI(values);
        if (unsaved) ui['translation-text'].value = draft;
      }
      const item = currentItem();
      if (item && library[item]) {
        library[item].favorite = !!(favorite || library[item].favorite);
        library[item].translated = anyTranslation() || library[item].translated;
        persistLibrary();
        paintFavorite();
      }
    }
    const loaded = generation;
    status.textContent = '3/3 · ' + (preserve ? '保留原版，' : '') + '等待字典與曲庫讀音比對…';
    const [dictionaryOK, referenceOK] = await waitForReadings(job);
    if (!active() || loaded !== generation) return;
    const count = lines.filter((l) => l.t !== null && l.text).length;
    const edited = lines.filter((l) =>
      l.jp.querySelector('ruby[data-source="手動修正"], ruby[data-source="自訂參考"]')
    ).length;
    const details = [
      preserve ? '未找到更合適的版本，保留原歌詞' : '已重製',
      timed ? '同步 ' + count + ' 行' : '純文字',
      sourceName(song),
      dictionaryOK ? '假名已重算' : '字典未完成，請重試',
      edited ? '含手動 ' + edited + ' 行' : '',
      !referenceOK || errors.length ? '部分來源無回應' : '',
      savedMapping && installed ? '舊配對保留，點選候選可更新' : '',
      '未呼叫 AI 翻譯',
    ].filter(Boolean);
    status.textContent = details.join(' · ');
    ui['search-status'].textContent = records.length
      ? '重新搜尋找到 ' + records.length + ' 筆候選。'
      : '未找到新歌詞。';
  } catch (e) {
    if (active()) status.textContent = '重製未完成，' + e.message;
  } finally {
    job.controller.abort();
    if (active()) {
      window.kotoRebuildActive = null;
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      if (installed) readerTrack();
    }
  }
};
