(function () {
  'use strict';
  if (window.__JEKETI_AUTOPLAY_MOBILE__) return;

  const DEFAULTS = {
    enabled: true,
    leadNoteMs: 14,
    tapHoldMs: 22,
    holdTailMs: 30,
    humanizeMs: 4,
    offsetMs: 0,
    autoCalibrate: true,
    calLimitMs: 200,
    respectGameOffset: true,
    showHud: true,
    debug: false,
  };

  const LS = 'jeketi.autoplay.mobile.v1';
  const CFG = Object.assign({}, DEFAULTS);
  try {
    const s = JSON.parse(localStorage.getItem(LS) || '{}');
    for (const k in s) if (k in DEFAULTS) CFG[k] = s[k];
  } catch (e) {}
  const saveCfg = () => { try { localStorage.setItem(LS, JSON.stringify(CFG)); } catch (e) {} };

  let enabled = !!CFG.enabled;
  let botPaused = false;
  const stats = { presses: 0, taps: 0, holds: 0, skipped: 0, mode: 'idle', src: '-', cal: 0 };

  function playfieldEl() {
    return document.getElementById('playfield') || document.querySelector('#game #playfield') || null;
  }

  const GEO = { lw: 0, cx: 0, hitY: 0, left: 0, top: 0 };

  function measure() {
    const pf = playfieldEl();
    if (!pf) return false;
    const r = pf.getBoundingClientRect();
    const W = pf.clientWidth || Math.round(r.width);
    const H = pf.clientHeight || Math.round(r.height);
    if (!W || !H) return false;
    const fieldW = Math.min(W * 0.58, H * 1.15, 820);
    GEO.lw = fieldW / 4;
    GEO.cx = W / 2;
    GEO.hitY = Math.round(H * 0.78);
    GEO.left = r.left;
    GEO.top = r.top;
    return GEO.lw > 0;
  }

  function lanePoint(lane) {
    const pf = playfieldEl();
    if (!pf || !measure()) return null;
    return {
      x: GEO.left + GEO.cx + (lane - 1.5) * GEO.lw,
      y: GEO.top + GEO.hitY,
      el: pf,
    };
  }


  const touchIds = [9001, 9002, 9003, 9004];
  const down = [false, false, false, false];
  const ptr = [{}, {}, {}, {}];
  const upAt = [0, 0, 0, 0];
  const holdEnd = [-1, -1, -1, -1];
  let touchSupported = true;

  function makeTouch(el, id, x, y) {
    return new Touch({
      identifier: id, target: el,
      clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y,
      radiusX: 6, radiusY: 6, force: 1,
    });
  }

  function fireTouch(lane, isDown) {
    const p = lanePoint(lane);
    if (!p) return false;
    const el = p.el;
    const id = touchIds[lane];

    if (isDown) { ptr[lane] = { id: id, x: p.x, y: p.y }; }
    else { delete ptr[lane]; }

    const changed = [makeTouch(el, id, p.x, p.y)];
    const all = [];
    for (let l = 0; l < 4; l++) {
      const t = ptr[l];
      if (t && t.id) all.push(makeTouch(el, t.id, t.x, t.y));
    }

    let ev;
    try {
      ev = new TouchEvent(isDown ? 'touchstart' : 'touchend', {
        bubbles: true, cancelable: true, composed: true,
        touches: all,
        targetTouches: isDown ? all : [],
        changedTouches: changed,
      });
    } catch (e) {
      touchSupported = false;
      return false;
    }
    el.dispatchEvent(ev);
    return true;
  }

  function press(lane) {
    if (down[lane]) return false;
    if (!fireTouch(lane, true)) return false;
    down[lane] = true;
    stats.presses++;
    return true;
  }
  function release(lane) {
    if (!down[lane]) return;
    down[lane] = false;
    fireTouch(lane, false);
  }
  function releaseAll() {
    for (let l = 0; l < 4; l++) { release(l); upAt[l] = 0; holdEnd[l] = -1; }
  }


  function audioEl() { return document.getElementById('music') || document.querySelector('audio'); }

  const clockState = { raw: -1, a: 0, p: 0 };

  function songClock() {
    const a = audioEl();
    if (!a || a.paused || !isFinite(a.currentTime)) return null;
    const raw = a.currentTime * 1000;
    const p = performance.now();
    if (raw !== clockState.raw) { clockState.raw = raw; clockState.a = raw; clockState.p = p; }
    return clockState.a + (p - clockState.p);
  }

  function gameOffset() {
    if (!CFG.respectGameOffset) return 0;
    try {
      const o = JSON.parse(localStorage.getItem('jeketi.options') || '{}');
      const v = Number(o.offset);
      return Number.isFinite(v) ? v : 0;
    } catch (e) { return 0; }
  }

  let calCooldown = 0;
  let calLocked = false;
  let goodStreak = 0;
  let lastHitAt = 0;
  let lastRescue = 0;
  let feedbackWorks = false;
  let rescueCount = 0;

  function rescueCalibration() {
    if (!CFG.autoCalibrate || calLocked) return;
    if (!feedbackWorks) return;
    if (rescueCount >= 6) return;
    if (stats.presses < 8) return;
    const now = performance.now();
    if (!lastHitAt) lastHitAt = now;
    if (now - lastHitAt < 2500) return;
    if (now - lastRescue < 700) return;
    lastRescue = now;
    CFG.offsetMs = Math.max(-CFG.calLimitMs, CFG.offsetMs - 25);
    rescueCount++;
    stats.cal++;
    stats.rescue = (stats.rescue || 0) + 1;
    if (CFG.offsetMs <= -CFG.calLimitMs) stats.clamped = true;
    saveCfg();
    updateHud(true);
  }


  function watchGoodJudgement() {
    const el = document.getElementById('judgement');
    if (!el) return;
    const st = getComputedStyle(el);
    if (!(Number(st.opacity) > 0.1)) return;
    const t = (el.textContent || '').trim().toUpperCase();
    if (!t) return;
    if (/^(PERFECT|GREAT|GOOD|BAD|MISS)$/.test(t)) feedbackWorks = true;
    if (t === 'PERFECT' || t === 'GREAT' || t === 'GOOD') {
      lastHitAt = performance.now();
      stats.rescue = 0;
    }
    if (t === 'PERFECT' || t === 'GREAT') {
      goodStreak++;
      if (goodStreak >= 8 && !calLocked && CFG.autoCalibrate) {
        calLocked = true;
        saveCfg();
        if (CFG.debug) console.log('[autoplay-hp] offset dikunci di', CFG.offsetMs);
        updateHud(true);
      }
    } else if (t === 'BAD' || t === 'MISS' || t === 'GOOD') {
      if (t !== 'GOOD') goodStreak = 0;
    }
  }

  function watchTiming() {
    if (!CFG.autoCalibrate) return;
    const el = document.getElementById('timing');
    if (!el) return;
    const st = getComputedStyle(el);
    const visible = Number(st.opacity) > 0.1 && (el.textContent || '').trim() !== '';
    if (!visible) return;
    const t = (el.textContent || '').trim().toUpperCase();
    if (t !== 'EARLY' && t !== 'LATE') return;

    if (calLocked) return;
    const now = performance.now();
    if (now < calCooldown) return;
    calCooldown = now + 420;

    const step = stats.cal < 3 ? 34 : stats.cal < 8 ? 16 : 6;
    const lim = CFG.calLimitMs;
    feedbackWorks = true;
    if (t === 'EARLY') CFG.offsetMs = Math.min(lim, CFG.offsetMs + step);
    else CFG.offsetMs = Math.max(-lim, CFG.offsetMs - step);
    stats.cal++;
    if (Math.abs(CFG.offsetMs) >= lim) stats.clamped = true;
    saveCfg();
    updateHud(true);
    if (CFG.debug) console.log('[autoplay-hp] auto-kalibrasi:', t, '-> offset', CFG.offsetMs);
  }

  function looksLikeNotes(arr) {
    if (!Array.isArray(arr) || arr.length < 3) return false;
    let ok = 0, n = 0;
    for (let i = 0; i < Math.min(arr.length, 60); i++) {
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
    try { const d = JSON.parse(m[0]); return looksLikeNotes(d) ? d : null; } catch (e) { return null; }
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
    if (net.audio.length && net.audio[net.audio.length - 1] === u) return;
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
          return of.apply(this, arguments);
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
        if (s.id === id || audioIdOf(s.audio) === id) return s;
      }
    }
    return { id: id, audio: 'music/' + id + '.ogg', chart: 'charts/' + id + '.js' };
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
    document.querySelectorAll('#pause-overlay, #results, .pause-title, .res-song').forEach((el) => {
      const t = visibleText(el);
      if (t) marks.push(t);
    });
    const walker = document.querySelectorAll('div, span, p');
    for (let i = 0; i < walker.length && i < 1500; i++) {
      const el = walker[i];
      if (el.children.length) continue;
      const t = el.textContent || '';
      if (t.indexOf('\u25b6') < 0 && t.indexOf(' notes ') < 0) continue;
      marks.push(t.replace(/\s+/g, ' ').trim());
    }
    if (!marks.length) return null;
    for (const m of marks) {
      const hit = /\u25b6\s*(.+?)\s*\|/.exec(m);
      if (!hit) continue;
      const want = hit[1].trim();
      const exact = list.find((s) => s && s.title === want);
      if (exact) return { id: exact.id, entry: exact, url: '' };
    }
    const blob = marks.join(' | ');
    let best = null, bestLen = 0;
    for (const s of list) {
      if (!s || typeof s.title !== 'string' || s.title.length < 3) continue;
      if (blob.indexOf(s.title) >= 0 && s.title.length > bestLen) { best = s; bestLen = s.title.length; }
    }
    return best ? { id: best.id, entry: best, url: '' } : null;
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
            if (CFG.debug) console.log('[autoplay-hp] chart:', url, notes.length, 'not');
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
    }
    return null;
  }

  function prefetchFromTarget(target) {
    if (!target || !target.closest) return;
    const card = target.closest('.song-card, [data-song-id], .card-play-btn, .song-tile');
    if (!card) return;
    let id = card.dataset && card.dataset.songId;
    if (!id) { const w = card.closest('[data-song-id]'); id = w && w.dataset ? w.dataset.songId : ''; }
    if (!id) return;
    const list = Array.isArray(window.SONGS) ? window.SONGS : null;
    const entry = (list && list.find((s) => s && s.id === id)) || null;
    if (src.cache.has(id) || src.inflight.has(id)) return;
    resolveChart({ id: id, entry: entry }).catch(() => {});
  }
  ['pointerdown', 'touchstart', 'click', 'pointerup', 'touchend'].forEach((t) => {
    window.addEventListener(t, (e) => {
      if (!e || e.__jk) return;
      prefetchFromTarget(e.target);
    }, { capture: true, passive: true });
  });

  function noteLength(n) {
    const a = Number(n.dur), b = Number(n.duration);
    let d = 0;
    if (Number.isFinite(a) && a > 0) d = a;
    if (Number.isFinite(b) && b > d) d = b;
    return d > 0 ? d : 0;
  }

  const run = { pressed: new WeakSet(), cursor: 0, lastClock: -1, lastSong: '', count: 0 };

  function newRun() {
    calLocked = false;
    goodStreak = 0;
    lastHitAt = 0;
    rescueCount = 0;
    stats.clamped = false;
    stats.rescue = 0;
    run.pressed = new WeakSet();
    run.cursor = 0;
    run.count++;
    releaseAll();
    stats.presses = 0; stats.taps = 0; stats.holds = 0; stats.skipped = 0;
  }

  function handleNotes(notes, clock, songId) {
    stats.mode = 'auto-play';
    stats.src = src.kind;

    if (run.lastClock >= 0 && clock + 400 < run.lastClock) newRun();
    if (run.lastClock >= 0 && clock < run.lastClock - 50) run.cursor = 0;
    run.lastClock = clock;

    if (songId && songId !== run.lastSong) { if (run.lastSong) newRun(); run.lastSong = songId; }

    const off = CFG.offsetMs + gameOffset();
    const horizon = clock + 320;

    if (run.cursor < 0 || run.cursor > notes.length) run.cursor = 0;
    while (run.cursor < notes.length) {
      const c = notes[run.cursor];
      if (!c || typeof c.time !== 'number') { run.cursor++; continue; }
      if (run.pressed.has(c) || c.time + off + 300 < clock) { run.cursor++; continue; }
      break;
    }

    for (let i = run.cursor; i < notes.length; i++) {
      const n = notes[i];
      if (!n || typeof n.time !== 'number') continue;
      const pressAt = n.time + off - CFG.leadNoteMs;
      if (pressAt > horizon) break;
      if (run.pressed.has(n)) continue;

      if (clock - pressAt > 185) {
        if (!n.holding) { run.pressed.add(n); stats.skipped++; }
        continue;
      }

      const l = n.lane | 0;
      if (l < 0 || l > 3) continue;
      const dur = noteLength(n);
      const jit = CFG.humanizeMs ? (Math.random() * 2 - 1) * CFG.humanizeMs : 0;
      if (clock < pressAt + jit) continue;

      if (down[l]) {
        const busyUntil = holdEnd[l] > 0 ? holdEnd[l] : upAt[l];
        if (busyUntil && clock < busyUntil - 10) continue;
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
      if (!down[l]) continue;
      const end = holdEnd[l] > 0 ? holdEnd[l] : upAt[l];
      if (!end) { release(l); continue; }
      if (clock >= end) { release(l); holdEnd[l] = -1; upAt[l] = 0; }
    }
  }

  const active = { id: null, notes: null, loading: false, scanned: false };

  function refreshActiveChart(song) {
    if (active.id !== song.id) {
      active.id = song.id;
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
      resolveChart(song).then((notes) => { active.notes = notes; active.loading = false; });
    }
    return active.notes;
  }

  let lastGeomCheck = 0, lastCalCheck = 0;
  function tick() {
    requestAnimationFrame(tick);

    const t = performance.now();
    if (t - lastCalCheck > 120) { lastCalCheck = t; watchTiming(); watchGoodJudgement(); rescueCalibration(); }
    if (t - lastGeomCheck > 500) { lastGeomCheck = t; measure(); }

    if (!enabled || botPaused) {
      if (down.some(Boolean)) releaseAll();
      stats.mode = enabled ? 'paused' : 'off';
      updateHud();
      return;
    }

    const clock = songClock();
    if (clock == null) {
      if (down.some(Boolean)) releaseAll();
      run.lastClock = -1;
      stats.mode = 'nunggu lagu';
      updateHud();
      return;
    }

    const song = detectSong();
    if (!song) { stats.mode = 'deteksi lagu…'; updateHud(); return; }

    const notes = refreshActiveChart(song);
    if (notes && notes.length) handleNotes(notes, clock, song.id);
    else { stats.mode = active.loading ? 'memuat chart…' : 'chart tidak ketemu'; stats.src = src.kind; }
    updateHud();
  }


  let hud = null, hOn = null, hMinus50 = null, hMinus10 = null, hPlus10 = null, hPlus50 = null, hInfo = null, hAt = 0;

  function buildHud() {
    if (hud || !CFG.showHud || !document.body) return;
    hud = document.createElement('div');
    hud.id = '__jk_hp_hud';
    hud.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483647;' +
      'font:700 13px/1.35 -apple-system,system-ui,Roboto,sans-serif;' +
      'background:rgba(8,16,34,.93);color:#d6e8ff;padding:8px 9px;border-radius:12px;' +
      'border:1px solid rgba(70,150,255,.55);box-shadow:0 8px 24px rgba(0,0,0,.45);' +
      'user-select:none;width:min(94vw,430px);box-sizing:border-box;white-space:pre-line;touch-action:manipulation';
    hud.innerHTML =
      '<div style="display:flex;gap:10px;align-items:stretch">' +
        '<div style="flex:1;min-width:0">' +
          '<div style="display:flex;gap:6px;align-items:center;margin-bottom:5px">' +
            '<b style="flex:1;font-size:11px;letter-spacing:.05em">AUTOPLAY By RennZSync</b>' +
            '<button data-a="menu" style="width:64px;min-height:30px;border:0;border-radius:8px;background:#22324d;color:#e3efff;font:inherit">MENU</button>' +
            '<button data-a="on" style="width:64px;min-height:30px;border:0;border-radius:8px;font:inherit;' +
              'font-weight:800;background:#3b82f6;color:#04122b">ON</button>' +
          '</div>' +
          '<div data-a="info" style="font-size:11px;opacity:.92;margin-bottom:6px;column-count:2;column-gap:10px"></div>' +
          '<div style="display:flex;gap:5px">' +
          '<button data-a="m50" style="flex:1;min-height:32px;border:0;border-radius:8px;background:#22324d;color:#e3efff;font:inherit">&minus;50</button>' +
          '<button data-a="m10" style="flex:1;min-height:32px;border:0;border-radius:8px;background:#22324d;color:#e3efff;font:inherit">&minus;10</button>' +
          '<button data-a="p10" style="flex:1;min-height:32px;border:0;border-radius:8px;background:#1d4ed8;color:#e3efff;font:inherit">+10</button>' +
          '<button data-a="p50" style="flex:1;min-height:32px;border:0;border-radius:8px;background:#1d4ed8;color:#e3efff;font:inherit">+50</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(hud);

    const q = (a) => hud.querySelector('[data-a="' + a + '"]');
    hOn = q('on'); hMinus50 = q('m50'); hMinus10 = q('m10'); hPlus10 = q('p10'); hPlus50 = q('p50');
    hInfo = q('info');

    q('menu').onclick = (e) => { e.stopPropagation(); openMenu(); };
    hOn.onclick = (e) => { e.stopPropagation(); setEnabled(!enabled); };
    hMinus50.onclick = (e) => { e.stopPropagation(); bumpOffset(-50); };
    hMinus10.onclick = (e) => { e.stopPropagation(); bumpOffset(-10); };
    hPlus10.onclick = (e) => { e.stopPropagation(); bumpOffset(10); };
    hPlus50.onclick = (e) => { e.stopPropagation(); bumpOffset(50); };
    hud.addEventListener('click', (e) => e.stopPropagation());
    hud.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });

    let drag = null;
    hud.addEventListener('pointerdown', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      drag = { dx: e.clientX - hud.offsetLeft, dy: e.clientY - hud.offsetTop };
    });
    hud.addEventListener('pointermove', (e) => {
      if (!drag) return;
      hud.style.left = Math.max(0, Math.min(innerWidth - hud.offsetWidth, e.clientX - drag.dx)) + 'px';
      hud.style.top = Math.max(0, Math.min(innerHeight - hud.offsetHeight, e.clientY - drag.dy)) + 'px';
      hud.style.bottom = 'auto';
    });
    hud.addEventListener('pointerup', () => { drag = null; });
    openMenu();
  }

  let menu = null;
  const BTN = 'width:100%;min-height:42px;margin-top:8px;border:0;border-radius:10px;font:inherit;font-weight:800;';
  const BLUE = BTN + 'background:#3b82f6;color:#04122b';
  const DARK = BTN + 'background:#22324d;color:#e3efff';
  const btn = (act, label, css) => '<button data-m="' + act + '" style="' + (css || DARK) + '">' + label + '</button>';

  function openMenu() {
    botPaused = true;
    releaseAll();
    if (!menu) {
      menu = document.createElement('div');
      menu.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;padding:12px;overflow:auto;' +
        'background:rgba(2,6,16,.78);color:#d6e8ff;font:700 13px/1.45 system-ui,Roboto,sans-serif';
      ['click', 'touchstart', 'touchend', 'pointerdown', 'pointerup'].forEach((t) =>
        menu.addEventListener(t, (e) => e.stopPropagation()));
      menu.addEventListener('click', onMenuClick);
      document.body.appendChild(menu);
    }
    if (hud) hud.style.display = 'none';
    menu.style.display = 'flex';
    showPage('home');
  }

  function showPage(page) {
    let body = '';
    if (page === 'home') {
      body = btn('start', '\u25b6 MASUK', BLUE) + btn('set', 'PENGATURAN') + btn('help', 'BANTUAN');
    } else if (page === 'set') {
      body =
        btn('on', 'Autoplay : ' + (enabled ? 'ON' : 'OFF')) +
        btn('cal', 'Auto kalibrasi : ' + (CFG.autoCalibrate ? 'ON' : 'OFF')) +
        '<div style="text-align:center;margin-top:10px">Offset : ' + Math.round(CFG.offsetMs) + ' ms</div>' +
        '<div style="display:flex;gap:8px">' + btn('minus', '&minus;10') + btn('plus', '+10') + '</div>' +
        btn('reset', 'RESET KALIBRASI') + btn('home', 'KEMBALI', BLUE);
    } else {
      body =
        '<div style="margin-top:10px">1. Tekan MASUK lalu pilih lagu.<br>' +
        '2. Tombol ON/OFF untuk menyalakan autoplay.<br>' +
        '3. Atur offset kalau timing kurang pas.<br>' +
        '4. Tombol MENU untuk kembali ke sini.</div>' + btn('home', 'KEMBALI', BLUE);
    }
    menu.innerHTML =
      '<div style="margin:auto;width:min(100%,380px);padding:12px;border-radius:16px;' +
        'background:#081022;border:1px solid rgba(70,150,255,.55);box-sizing:border-box">' +
        '<img src="https://raw.githubusercontent.com/RennZSync/uploaders/main/anu/1797138093320-c3eaf1da.jpg" alt="" ' +
          'style="display:block;width:100%;height:auto;max-height:38vh;object-fit:contain;border-radius:10px">' +
        '<div style="text-align:center;margin-top:8px">by RennZSync<br>' +
          '<a href="https://t.me/RennZSync" target="_blank" rel="noopener" style="color:#60a5fa">t.me/RennZSync</a></div>' +
        body +
      '</div>';
  }

  function onMenuClick(e) {
    const el = e.target.closest('[data-m]');
    if (!el) return;
    const act = el.getAttribute('data-m');
    if (act === 'start') {
      menu.style.display = 'none';
      hud.style.display = '';
      botPaused = false;
      updateHud(true);
      return;
    }
    if (act === 'home' || act === 'set' || act === 'help') { showPage(act); return; }
    if (act === 'on') setEnabled(!enabled);
    else if (act === 'cal') { CFG.autoCalibrate = !CFG.autoCalibrate; saveCfg(); }
    else if (act === 'minus') bumpOffset(-10);
    else if (act === 'plus') bumpOffset(10);
    else if (act === 'reset') window.__JK_HP.resetCal();
    showPage('set');
  }

  function bumpOffset(d) {
    CFG.offsetMs = Math.max(-400, Math.min(400, CFG.offsetMs + d));
    saveCfg();
    updateHud(true);
    try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) {}
  }

  function setEnabled(v) {
    enabled = !!v; CFG.enabled = enabled;
    if (!enabled) releaseAll();
    saveCfg();
    updateHud(true);
  }

  function updateHud(force) {
    if (!CFG.showHud) return;
    buildHud();
    if (!hud) return;
    const now = performance.now();
    if (!force && now - hAt < 250) return;
    hAt = now;
    hOn.textContent = enabled ? 'ON' : 'OFF';
    hOn.style.background = enabled ? '#3b82f6' : '#a04a4a';
    hOn.style.color = enabled ? '#04122b' : '#2a0b0b';
    hInfo.textContent =
      'status : ' + (botPaused ? 'paused' : stats.mode) + '\n' +
      'chart  : ' + String(stats.src).slice(0, 22) + '\n' +
      'tekan  : ' + stats.presses + ' (tap ' + stats.taps + ' · hold ' + stats.holds + ')\n' +
      'offset : ' + (CFG.offsetMs > 0 ? '+' : '') + Math.round(CFG.offsetMs) + ' ms' +
      (calLocked ? ' ✔pas' : stats.cal ? ' auto×' + stats.cal : '') +
      (stats.clamped && !calLocked ? '\n⚠ audio telat >200ms — pakai kabel' : '') +
      (touchSupported ? '' : '\n⚠ sentuhan tidak didukung');
  }


  window.__JK_HP = {
    cfg: CFG, stats,
    get enabled() { return enabled; }, set enabled(v) { setEnabled(v); },
    get offset() { return CFG.offsetMs; }, set offset(v) { CFG.offsetMs = Math.max(-400, Math.min(400, Number(v) || 0)); saveCfg(); updateHud(true); },
    diag() {
      const song = detectSong();
      const n = active.notes;
      return {
        enabled: enabled, mode: stats.mode, chartKind: src.kind,
        notesFound: n ? n.length : 0, audioId: song ? song.id : null,
        songClockMs: songClock(), offset: CFG.offsetMs, autoCal: stats.cal,
        touchSupported: touchSupported,
        geometry: { lw: Math.round(GEO.lw), cx: Math.round(GEO.cx), hitY: Math.round(GEO.hitY) },
        stats: Object.assign({}, stats),
      };
    },
    tap(lane) { const ok = press(lane); setTimeout(() => release(lane), 40); return ok; },
    resetCal() { calLocked = false; goodStreak = 0; stats.cal = 0; stats.clamped = false; CFG.offsetMs = 0; saveCfg(); updateHud(true); },
    help() {
      console.log([
        '__JK_HP.diag()        // status (chart ketemu? geometri lane?)',
        '__JK_HP.tap(0)        // tes: sentuh lane 1 (kiri)',
        '__JK_HP.offset = 80   // geser timing (ms), + = lebih telat',
        '__JK_HP.cfg.autoCalibrate = false',
        '__JK_HP.enabled = false',
      ].join('\n'));
    },
  };

  window.addEventListener('keydown', (e) => {
    if (!e || e.__jk) return;
    if (e.code === 'F8') { e.preventDefault(); e.stopImmediatePropagation(); setEnabled(!enabled); }
  }, true);

  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });

  const boot = setInterval(() => { if (document.body) { buildHud(); updateHud(true); clearInterval(boot); } }, 80);
  requestAnimationFrame(tick);

  console.log('%c[JK autoplay HP] siap — sentuh lane simulasi · panel kiri-bawah · __JK_HP.diag()',
    'color:#3b82f6;font-weight:700');
})();
