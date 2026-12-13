(function () {
  'use strict';
  if (window.__JEKETI_AUTOPLAY_V3__) return;

  const DEFAULTS = {
    enabled: true,
    leadNoteMs: 9,
    tapHoldMs: 16,
    holdTailMs: 25,
    humanizeMs: 2.5,
    lateLimitMs: 185,
    keys: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'],
    useGameKeys: true,
    respectGameOffset: true,
    clickFallback: false,
    debug: false,
  };
  const LS_KEY = 'jeketi.autoplay.cfg.v3';
  const CFG = Object.assign({}, DEFAULTS);
  try {
    const s = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    for (const k in s) if (k in DEFAULTS) CFG[k] = s[k];
  } catch (e) {}
  const saveCfg = () => { try { localStorage.setItem(LS_KEY, JSON.stringify(CFG)); } catch (e) {} };

  let calOffset = 0;
  let enabled = !!CFG.enabled;
  let botPaused = false;

  const stats = { presses: 0, taps: 0, holds: 0, skipped: 0, mode: 'idle', src: '-' };

  const KEY_NAMES = {
    Space: ' ', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
    Backslash: '\\', BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=',
    Backquote: '`', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Control',
    ControlRight: 'Control', AltLeft: 'Alt', AltRight: 'Alt',
    ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight',
  };
  const KEY_CODES = {
    Space: 32, Semicolon: 186, Quote: 222, Comma: 188, Period: 190, Slash: 191,
    Backquote: 192, BracketLeft: 219, BracketRight: 221, Minus: 189, Equal: 187,
    ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Escape: 27,
  };
  const keyNameOf = (code) => /^Key[A-Z]$/.test(code) ? code.slice(3).toLowerCase()
    : /^Digit\d$/.test(code) ? code.slice(5)
    : /^Numpad\d$/.test(code) ? 'numpad' + code.slice(6)
    : (KEY_NAMES[code] || code);
  const keyCodeOf = (code) => /^Key[A-Z]$/.test(code) ? code.charCodeAt(3)
    : /^Digit\d$/.test(code) ? 48 + Number(code.slice(5))
    : /^Numpad\d$/.test(code) ? 96 + Number(code.slice(6))
    : (KEY_CODES[code] || 0);

  function makeKeyEvent(type, code) {
    const ev = new KeyboardEvent(type, {
      code, key: keyNameOf(code), bubbles: true, cancelable: true, composed: true, view: window,
    });
    try { Object.defineProperty(ev, 'keyCode', { get: () => keyCodeOf(code) }); } catch (e) {}
    try { Object.defineProperty(ev, 'which', { get: () => keyCodeOf(code) }); } catch (e) {}
    try { Object.defineProperty(ev, '__jk', { get: () => true }); } catch (e) {}
    return ev;
  }

  function gameKeys() {
    if (CFG.useGameKeys) {
      try {
        const o = JSON.parse(localStorage.getItem('jeketi.options') || '{}');
        if (Array.isArray(o.keys) && o.keys.length === 4 &&
            o.keys.every((k) => typeof k === 'string' && k) && new Set(o.keys).size === 4) {
          return o.keys.slice();
        }
      } catch (e) {}
    }
    return CFG.keys.slice();
  }

  function gameOffset() {
    if (!CFG.respectGameOffset) return 0;
    try {
      const o = JSON.parse(localStorage.getItem('jeketi.options') || '{}');
      const v = Number(o.offset);
      return Number.isFinite(v) ? v : 0;
    } catch (e) { return 0; }
  }

  const held = [false, false, false, false];
  const ptrHeld = [false, false, false, false];
  const upAt = [0, 0, 0, 0];
  const holdEnd = [-1, -1, -1, -1];

  function emitKey(code, down) {
    const type = down ? 'keydown' : 'keyup';
    const active = document.activeElement;
    const target = active && active !== document.body && active !== document.documentElement ? active : document;
    const ev = makeKeyEvent(type, code);
    target.dispatchEvent(ev);
    if (!ev.defaultPrevented && target !== document) document.dispatchEvent(makeKeyEvent(type, code));
  }

  function lanePoint(lane) {
    const pf = document.getElementById('playfield') || document.querySelector('canvas');
    if (!pf || !pf.getBoundingClientRect) return null;
    const r = pf.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: r.left + r.width * (0.5 + (lane - 1.5) * 0.2), y: r.top + r.height * 0.8, el: pf };
  }

  function emitPointer(lane, down) {
    if (!CFG.clickFallback || ptrHeld[lane] === down) return;
    const p = lanePoint(lane);
    if (!p) return;
    ptrHeld[lane] = down;
    const id = 500 + lane;
    const touchOpts = (phase) => ({
      bubbles: true, cancelable: true, composed: true,
      touches: phase === 'start' ? [new Touch({ identifier: id, target: p.el, clientX: p.x, clientY: p.y })] : [],
      targetTouches: phase === 'start' ? [new Touch({ identifier: id, target: p.el, clientX: p.x, clientY: p.y })] : [],
      changedTouches: [new Touch({ identifier: id, target: p.el, clientX: p.x, clientY: p.y })],
    });
    try {
      p.el.dispatchEvent(new TouchEvent(down ? 'touchstart' : 'touchend', touchOpts(down ? 'start' : 'end')));
    } catch (e) {
      const PE = window.PointerEvent;
      if (PE) {
        p.el.dispatchEvent(new PE(down ? 'pointerdown' : 'pointerup', {
          bubbles: true, cancelable: true, composed: true, clientX: p.x, clientY: p.y,
          pointerId: id, pointerType: 'touch', isPrimary: true,
        }));
      }
      p.el.dispatchEvent(new MouseEvent(down ? 'mousedown' : 'mouseup', {
        bubbles: true, cancelable: true, composed: true, clientX: p.x, clientY: p.y,
      }));
    }
  }

  function press(lane) {
    if (held[lane]) return false;
    held[lane] = true;
    emitKey(gameKeys()[lane] || CFG.keys[lane], true);
    emitPointer(lane, true);
    stats.presses++;
    return true;
  }
  function release(lane) {
    if (held[lane]) emitKey(gameKeys()[lane] || CFG.keys[lane], false);
    held[lane] = false;
    emitPointer(lane, false);
  }
  function releaseAll() {
    for (let l = 0; l < 4; l++) { release(l); upAt[l] = 0; holdEnd[l] = -1; }
  }

  function audioEl() { return document.getElementById('music') || document.querySelector('audio'); }

  const clockState = { raw: -1, anchorAudio: 0, anchorPerf: 0 };

  function songClock() {
    const a = audioEl();
    if (!a || a.paused || !isFinite(a.currentTime) || !(a.currentTime > 0)) {
      clockState.raw = -1;
      return null;
    }
    const raw = a.currentTime * 1000;
    const p = performance.now();
    if (raw !== clockState.raw) {
      clockState.raw = raw;
      clockState.anchorAudio = raw;
      clockState.anchorPerf = p;
    }
    return clockState.anchorAudio + (p - clockState.anchorPerf);
  }

  function looksLikeNotes(arr) {
    if (!Array.isArray(arr) || arr.length < 3) return false;
    let ok = 0, n = 0;
    const lim = Math.min(arr.length, 60);
    for (let i = 0; i < lim; i++) {
      const o = arr[i];
      if (!o || typeof o !== 'object') continue;
      n++;
      if (typeof o.time === 'number' && Number.isInteger(o.lane) && o.lane >= 0 && o.lane <= 3) ok++;
    }
    return n >= 3 && ok / n >= 0.75;
  }

  function parseNotesText(txt) {
    const m = /\[\s*\{[\s\S]*\}\s*\]/.exec(txt || '');
    if (!m) return null;
    try {
      const data = JSON.parse(m[0]);
      return looksLikeNotes(data) ? data : null;
    } catch (e) { return null; }
  }

  const noQuery = (u) => String(u || '').split(/[?#]/)[0];
  function audioIdOf(url) {
    const m = /([^/]+)\.(?:ogg|m4a|mp3|wav)$/i.exec(noQuery(url));
    return m ? m[1] : '';
  }
  const absUrl = (u) => { try { return new URL(String(u), location.href).href; } catch (e) { return String(u || ''); } };

  const net = { audio: [] };
  function noteAudioRequest(rawUrl) {
    const u = absUrl(rawUrl);
    if (!/\/music\/[^/]+\.(ogg|m4a|mp3|wav)(?:[?#]|$)/i.test(u)) return;
    if (net.audio[net.audio.length - 1] === u) return;
    net.audio.push(u);
    if (net.audio.length > 12) net.audio.shift();
  }

  (function hookNetwork() {
    try {
      const of = window.fetch;
      if (typeof of === 'function') {
        window.fetch = function (input) {
          const u = typeof input === 'string' ? input : (input && input.url) || '';
          noteAudioRequest(u);
          const p = of.apply(this, arguments);
          if (/chart/i.test(u)) {
            p.then((r) => r.clone().text()).then((txt) => {
              const data = parseNotesText(txt);
              if (data && !Array.isArray(src.chartData)) src.chartData = data;
            }).catch(() => {});
          }
          return p;
        };
      }
      const oo = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (m, url) {
        noteAudioRequest(url);
        return oo.apply(this, arguments);
      };
    } catch (e) {}
  })();

  function resourceAudioUrls() {
    try {
      const list = performance.getEntriesByType ? performance.getEntriesByType('resource') : [];
      return list
        .filter((e) => /\/music\/[^/]+\.(ogg|m4a|mp3|wav)(?:[?#]|$)/i.test(e.name || ''))
        .sort((a, b) => (a.startTime || 0) - (b.startTime || 0))
        .map((e) => e.name);
    } catch (e) { return []; }
  }

  function songEntryFor(audioUrl) {
    const id = audioIdOf(audioUrl);
    const list = Array.isArray(window.SONGS) ? window.SONGS : null;
    if (!id) return null;
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!s) continue;
        if (s.id === id || audioIdOf(s.audio) === id || (s.previewAudio && audioIdOf(s.previewAudio) === id)) return s;
      }
    }
    return { id: id, audio: 'music/' + id + '.ogg', chart: 'charts/' + id + '.js' };
  }

  function detectSong() {
    const cands = [];
    const a = audioEl();
    if (a) {
      const cs = a.currentSrc || a.src || a.getAttribute('src') || '';
      if (cs && !/^blob:/i.test(cs)) cands.push(cs);
    }
    for (let i = net.audio.length - 1; i >= 0; i--) cands.push(net.audio[i]);
    const res = resourceAudioUrls();
    for (let i = res.length - 1; i >= 0; i--) cands.push(res[i]);
    for (const url of cands) {
      const entry = songEntryFor(url);
      if (entry && entry.id) return { id: entry.id, entry: entry, url: absUrl(url) };
    }
    return detectSongByTitle();
  }

  function visibleText(el) {
    if (!el) return '';
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || !el.getBoundingClientRect().width) return '';
    return (el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function detectSongByTitle() {
    const list = Array.isArray(window.SONGS) ? window.SONGS : null;
    if (!list || !list.length) return null;
    const marks = [];
    const push = (t) => { if (t) marks.push(t); };
    document.querySelectorAll('#pause-overlay, #results, #game-over, .pause-title, .res-song').forEach((el) => push(visibleText(el)));
    const walker = document.querySelectorAll('div, span, p');
    for (let i = 0; i < walker.length && i < 1500; i++) {
      const el = walker[i];
      if (el.children.length) continue;
      const t = el.textContent || '';
      if (t.indexOf('\u25b6') < 0 && t.indexOf(' notes ') < 0) continue;
      push(t.replace(/\s+/g, ' ').trim());
    }
    if (!marks.length) return null;
    for (const m of marks) {
      const hit = /\u25b6\s*(.+?)\s*\|/.exec(m);
      if (!hit) continue;
      const want = hit[1].trim();
      const exact = list.find((s) => s && s.title === want);
      if (exact) return { id: exact.id, entry: exact, url: '', how: 'title' };
    }
    const blob = marks.join(' | ');
    let best = null, bestLen = 0;
    for (const s of list) {
      if (!s || typeof s.title !== 'string' || s.title.length < 3) continue;
      if (blob.indexOf(s.title) >= 0 && s.title.length > bestLen) { best = s; bestLen = s.title.length; }
    }
    return best ? { id: best.id, entry: best, url: '', how: 'title' } : null;
  }

  const src = { chartData: null, kind: '-', cache: new Map(), inflight: new Map() };

  (function hookChartData() {
    let val;
    try {
      Object.defineProperty(window, 'CHART_DATA', {
        configurable: true,
        get() { return val; },
        set(v) { val = v; if (looksLikeNotes(v)) src.chartData = v; },
      });
    } catch (e) {}
  })();

  function chartUrls(entry, id) {
    const out = [];
    if (entry && Array.isArray(entry.chart)) return out;
    if (entry && typeof entry.chart === 'string') {
      try { out.push(new URL(entry.chart, document.baseURI).href); } catch (e) {}
    }
    if (id) {
      try { out.push(new URL('charts/' + id + '.js', document.baseURI).href); } catch (e) {}
      out.push(location.origin + '/charts/' + id + '.js');
    }
    return [...new Set(out)];
  }

  function chartFitsAudio(notes) {
    const a = audioEl();
    const d = a && isFinite(a.duration) && a.duration > 0 ? a.duration * 1000 : 0;
    if (!d || !notes || !notes.length) return true;
    let last = 0;
    for (let i = 0; i < notes.length; i++) {
      const t = notes[i] && notes[i].time;
      if (typeof t === 'number' && t > last) last = t;
    }
    return last <= d + 3000 && last >= d * 0.4;
  }

  async function resolveChart(song) {
    const id = song && song.id;
    const entry = song && song.entry;
    if (entry && Array.isArray(entry.chart) && looksLikeNotes(entry.chart)) return entry.chart;
    if (id && src.cache.has(id)) return src.cache.get(id);
    if (id && src.inflight.has(id)) return src.inflight.get(id);

    const job = (async () => {
      for (const url of chartUrls(entry, id)) {
        try {
          const r = await fetch(url, { cache: 'force-cache', credentials: 'same-origin' });
          if (!r || !r.ok) continue;
          const notes = parseNotesText(await r.text());
          if (notes) {
            if (id) src.cache.set(id, notes);
            src.kind = noQuery(new URL(url, location.href).pathname).replace(/^\//, '');
            if (CFG.debug) console.log('[autoplay] chart loaded:', url, notes.length, 'notes');
            return notes;
          }
        } catch (e) {}
      }
      if (Array.isArray(src.chartData) && src.chartData.length && chartFitsAudio(src.chartData)) {
        src.kind = 'window.CHART_DATA';
        return src.chartData;
      }
      return null;
    })();

    if (id) src.inflight.set(id, job);
    const res = await job;
    if (id) src.inflight.delete(id);
    return res;
  }

  function prefetchFromTarget(target) {
    if (!target || !target.closest) return;
    const card = target.closest('.song-card, [data-song-id], .card-play-btn, .song-tile');
    if (!card) return;
    let id = card.dataset && card.dataset.songId;
    if (!id) {
      const wrap = card.closest('[data-song-id]');
      id = wrap && wrap.dataset ? wrap.dataset.songId : '';
    }
    if (!id) return;
    const list = Array.isArray(window.SONGS) ? window.SONGS : null;
    const entry = (list && list.find((s) => s && s.id === id)) || null;
    if (src.cache.has(id) || src.inflight.has(id)) return;
    resolveChart({ id: id, entry: entry }).catch(() => {});
  }
  ['pointerdown', 'click', 'keydown'].forEach((t) => {
    window.addEventListener(t, (e) => {
      if (!e || e.__jk) return;
      prefetchFromTarget(e.target);
      if (t === 'keydown' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        setTimeout(() => {
          const sel = document.querySelector('#song-grid .song-card.sel, #song-grid .selected');
          if (sel) prefetchFromTarget(sel);
        }, 60);
      }
    }, true);
  });

  function scanGlobals() {
    let keys = [];
    try { keys = Object.getOwnPropertyNames(window); } catch (e) { return null; }
    for (let i = 0; i < keys.length && i < 9000; i++) {
      const k = keys[i];
      if (k === 'queue' || k === 'SONGS' || k === 'CHART_DATA' || k === 'src' || k === 'stats') continue;
      let v;
      try { v = window[k]; } catch (e) { continue; }
      if (!v || typeof v !== 'object' || v === window || v === document) continue;
      if (looksLikeNotes(v)) { src.kind = 'window.' + k; return v; }
      if (!Array.isArray(v)) {
        let sub = [];
        try { sub = Object.keys(v); } catch (e) { continue; }
        for (let j = 0; j < sub.length && j < 120; j++) {
          let w;
          try { w = v[sub[j]]; } catch (e) { continue; }
          if (looksLikeNotes(w)) { src.kind = 'window.' + k + '.' + sub[j]; return w; }
        }
      }
    }
    return null;
  }

  function noteLength(n) {
    const a = Number(n.dur), b = Number(n.duration);
    let d = 0;
    if (Number.isFinite(a) && a > 0) d = a;
    if (Number.isFinite(b) && b > d) d = b;
    return d > 0 ? d : 0;
  }

  const run = { pressed: new WeakSet(), lastClock: -1, startCount: 0, lastSongId: '', cursor: 0 };

  function newRun() {
    run.pressed = new WeakSet();
    run.cursor = 0;
    run.startCount++;
    releaseAll();
    stats.presses = 0; stats.taps = 0; stats.holds = 0; stats.skipped = 0;
    if (CFG.debug) console.log('[autoplay] run baru #' + run.startCount);
  }

  function handleNotes(notes, now, songId) {
    stats.mode = 'auto-play';
    stats.src = src.kind;
    const off = gameOffset();

    if (run.lastClock >= 0 && now + 400 < run.lastClock) newRun();
    if (run.lastClock >= 0 && now < run.lastClock - 50) run.cursor = 0;
    run.lastClock = now;

    if (songId && songId !== run.lastSongId) {
      if (run.lastSongId) newRun();
      run.lastSongId = songId;
    }

    const horizon = now + 320;

    if (run.cursor < 0 || run.cursor > notes.length) run.cursor = 0;
    while (run.cursor < notes.length) {
      const c = notes[run.cursor];
      if (!c || typeof c.time !== 'number') { run.cursor++; continue; }
      if (run.pressed.has(c) || c.time + off + 300 < now) { run.cursor++; continue; }
      break;
    }

    for (let i = run.cursor; i < notes.length; i++) {
      const n = notes[i];
      if (!n || typeof n.time !== 'number') continue;

      const pressAt = n.time + off - calOffset - CFG.leadNoteMs;
      if (pressAt > horizon) break;
      if (run.pressed.has(n)) continue;

      if (now - pressAt > CFG.lateLimitMs) {
        if (!n.holding) {
          run.pressed.add(n);
          stats.skipped++;
        }
        continue;
      }

      const l = n.lane | 0;
      if (l < 0 || l > 3) continue;

      const dur = noteLength(n);
      const jit = CFG.humanizeMs ? (Math.random() * 2 - 1) * CFG.humanizeMs : 0;
      if (now < pressAt + jit) continue;

      if (held[l]) {
        const busyUntil = holdEnd[l] > 0 ? holdEnd[l] : upAt[l];
        if (busyUntil && now < busyUntil - 10) continue;
        release(l);
      }
      if (press(l)) {
        run.pressed.add(n);
        if (dur > 0) {
          stats.holds++;
          holdEnd[l] = n.time + off + dur + CFG.holdTailMs;
          upAt[l] = 0;
        } else {
          stats.taps++;
          upAt[l] = n.time + off + CFG.tapHoldMs;
          holdEnd[l] = -1;
        }
      }
    }

    for (let l = 0; l < 4; l++) {
      if (!held[l]) continue;
      const end = holdEnd[l] > 0 ? holdEnd[l] : upAt[l];
      if (!end) { release(l); continue; }
      if (now >= end) {
        release(l);
        holdEnd[l] = -1;
        upAt[l] = 0;
      }
    }
  }

  const active = { id: null, notes: null, loading: false, scanned: false };

  function refreshActiveChart(song) {
    const id = song.id;
    if (active.id !== id) {
      active.id = id;
      active.notes = null;
      active.loading = false;
      active.scanned = false;
    }
    if (active.notes && active.notes.length) return active.notes;
    if (!active.scanned) {
      active.scanned = true;
      const hit = scanGlobals();
      if (hit) { active.notes = hit; return hit; }
    }
    if (!active.loading) {
      active.loading = true;
      resolveChart(song).then((notes) => {
        active.notes = notes;
        active.loading = false;
        if (!notes && CFG.debug) console.warn('[autoplay] chart tidak ketemu untuk', song.id);
      });
    }
    return active.notes;
  }

  function tick() {
    requestAnimationFrame(tick);

    if (!enabled || botPaused) {
      if (held.some(Boolean)) releaseAll();
      stats.mode = enabled ? 'paused' : 'off';
      return;
    }

    const clock = songClock();
    if (clock == null) {
      if (held.some(Boolean)) releaseAll();
      run.lastClock = -1;
      stats.mode = 'nunggu lagu';
      return;
    }

    const song = detectSong();
    if (!song) { stats.mode = 'deteksi lagu…'; return; }

    const notes = refreshActiveChart(song);
    if (notes && notes.length) {
      handleNotes(notes, clock, song.id);
    } else {
      stats.mode = active.loading ? 'memuat chart…' : 'chart tidak ketemu';
      stats.src = src.kind;
    }
  }

  function setEnabled(v) {
    enabled = !!v; CFG.enabled = enabled;
    if (!enabled) releaseAll();
    else run.pressed = new WeakSet();
    saveCfg();
  }
  function setBotPaused(v) {
    botPaused = !!v;
    if (botPaused) releaseAll();
  }

  window.addEventListener('keydown', (e) => {
    if (!e || e.__jk) return;
    if (e.code === 'F8') {
      e.preventDefault(); e.stopImmediatePropagation();
      setEnabled(!enabled);
    } else if (e.code === 'Backquote') {
      e.preventDefault(); e.stopImmediatePropagation();
      setBotPaused(!botPaused);
    }
  }, true);

  window.addEventListener('blur', () => { if (held.some(Boolean)) releaseAll(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && held.some(Boolean)) releaseAll();
  });

  window.__JK_AUTO = {
    cfg: CFG, stats,
    get enabled() { return enabled; }, set enabled(v) { setEnabled(v); },
    get paused() { return botPaused; }, set paused(v) { setBotPaused(v); },
    get offset() { return calOffset; }, set offset(v) { calOffset = Number(v) || 0; },
    setKeys(keys) { CFG.keys = keys.slice(0, 4); CFG.useGameKeys = false; saveCfg(); return gameKeys(); },
    diag() {
      const song = detectSong();
      const notes = active.notes;
      return {
        enabled, paused: botPaused,
        mode: stats.mode,
        chartSource: stats.src,
        notesFound: notes ? notes.length : 0,
        audioId: song ? song.id : null,
        songClockMs: songClock(),
        keys: gameKeys(),
        gameOffset: gameOffset(),
        offset: calOffset,
        runs: run.startCount,
        stats: Object.assign({}, stats),
      };
    },
  };

  requestAnimationFrame(tick);

  console.log('%c[JK autoplay 3.0] siap — F8 on/off · ` pause · __JK_AUTO.diag()',
    'color:#3b82f6;font-weight:700');
})();

/* Panel + menu RennZSync untuk autoplay PC. Tempel di PALING BAWAH script PC. */
(function () {
  'use strict';
  if (window.__JK_PC_UI__) return;
  window.__JK_PC_UI__ = true;

  const IMG = 'https://raw.githubusercontent.com/RennZSync/uploaders/main/anu/1797138093320-c3eaf1da.jpg';
  const BASE = 'border:0;border-radius:8px;font:inherit;font-weight:800;cursor:pointer;';
  const BLUE = BASE + 'background:#3b82f6;color:#04122b;';
  const DARK = BASE + 'background:#22324d;color:#e3efff;';
  const RED = BASE + 'background:#a04a4a;color:#2a0b0b;';
  const FULL = 'width:100%;min-height:42px;margin-top:8px;';
  const HALF = 'flex:1;min-height:32px;';

  const btn = (act, label, css) => '<button data-a="' + act + '" style="' + css + '">' + label + '</button>';

  function start() {
    const api = window.__JK_AUTO;
    if (!api || !document.body) return setTimeout(start, 80);

    // sembunyikan panel hijau lama
    const style = document.createElement('style');
    style.textContent = '#__jk_auto_hud{display:none !important}';
    document.head.appendChild(style);

    const hud = document.createElement('div');
    hud.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:2147483647;display:none;' +
      'width:min(94vw,430px);box-sizing:border-box;padding:8px 9px;border-radius:12px;' +
      'background:rgba(8,16,34,.93);color:#d6e8ff;border:1px solid rgba(70,150,255,.55);' +
      'box-shadow:0 8px 24px rgba(0,0,0,.45);font:700 13px/1.35 system-ui,Segoe UI,sans-serif;' +
      'user-select:none;cursor:grab';
    hud.innerHTML =
      '<div style="display:flex;gap:6px;align-items:center;margin-bottom:5px">' +
        '<b style="flex:1;font-size:11px;letter-spacing:.05em">AUTOPLAY By RennZSync</b>' +
        btn('menu', 'MENU', DARK + 'width:64px;min-height:30px') +
        btn('on', 'ON', BLUE + 'width:64px;min-height:30px') +
      '</div>' +
      '<div data-info style="font-size:11px;white-space:pre-line;column-count:2;margin-bottom:6px"></div>' +
      '<div style="display:flex;gap:5px">' +
        btn('m50', '&minus;50', DARK + HALF) + btn('m10', '&minus;10', DARK + HALF) +
        btn('p10', '+10', BLUE + HALF) + btn('p50', '+50', BLUE + HALF) +
      '</div>';

    const menu = document.createElement('div');
    menu.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;padding:12px;overflow:auto;' +
      'background:rgba(2,6,16,.78);color:#d6e8ff;font:700 13px/1.45 system-ui,Segoe UI,sans-serif';
    document.body.appendChild(hud);
    document.body.appendChild(menu);

    let open = true;
    let page = 'home';

    // + = tekan lebih telat (sama seperti versi HP)
    const offset = () => -api.offset || 0;
    const bump = (d) => { api.offset = -Math.max(-400, Math.min(400, offset() + d)); };

    function render() {
      let body;
      if (page === 'home') {
        body = btn('start', '\u25b6 MASUK', BLUE + FULL) + btn('set', 'PENGATURAN', DARK + FULL) +
          btn('help', 'BANTUAN', DARK + FULL);
      } else if (page === 'set') {
        body = btn('on', 'Autoplay : ' + (api.enabled ? 'ON' : 'OFF'), DARK + FULL) +
          '<div style="text-align:center;margin-top:10px">Offset : ' + Math.round(offset()) + ' ms</div>' +
          '<div style="display:flex;gap:8px">' + btn('m10', '&minus;10', DARK + FULL) + btn('p10', '+10', DARK + FULL) + '</div>' +
          btn('reset', 'RESET OFFSET', DARK + FULL) + btn('home', 'KEMBALI', BLUE + FULL);
      } else {
        body = '<div style="margin-top:10px">1. Tekan MASUK lalu pilih lagu.<br>' +
          '2. F8 = autoplay ON/OFF.<br>3. Tombol ` = pause.<br>' +
          '4. Atur offset kalau timing kurang pas.</div>' + btn('home', 'KEMBALI', BLUE + FULL);
      }
      menu.innerHTML =
        '<div style="margin:auto;width:min(100%,420px);box-sizing:border-box;padding:12px;border-radius:16px;' +
          'background:#081022;border:1px solid rgba(70,150,255,.55)">' +
          '<img src="' + IMG + '" alt="" style="display:block;width:100%;height:auto;max-height:45vh;' +
            'object-fit:contain;border-radius:10px">' +
          '<div style="text-align:center;margin-top:8px">by RennZSync<br>' +
            '<a href="https://t.me/RennZSync" target="_blank" rel="noopener" style="color:#60a5fa">t.me/RennZSync</a></div>' +
          body +
        '</div>';
    }

    function refresh() {
      if (open && !api.paused) api.paused = true;
      const on = hud.querySelector('[data-a="on"]');
      on.textContent = api.enabled ? 'ON' : 'OFF';
      on.style.cssText = (api.enabled ? BLUE : RED) + 'width:64px;min-height:30px';
      const s = api.stats;
      hud.querySelector('[data-info]').textContent =
        'status : ' + (api.paused ? 'paused' : s.mode) + '\n' +
        'chart  : ' + String(s.src).slice(0, 22) + '\n' +
        'tekan  : ' + s.presses + ' (tap ' + s.taps + ' · hold ' + s.holds + ')\n' +
        'offset : ' + Math.round(offset()) + ' ms';
    }

    function setMenu(v) {
      open = v;
      api.paused = v;
      menu.style.display = v ? 'flex' : 'none';
      hud.style.display = v ? 'none' : 'block';
      if (v) { page = 'home'; render(); }
      refresh();
    }

    function onClick(e) {
      e.stopPropagation();
      const el = e.target.closest('[data-a]');
      if (!el) return;
      el.blur();
      const a = el.getAttribute('data-a');
      if (a === 'start') return setMenu(false);
      if (a === 'menu') return setMenu(true);
      if (a === 'home' || a === 'set' || a === 'help') page = a;
      else if (a === 'on') api.enabled = !api.enabled;
      else if (a === 'reset') api.offset = 0;
      else bump({ m50: -50, m10: -10, p10: 10, p50: 50 }[a]);
      if (open) render();
      refresh();
    }

    [hud, menu].forEach((box) => {
      box.addEventListener('click', onClick);
      ['pointerdown', 'pointerup', 'mousedown', 'mouseup'].forEach((t) =>
        box.addEventListener(t, (e) => e.stopPropagation()));
    });

    let drag = null;
    hud.addEventListener('pointerdown', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      drag = { dx: e.clientX - hud.offsetLeft, dy: e.clientY - hud.offsetTop };
      hud.setPointerCapture(e.pointerId);
    });
    hud.addEventListener('pointermove', (e) => {
      if (!drag) return;
      hud.style.left = Math.max(0, Math.min(innerWidth - hud.offsetWidth, e.clientX - drag.dx)) + 'px';
      hud.style.top = Math.max(0, Math.min(innerHeight - hud.offsetHeight, e.clientY - drag.dy)) + 'px';
      hud.style.bottom = 'auto';
    });
    hud.addEventListener('pointerup', () => { drag = null; });

    setMenu(true);
    setInterval(refresh, 250);
  }

  start();
})();
