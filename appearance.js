'use strict';
(() => {
  const root = document.documentElement,
    key = 'kotonoha.v109.theme',
    choices = { violet: 265, blue: 205, pink: 333, mint: 157, amber: 36, gray: 220 };
  let mode = 'auto';
  try {
    const v = localStorage.getItem(key);
    if (v === 'auto' || Object.hasOwn(choices, v)) mode = v;
  } catch {}
  const buttons = [...document.querySelectorAll('[data-theme-choice]')];
  function paint() {
    if (mode === 'auto') {
      root.style.removeProperty('--theme-hue');
      root.style.removeProperty('--theme-sat');
    } else {
      root.style.setProperty('--theme-hue', String(choices[mode]));
      root.style.setProperty('--theme-sat', mode === 'gray' ? '10%' : '65%');
    }
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.themeChoice === mode));
    status();
  }
  function status() {
    const label = $('theme-status');
    const text =
      mode === 'auto'
        ? root.style.getPropertyValue('--art-hue')
          ? '使用目前封面主色。'
          : '跟隨歌曲：未取得封面主色時使用預設淡紫。'
        : '固定配色，不隨切歌改變。';
    if (label.textContent !== text) label.textContent = text;
  }
  for (const b of buttons)
    b.onclick = () => {
      mode = b.dataset.themeChoice;
      try {
        localStorage.setItem(key, mode);
      } catch {}
      paint();
    };
  paint();
  new MutationObserver(status).observe(root, { attributes: true, attributeFilter: ['style'] });
  // Existing Android RC5 injects a hard-coded version after page load. Keep web release visible, no APK update required.
  const brand = document.querySelector('.brand small');
  function version() {
    const mobile = root.dataset.androidSeek === '1' || /Android/i.test(brand.textContent);
    const label = mobile ? 'KOTONOHA / 1.2.0-rc.3 · Android' : 'KOTONOHA / 1.2.0-rc.3';
    if (brand.textContent !== label) brand.textContent = label;
  }
  const observer = new MutationObserver(version);
  observer.observe(brand, { childList: true, characterData: true, subtree: true });
  observer.observe(root, { attributes: true, attributeFilter: ['data-android-seek'] });
  version();
  $('ai-settings-jump').onclick = () => {
    if (focusMode) setFocus(false);
    const detail = $('ai-settings');
    detail.open = true;
    detail.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
})();

$('jump-search').onclick = () => {
  $('query').focus({ preventScroll: true });
  $('search-panel').scrollIntoView({ block: 'start' });
};
$('lyric-info').open = matchMedia('(min-width: 1050px) and (min-height: 980px)').matches;
