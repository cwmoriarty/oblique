'use strict';

(function () {
  var cards = window.TACTICS_DECK || window.FIELD_DECK || [];
  if (!cards.length) return;

  var elDeck = document.getElementById('deck');
  var elCard = document.getElementById('card');
  var elFace = elCard ? elCard.querySelector('.card-face') : null;
  var elPrompt = document.getElementById('card-prompt');
  var elCopyStatus = document.getElementById('copy-status');
  var elLive = document.getElementById('live-prompt');
  var elSound = document.getElementById('sound-toggle');

  var ambient = window.FieldAmbient;
  var STORAGE_MUTED = 'field-deck:muted';
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

  var queue = [];
  var history = [];
  var pos = -1;
  var fadeTimer = null;
  var copyTimer = null;
  var lastCopyMessage = '';
  var userMuted = false;

  try {
    userMuted = localStorage.getItem(STORAGE_MUTED) === '1';
  } catch (_) {}

  function randBelow(max) {
    if (max <= 1) return 0;
    if (window.crypto && window.crypto.getRandomValues) {
      var limit = Math.floor(0x100000000 / max) * max;
      var buf = new Uint32Array(1);
      do {
        window.crypto.getRandomValues(buf);
      } while (buf[0] >= limit);
      return buf[0] % max;
    }
    return Math.floor(Math.random() * max);
  }

  function shuffle(count, excludeFirst) {
    var arr = new Array(count);
    for (var i = 0; i < count; i++) arr[i] = i;
    for (var j = count - 1; j > 0; j--) {
      var k = randBelow(j + 1);
      var tmp = arr[j];
      arr[j] = arr[k];
      arr[k] = tmp;
    }
    if (excludeFirst !== undefined && count > 1 && arr[0] === excludeFirst) {
      var swap = 1 + randBelow(count - 1);
      arr[0] = arr[swap];
      arr[swap] = excludeFirst;
    }
    return arr;
  }

  function pad3(n) {
    return String(n).padStart(3, '0');
  }

  function formatTypo(s) {
    return s.replace(/'/g, '\u2019');
  }

  function parseHash() {
    var match = location.hash.match(/^#(?:c\/)?(\d+)$/);
    if (!match) return -1;
    var idx = parseInt(match[1], 10) - 1;
    return idx >= 0 && idx < cards.length ? idx : -1;
  }

  /* Ambient audio control */
  function syncSoundButton() {
    if (!elSound) return;
    if (!ambient) {
      elSound.hidden = true;
      return;
    }
    elSound.setAttribute('aria-pressed', ambient.isPlaying() ? 'true' : 'false');
  }

  function ensureAmbient() {
    if (!ambient || userMuted || ambient.isPlaying()) return;
    ambient.start().then(function () {
      syncSoundButton();
    });
  }

  function toggleAmbient() {
    if (!ambient) return;
    if (ambient.isPlaying()) {
      userMuted = true;
      try { localStorage.setItem(STORAGE_MUTED, '1'); } catch (_) {}
      ambient.stop();
      syncSoundButton();
    } else {
      userMuted = false;
      try { localStorage.removeItem(STORAGE_MUTED); } catch (_) {}
      ambient.start().then(function () {
        syncSoundButton();
      });
    }
  }

  if (elSound) {
    elSound.addEventListener('click', function (e) {
      e.stopPropagation();
      toggleAmbient();
    });
  }

  function countLines(el) {
    if (!document.createRange || !el.firstChild) return 1;
    var range = document.createRange();
    range.selectNodeContents(el);
    var rects = range.getClientRects();
    var tops = [];
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i];
      if (r.width < 1 || r.height < 1) continue;
      var y = Math.round(r.top / 4);
      if (tops.indexOf(y) === -1) tops.push(y);
    }
    return tops.length || 1;
  }

  /* Dynamically scale each card's prompt to fill the card cleanly (1–2 lines when short, 2–4 when long) */
  function fitPrompt() {
    if (!elFace || !elPrompt) return;
    var faceStyle = getComputedStyle(elFace);
    var padX = parseFloat(faceStyle.paddingLeft) + parseFloat(faceStyle.paddingRight);
    var padY = parseFloat(faceStyle.paddingTop) + parseFloat(faceStyle.paddingBottom);
    var faceW = elFace.clientWidth;
    if (!faceW) return;

    var innerW = Math.max(0, faceW - padX);
    var innerH = Math.max(0, (faceW * 7 / 9) - padY);
    if (!innerW || !innerH) return;

    var text = elPrompt.textContent || '';
    var len = text.length;
    var maxLines = len <= 28 ? 2 : (len <= 56 ? 3 : 4);
    var targetH = innerH * (len <= 28 ? 0.56 : 0.62);

    var lo = 0.78;
    var hi = len <= 28 ? 2.15 : (len <= 56 ? 1.85 : 1.55);
    var best = lo;

    for (var i = 0; i < 9; i++) {
      var mid = (lo + hi) * 0.5;
      elPrompt.style.setProperty('--card-scale', mid.toFixed(3));
      var fitsW = elPrompt.scrollWidth <= innerW + 1;
      var fitsH = elPrompt.offsetHeight <= targetH;
      var fitsLines = countLines(elPrompt) <= maxLines;
      if (fitsW && fitsH && fitsLines) {
        best = mid;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    elPrompt.style.setProperty('--card-scale', best.toFixed(3));
  }

  /* Fast in-place prompt fade (no sliding/flying card animation) */
  function showCard(fade) {
    var idx = history[pos];
    var text = formatTypo(cards[idx]);

    var hash = '#' + pad3(idx + 1);
    if (location.hash !== hash && window.history && window.history.replaceState) {
      window.history.replaceState(null, '', hash);
    }

    clearTimeout(fadeTimer);

    if (!fade || (reducedMotion && reducedMotion.matches)) {
      elPrompt.classList.remove('is-fading');
      elPrompt.textContent = text;
      fitPrompt();
      if (fade) elLive.textContent = text;
      return;
    }

    elPrompt.classList.add('is-fading');
    fadeTimer = setTimeout(function () {
      elPrompt.textContent = text;
      fitPrompt();
      elLive.textContent = text;
      elPrompt.classList.remove('is-fading');
    }, 95);
  }

  function pull() {
    ensureAmbient();
    if (pos < history.length - 1) {
      pos++;
      showCard(true);
      return;
    }
    if (!queue.length) {
      queue = shuffle(cards.length, history[pos]);
    }
    history.push(queue.shift());
    pos = history.length - 1;
    showCard(true);
  }

  function back() {
    ensureAmbient();
    if (pos > 0) {
      pos--;
      showCard(true);
    }
  }

  /* Horizontal swipe gesture (no card displacement) + click/tap */
  var swipeX = 0;
  var swipeY = 0;
  var swiping = false;
  var suppressClick = false;

  elCard.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    swipeX = e.clientX;
    swipeY = e.clientY;
    swiping = true;
  });

  elCard.addEventListener('pointerup', function (e) {
    if (!swiping) return;
    swiping = false;
    var dx = e.clientX - swipeX;
    var dy = e.clientY - swipeY;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      suppressClick = true;
      if (dx < 0) {
        pull();
      } else {
        back();
      }
      setTimeout(function () { suppressClick = false; }, 0);
    }
  });

  elCard.addEventListener('pointercancel', function () {
    swiping = false;
  });

  function reportCopy(ok) {
    if (!elDeck || !elCopyStatus) return;
    clearTimeout(copyTimer);
    elDeck.removeAttribute('data-copied');
    elDeck.removeAttribute('data-failed');
    var msg = ok ? 'Copied' : 'Copy failed';
    if (msg === lastCopyMessage) msg += '\u00A0';
    lastCopyMessage = msg;
    elCopyStatus.textContent = '';
    void elDeck.offsetWidth;
    elDeck.setAttribute(ok ? 'data-copied' : 'data-failed', '');
    requestAnimationFrame(function () {
      elCopyStatus.textContent = msg;
    });
    copyTimer = setTimeout(function () {
      elDeck.removeAttribute('data-copied');
      elDeck.removeAttribute('data-failed');
      elCopyStatus.textContent = '';
    }, 1400);
  }

  function copyText(text) {
    if (!text) return;
    if (!navigator.clipboard || !navigator.clipboard.writeText) {
      reportCopy(false);
      return;
    }
    navigator.clipboard.writeText(text).then(function () {
      reportCopy(true);
    }, function () {
      reportCopy(false);
    });
  }

  elCard.addEventListener('click', function () {
    if (suppressClick) return;
    copyText(formatTypo(cards[history[pos]]));
    pull();
  });

  document.addEventListener('keydown', function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      toggleAmbient();
    } else if (e.code === 'Space' || e.key === 'Enter') {
      var active = document.activeElement;
      if (active && active !== document.body && active.closest('a, button, input, textarea, select, [tabindex]')) return;
      e.preventDefault();
      pull();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      pull();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      back();
    }
  });

  /* Cmd+C / Ctrl+C copies the current card prompt when nothing is selected */
  document.addEventListener('copy', function (e) {
    var sel = window.getSelection && String(window.getSelection());
    if (sel) return;
    if (e.clipboardData) {
      e.preventDefault();
      e.clipboardData.setData('text/plain', formatTypo(cards[history[pos]]));
      reportCopy(true);
    }
  });

  window.addEventListener('hashchange', function () {
    var target = parseHash();
    if (target === -1 || target === history[pos]) return;
    queue = queue.filter(function (i) { return i !== target; });
    history.push(target);
    pos = history.length - 1;
    showCard(true);
  });

  /* Boot */
  var startIdx = parseHash();
  queue = shuffle(cards.length);

  if (startIdx !== -1) {
    queue = queue.filter(function (i) { return i !== startIdx; });
    history = [startIdx];
  } else {
    history = [queue.shift()];
  }
  pos = 0;
  showCard(false);
  syncSoundButton();

  if (elFace && window.ResizeObserver) {
    new ResizeObserver(function () {
      fitPrompt();
    }).observe(elFace);
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(fitPrompt);
  }

  /* Start immediately only if autoplay is explicitly allowed; otherwise unlock cleanly on first gesture */
  if (ambient && !userMuted) {
    if (navigator.getAutoplayPolicy && navigator.getAutoplayPolicy('audiocontext') === 'allowed') {
      ambient.start().then(syncSoundButton);
    } else {
      var unlock = function (e) {
        if (elSound && elSound.contains(e.target)) return;
        ensureAmbient();
      };
      document.addEventListener('pointerdown', unlock, { once: true, capture: true });
      document.addEventListener('keydown', unlock, { once: true, capture: true });
    }
  }

  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    var swUrl = window.TACTICS_DECK ? '../sw.js' : './sw.js';
    var swScope = window.TACTICS_DECK ? '../' : './';
    navigator.serviceWorker.register(swUrl, { scope: swScope }).catch(function () {});
  }
})();
