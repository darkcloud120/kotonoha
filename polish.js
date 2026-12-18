'use strict';
// Reader controls and private cloud cache. Never send paid requests in off/cache modes.
let readerMode = 'cache',
  readerEpoch = 0,
  editingKana = false,
  rebuildNoAI = -1;
try {
  const v = localStorage.getItem('kotonoha.v6.mode');
  if (['off', 'cache', 'auto'].includes(v)) readerMode = v;
} catch {}
// An imported preference alone cannot authorize paid requests.
if (readerMode === 'auto' && !aiState.config?.auto) readerMode = 'cache';
const readerNote = (m) => {
  $('reader-status').textContent = m;
};
const capabilities = new Map(),
  cloudKnown = new Set();
const cloudKey = (c, s) => c.url + '\n' + s;
function markCloud(c, s) {
  cloudKnown.add(cloudKey(c, s));
}
async function cloudJSON(url, options, ms, signal) {
  const controller = new AbortController(),
    abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, ms);
  try {
    const r = await fetch(url, { ...options, signal: controller.signal });
    if (!/json/i.test(r.headers.get('content-type') || ''))
      throw Error('Worker 回傳非 JSON，請檢查後端網址');
    const v = await r.json();
    if (!r.ok) throw Error(v.error || 'HTTP ' + r.status);
    return v;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
async function capability(c) {
  const k = c.url;
  if (!capabilities.has(k)) {
    const promise = cloudJSON(c.url, { redirect: 'error' }, 12000)
      .then((v) => (v.service === 'Kotonoha AI' && v.version === '0.6.0' ? v : null))
      .catch(() => null);
    capabilities.set(k, promise);
    setTimeout(() => capabilities.delete(k), 60000);
  }
  return capabilities.get(k);
}
async function cloudCall(c, path, body, ms = 90000, signal) {
  return cloudJSON(
    new URL(path, c.url),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.token },
      body: JSON.stringify(body),
      redirect: 'error',
    },
    ms,
    signal
  );
}
function paintMode() {
  const guest = !aiState.config;
  $('quick-translate').textContent = guest ? '查共用翻譯' : '翻譯這首';
  const automatic = document.querySelector('[data-mode="auto"]');
  automatic.hidden = guest;
  automatic.parentNode.classList.toggle('guest-modes', guest);
  $('retranslate').hidden = guest;
  for (const b of document.querySelectorAll('[data-mode]'))
    b.setAttribute('aria-pressed', String(b.dataset.mode === readerMode));
  $('mode-hint').textContent = {
    off: '不顯示・不呼叫 AI',
    cache: aiState.config ? '只讀快取，不扣 AI 額度' : '訪客可直接讀取共用翻譯，不用密碼',
    auto: aiState.config ? '新歌曲可能使用 API 額度' : '訪客只讀共用翻譯',
  }[readerMode];
  ui.translation.checked = readerMode !== 'off';
  ui.translation.dispatchEvent(new Event('change'));
  $('ai-auto').checked = readerMode === 'auto';
  if (aiState.config) aiState.config.auto = readerMode === 'auto';
  try {
    localStorage.setItem('kotonoha.v6.mode', readerMode);
    const old = JSON.parse(localStorage.getItem(aiRememberKey) || 'null');
    if (old) {
      old.auto = readerMode === 'auto';
      localStorage.setItem(aiRememberKey, JSON.stringify(old));
    }
  } catch {}
}
function changeMode(mode) {
  if (mode === 'auto' && !aiState.config) {
    readerMode = 'cache';
    paintMode();
    readerTrack();
    return;
  }
  if (
    mode === 'auto' &&
    readerMode !== 'auto' &&
    !confirm('允許未翻譯歌曲自動呼叫 AI？會使用 API 額度。已有快取優先使用。')
  )
    return;
  readerMode = mode;
  if (mode === 'auto') rebuildNoAI = -1;
  paintMode();
  readerTrack();
}
for (const b of document.querySelectorAll('[data-mode]')) b.onclick = () => changeMode(b.dataset.mode);
async function readPublicTranslation(source) {
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(aiSignature(source))))
  )
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');
  return cloudJSON(
    new URL('/public-translation', KOTO_PUBLIC_WORKER),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hash }),
      credentials: 'omit',
      redirect: 'error',
    },
    4500
  );
}
async function readerTrack() {
  const epoch = ++readerEpoch;
  clearTimeout(aiState.timer);
  if (window.kotoRebuildActive) return;
  if (song?._provisional) {
    readerNote('暫時候選：確認歌曲後才會自動翻譯。');
    return;
  }
  const source = lyricTexts(),
    sig = aiSignature(source),
    c = aiState.config;
  const valid = () =>
    epoch === readerEpoch && currentSignature() === sig && readerMode !== 'off' && aiState.config === c;
  if (readerMode === 'off') {
    readerNote('中文已關閉；不再發起新的翻譯請求。');
    return;
  }
  if (!source.length || !song || song.demo) {
    readerNote('');
    return;
  }
  if (anyTranslation()) readerNote('已有翻譯');
  else readerNote('尚未翻譯');
  if (!c) {
    if (anyTranslation()) return;
    const draft = ui['translation-text'].value;
    readerNote('搜尋已有的共用翻譯…');
    try {
      const hit = await readPublicTranslation(source);
      if (!valid() || aiState.config) return;
      if (aiValid(hit.translations, source)) {
        if (!anyTranslation() && ui['translation-text'].value === draft && !draft) {
          showAIValues(hit.translations);
          readerNote('已讀取共用翻譯・未呼叫 AI');
        }
      } else if (!anyTranslation()) readerNote('尚無共用翻譯；訪客不會呼叫 AI。');
    } catch {
      if (valid() && !aiState.config && !anyTranslation())
        readerNote('共用翻譯暫時無法取得；仍可閱讀日文歌詞。');
    }
    return;
  }
  const cap = await capability(c);
  if (!valid()) return;
  if (!cap || cap.ready !== true) {
    readerNote('無法確認雲端狀態；暫停自動翻譯，可重新搜尋或手動翻譯。');
    return;
  }
  if (cap?.checks?.cache) {
    try {
      const cached = readAITranslation(source),
        oldSaved = readTranslations(),
        draft = ui['translation-text'].value;
      // Read before uploading. A cloud translation rebuilt on another device takes precedence
      // over an older automatic copy; do not overwrite independently edited manual translations.
      const hit = await cloudCall(c, '/cache', { action: 'get', lines: source });
      if (!valid()) return;
      if (hit?.translations !== null && !aiValid(hit?.translations, source))
        throw Error('雲端快取回應格式不完整');
      if (aiValid(hit.translations, source)) {
        const sameAI =
          aiValid(cached, source) &&
          JSON.stringify(oldSaved) === JSON.stringify(cached) &&
          draft === cached.join('\n') &&
          JSON.stringify(readTranslations()) === JSON.stringify(oldSaved);
        cacheAITranslation(source, hit.translations);
        markCloud(c, sig);
        if (ui['translation-text'].value === draft) {
          if (!anyTranslation() && !draft) showAIValues(hit.translations);
          else if (sameAI && JSON.stringify(hit.translations) !== JSON.stringify(cached))
            applyAI(hit.translations);
          else if (
            !oldSaved.some((x) => typeof x === 'string' && x.trim()) &&
            aiValid(cached, source) &&
            draft === cached.join('\n') &&
            JSON.stringify(hit.translations) !== JSON.stringify(cached)
          )
            showAIValues(hit.translations);
        }
        readerNote('已讀取雲端翻譯・未呼叫 AI');
        return;
      } else if (cached.length && !cloudKnown.has(cloudKey(c, sig))) {
        await cloudCall(c, '/cache', { action: 'put', lines: source, translations: cached });
        markCloud(c, sig);
        if (valid()) readerNote('已有翻譯・已同步雲端');
      }
    } catch (e) {
      if (valid()) readerNote('雲端同步失敗：' + e.message + '；自動翻譯暫停，可手動操作。');
      return;
    }
  } else if (valid()) {
    readerNote(
      anyTranslation() ? '本機已有翻譯；雲端尚未啟用' : '未確認雲端快取，已暫停自動翻譯。仍可手動翻譯。'
    );
    return;
  }
  if (valid() && rebuildNoAI === generation)
    readerNote(anyTranslation() ? '重製完成・保留已有翻譯・未呼叫 AI' : '重製完成・尚未翻譯・未呼叫 AI');
  if (
    valid() &&
    readerMode === 'auto' &&
    rebuildNoAI !== generation &&
    !anyTranslation() &&
    !aiState.failed.has(sig)
  ) {
    aiState.timer = setTimeout(() => {
      if (valid() && readerMode === 'auto' && rebuildNoAI !== generation && !anyTranslation())
        startAI(false);
    }, 1500);
  }
}
function scheduleCacheRefresh(config, sig, g) {
  // Read only, with a bounded number of attempts. No retry of a paid POST.
  const epoch = readerEpoch;
  const valid = () =>
    aiState.config === config &&
    readerEpoch === epoch &&
    generation === g &&
    readerMode !== 'off' &&
    currentSignature() === sig &&
    !anyTranslation() &&
    !ui['translation-text'].value;
  (async () => {
    for (const delay of [3000, 10000, 25000, 40000]) {
      await new Promise((r) => setTimeout(r, delay));
      if (!valid()) return;
      try {
        const source = lyricTexts();
        const hit = await cloudCall(config, '/cache', { action: 'get', lines: source }, 7000);
        if (!valid()) return;
        if (aiValid(hit.translations, source)) {
          cacheAITranslation(source, hit.translations);
          markCloud(config, sig);
          showAIValues(hit.translations);
          aiState.failed.delete(sig);
          aiCurrentStatus();
          readerNote('已取得另一個裝置的翻譯，未再次呼叫 AI。');
          return;
        }
      } catch {
        return;
      }
    }
  })();
}
function openAISettings() {
  if (typeof focusMode !== 'undefined' && focusMode) setFocus(false);
  const panel = $('ai-settings');
  panel.open = true;
  panel.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
const oldSave = $('ai-save').onclick;
$('ai-save').onclick = () => {
  capabilities.clear();
  oldSave();
  paintMode();
};
const oldDisconnect = $('ai-disconnect').onclick;
$('ai-disconnect').onclick = () => {
  oldDisconnect();
  readerMode = 'cache';
  paintMode();
  readerTrack();
};
$('quick-translate').onclick = () => {
  if (!song || !lyricTexts().length) return readerNote('請先載入歌詞');
  if (!aiState.config) {
    if (readerMode === 'off') {
      readerMode = 'cache';
      paintMode();
    }
    if (anyTranslation()) return readerNote('已顯示這首歌的翻譯。');
    return readerTrack();
  }
  if (readerMode === 'off') {
    if (!confirm('開啟中文並翻譯這首？可能使用 API 額度。')) return;
    readerMode = 'cache';
    paintMode();
  }
  if (anyTranslation()) {
    readerNote('已有翻譯；若想換模型，請按重新翻譯。');
    return;
  }
  startAI(true);
};
$('cloud-upload').onclick = async () => {
  const btn = $('cloud-upload'),
    c = aiState.config,
    st = $('cloud-status');
  if (!c) {
    st.textContent = '先啟用 AI 設定。';
    return;
  }
  if (!(await capability(c))?.checks?.cache) {
    st.textContent = '尚未設定雲端 KV 或 Worker 版本不符。';
    return;
  }
  if (
    aiState.config !== c ||
    !confirm(
      '將此瀏覽器既有的完整 AI 翻譯與原文同步到私人雲端？若已開放共用翻譯，訪客也能讀取符合的譯文。不呼叫 OpenAI。'
    )
  )
    return;
  btn.disabled = true;
  let entries = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(aiCachePrefix)) continue;
      try {
        const source = JSON.parse(k.slice(aiCachePrefix.length)),
          v = JSON.parse(localStorage.getItem(k));
        if (Array.isArray(source) && aiValid(v, source)) entries.push([source, v]);
      } catch {}
    }
    let n = 0,
      errors = 0;
    for (const [source, translations] of entries) {
      if (aiState.config !== c) {
        st.textContent = '連線已變更，已停止後續同步。';
        return;
      }
      try {
        await cloudCall(c, '/cache', { action: 'put', lines: source, translations });
        markCloud(c, aiSignature(source));
        n++;
      } catch {
        errors++;
      }
      st.textContent = `已同步 ${n}/${entries.length}，失敗 ${errors}`;
    }
    st.textContent = `完成：${n} 首，失敗 ${errors} 首；未呼叫 AI。`;
  } catch (e) {
    st.textContent = e.message;
  } finally {
    btn.disabled = false;
  }
};
// Per-line overrides: exact source fragments only, never modify lyrics.
const correctionPrefix = 'kotonoha.v6.kana.';
function validateRuby(text, tokens) {
  if (!Array.isArray(tokens)) return false;
  let pos = 0;
  for (const t of tokens) {
    if (
      typeof t?.surface_form !== 'string' ||
      !t.surface_form ||
      !kanji.test(t.surface_form) ||
      typeof t.reading !== 'string' ||
      !/^[ぁ-ゖー]+$/u.test(t.reading)
    )
      return false;
    const at = text.indexOf(t.surface_form, pos);
    if (at < 0 || kanji.test(text.slice(pos, at))) return false;
    pos = at + t.surface_form.length;
  }
  return !kanji.test(text.slice(pos));
}
// New readings live within a song, and within one occurrence for repeated lines.
// Read old v6 entries only as a fallback. [] masks a legacy value without erasing it.
function scopedRubyKey(text, line, version = versionName) {
  const n = line?.rubyOccurrence ?? 0;
  return (
    'kotonoha.v120.ruby.' +
    JSON.stringify([song?.trackName || '', song?.artistName || '', text, n, version || ''])
  );
}
function correctedTokens(text, line) {
  try {
    const scoped = localStorage.getItem(scopedRubyKey(text, line));
    const raw =
      scoped ??
      (versionName ? localStorage.getItem(scopedRubyKey(text, line, '')) : null) ??
      localStorage.getItem(correctionPrefix + text);
    if (!raw) return null;
    const t = JSON.parse(raw);
    return t.length && validateRuby(text, t) ? t : null;
  } catch {
    return null;
  }
}
const aiKanaPrefix = 'kotonoha.rc4.kana.';
function aiKanaKey(record, text) {
  return aiKanaPrefix + JSON.stringify([record?.trackName || '', record?.artistName || '', text]);
}
function aiCorrectedTokens(text) {
  try {
    const t = JSON.parse(localStorage.getItem(aiKanaKey(song, text)) || 'null');
    return validateRuby(text, t) ? t : null;
  } catch {
    return null;
  }
}
function saveAIReading(record, text, t) {
  if (!validateRuby(text, t)) return false;
  try {
    localStorage.setItem(aiKanaKey(record, text), JSON.stringify(t));
    return true;
  } catch {
    return false;
  }
}
function saveRuby(text, t, line) {
  if (t.length && !validateRuby(text, t)) return false;
  try {
    localStorage.setItem(
      scopedRubyKey(text, line),
      JSON.stringify(t.map((x) => ({ ...x, chosen120: true })))
    );
    return true;
  } catch {
    return false;
  }
}
$('restore-kana').onclick = () => {
  $('auto-kana-only').checked = false;
  $('auto-kana-only').onchange();
};
$('kana-edit').onclick = () => {
  if (!editingKana && $('auto-kana-only').checked) $('restore-kana').click();
  editingKana = !editingKana;
  ui.lyrics.classList.toggle('editing-kana', editingKana);
  $('kana-edit').textContent = editingKana ? '完成修正' : '修正假名';
  readerNote(
    editingKana ? '點選任一歌詞行，修改漢字與讀音（可補上未辨識讀音）。' : '假名修正已儲存於本機。'
  );
};
ui.lyrics.addEventListener(
  'click',
  (e) => {
    if (!editingKana) return;
    const el = e.target.closest('.line'),
      line = lines.find((l) => l.el === el);
    if (!line || line.credit || !kanji.test(line.text)) return;
    const text = displayLyric(line.text);
    e.preventDefault();
    e.stopImmediatePropagation();
    const existing = [...line.jp.querySelectorAll('ruby')]
      .map((r) => {
        const clone = r.cloneNode(true);
        const reading = clone.querySelector('rt')?.textContent || '';
        clone.querySelector('rt')?.remove();
        return clone.textContent + '=' + reading;
      })
      .join('\n');
    const v = prompt(
      '只修改目前版本的這一行（相同句子的第 ' +
        (line.rubyOccurrence + 1) +
        ' 次）。\n逐行輸入 漢字或詞=ひらがな，依原文順序，所有漢字都要涵蓋。例：世界=せかい\n留空可恢復字典讀音。\n原文：' +
        text,
      existing
    );
    if (v === null) return;
    if (!v.trim()) {
      if (!saveRuby(text, [], line)) return readerNote('無法儲存，請確認本機空間。');
      renderSourceLine(line, true);
      queueCenter();
      dictionaryTask = addReadings(generation);
      readerNote('已恢復本句的來源與字典讀音。');
      return;
    }
    const t = v.split(/\r?\n/).map((s) => {
      const i = s.indexOf('=');
      return { surface_form: s.slice(0, i).trim(), reading: hira(s.slice(i + 1).trim()) };
    });
    if (!saveRuby(text, t, line)) {
      readerNote('格式不符或未涵蓋所有漢字，沒有儲存。');
      return;
    }
    renderSourceLine(line, true);
    queueCenter();
    readerNote('已儲存目前版本的這一行讀音。');
  },
  true
);
paintMode();
