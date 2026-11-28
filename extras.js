'use strict';
// Optional local-only extras. Do not change the player, lyrics, or translation state.
(() => {
  const el = id => document.getElementById(id);
  const logo = el('logo-tap'), hint = el('logo-hint'), egg = el('secret-egg');
  let taps = 0, resetTimer;
  function resetTaps() {
    clearTimeout(resetTimer);
    taps = 0;
    hint.textContent = '';
    hint.hidden = true;
    logo.classList.remove('egg-tease');
  }
  logo.addEventListener('click', () => {
    if (egg.open) return;
    clearTimeout(resetTimer);
    taps++;
    if (taps === 7) {
      resetTaps();
      egg.showModal();
      return;
    }
    const message = {4:'你在找什麼嗎？',5:'不要再戳了。',6:'真的不要再戳了喔。'}[taps];
    if (message) {
      hint.hidden = false;
      hint.textContent = message;
      logo.classList.add('egg-tease');
    }
    resetTimer = setTimeout(resetTaps, 8000);
  });
  el('egg-close').addEventListener('click', () => egg.close());
  egg.addEventListener('close', resetTaps);

  // Read the existing library in memory (including changes in the current session).
  // Sample distinct displayed title/artist pairs; ignore temporary and demo records.
  const roll = el('random-song'), result = el('random-song-result');
  let previous = null;
  function candidates() {
    const unique = new Map();
    for (const entry of Object.values(library)) {
      const r = entry?.record;
      if (!r || r.demo || r._provisional || typeof r.trackName !== 'string') continue;
      const title = r.trackName.trim();
      if (!title) continue;
      const artist = typeof r.artistName === 'string' ? r.artistName.trim() : '';
      const key = JSON.stringify([title.normalize('NFKC').toLowerCase(),artist.normalize('NFKC').toLowerCase()]);
      if (!unique.has(key)) unique.set(key, {key,title,artist});
    }
    return [...unique.values()];
  }
  roll.addEventListener('click', () => {
    const all = candidates();
    result.hidden = false;
    if (!all.length) {
      el('random-song-title').textContent = '歌曲庫還是空的。';
      el('random-song-artist').textContent = '先找幾首喜歡的歌吧！';
      roll.textContent = '⚄ 不知道要唱什麼？';
      previous = null;
      return;
    }
    const pool = all.length > 1 ? all.filter(x => x.key !== previous) : all;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    previous = picked.key;
    el('random-song-title').textContent = picked.title;
    el('random-song-artist').textContent = picked.artist || '歌手未知';
    roll.textContent = '⚄ 再抽一首';
  });
  el('library').addEventListener('close', () => {
    result.hidden = true;
    roll.textContent = '⚄ 不知道要唱什麼？';
  });
})();
