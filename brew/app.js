/* Brew Day – plain JS, no build step. All timers are worked out from start
   timestamps saved in localStorage, so they stay right after a reload,
   a locked screen or a closed tab. */
(function () {
  "use strict";
  var KEY = "brew:v1:";
  var DATA = null;
  var app = document.getElementById("app");
  var wakeLock = null;
  var audioCtx = null;

  // ---------- storage ----------
  function load(id) {
    try { var s = JSON.parse(localStorage.getItem(KEY + id) || "null"); if (s) return fix(s); } catch (e) {}
    return fix({});
  }
  function fix(s) { s.cur = s.cur || 0; s.starts = s.starts || {}; s.ends = s.ends || {}; s.ticks = s.ticks || {}; s.alerted = s.alerted || {}; s.grav = s.grav || {}; s._m = s._m || {}; return s; }
  // Every synced field gets a "changed at" time in s._m, so two devices can merge field by field (latest change wins).
  function save(id, s) {
    var prev = null;
    try { prev = JSON.parse(localStorage.getItem(KEY + id) || "null"); } catch (e) {}
    var a = prev ? flat(fix(prev)) : {}, b = flat(s), ts = Sync.stamp(), ch = {}, n = 0;
    Object.keys(a).concat(Object.keys(b)).forEach(function (k) {
      if (k in ch || JSON.stringify(a[k]) === JSON.stringify(b[k])) return;
      if (!prev && k === "cur" && !b[k]) return;
      s._m[k] = ts; ch[k] = [b[k] === undefined ? null : b[k], ts]; n++;
    });
    s.saved = Date.now(); localStorage.setItem(KEY + id, JSON.stringify(s));
    if (n) Sync.queue(id, ch);
  }
  var GROUPS = ["starts", "ends", "ticks", "grav"];
  function flat(s) {
    var o = { cur: s.cur || 0 };
    if (s._reset) o._reset = s._reset;
    GROUPS.forEach(function (g) { Object.keys(s[g] || {}).forEach(function (k) { o[g + "." + k] = s[g][k]; }); });
    return o;
  }
  function setField(s, k, v) {
    if (k === "cur") { s.cur = v || 0; return; }
    if (k === "_reset") { if (v) s._reset = v; return; }
    var i = k.indexOf("."), g = k.slice(0, i), f = k.slice(i + 1);
    if (GROUPS.indexOf(g) < 0 || !f) return;
    if (v === null || v === undefined) delete s[g][f]; else s[g][f] = v;
  }
  function getPref(k, d) { var v = localStorage.getItem(KEY + "pref:" + k); return v === null ? d : v === "1"; }
  function setPref(k, v) { localStorage.setItem(KEY + "pref:" + k, v ? "1" : "0"); }

  // ---------- helpers ----------
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function hm(ts) { var d = new Date(ts); return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function dur(sec) {
    sec = Math.max(0, Math.floor(sec));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? h + ":" + pad(m) + ":" + pad(s) : pad(m) + ":" + pad(s);
  }
  function recipe(id) { if (!DATA) return null; for (var i = 0; i < DATA.recipes.length; i++) if (DATA.recipes[i].id === id) return DATA.recipes[i]; return null; }
  function route() {
    var h = location.hash.replace(/^#/, ""), o = {};
    h.split("&").forEach(function (p) { var kv = p.split("="); if (kv[0]) o[kv[0]] = decodeURIComponent(kv[1] || ""); });
    return o;
  }
  function go(r, t) { location.hash = r ? "r=" + r + "&t=" + (t || "step") : ""; }

  // Timer maths for one step. Returns null if not started.
  function timing(step, st) {
    var start = st.starts[step.id];
    if (!start) return null;
    var end = st.ends[step.id] || null;
    var now = end || Date.now();
    var el = (now - start) / 1000;
    var t = { start: start, end: end, elapsed: el };
    if (step.minutes) { t.total = step.minutes * 60; t.left = t.total - el; t.endsAt = start + t.total * 1000; }
    return t;
  }
  function addTime(step, add, st) {
    var start = st.starts[step.id];
    if (!start) return null;
    return start + (step.minutes - add.at) * 60000;
  }

  // ---------- alerts (nice-to-have; never relied on) ----------
  function unlockAudio() {
    try { if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === "suspended") audioCtx.resume(); } catch (e) {}
  }
  function beep() {
    if (getPref("sound", true) && audioCtx) {
      try {
        [0, 0.35, 0.7].forEach(function (d) {
          var o = audioCtx.createOscillator(), g = audioCtx.createGain();
          o.frequency.value = 880; o.connect(g); g.connect(audioCtx.destination);
          var t0 = audioCtx.currentTime + d; g.gain.setValueAtTime(0.4, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.3);
          o.start(t0); o.stop(t0 + 0.32);
        });
      } catch (e) {}
    }
    if (navigator.vibrate) try { navigator.vibrate([300, 150, 300, 150, 300]); } catch (e) {}
  }
  function checkAlerts(r, st) {
    if (document.visibilityState !== "visible") return;
    var step = r.steps[st.cur]; if (!step) return;
    var now = Date.now(), fired = false, changed = false;
    function due(key, at) {
      if (!at || st.alerted[key] || now < at) return;
      st.alerted[key] = 1; changed = true;
      if (now - at < 90000) fired = true; // only beep if it's fresh, not on reopening long after
    }
    var t = timing(step, st);
    if (t && step.minutes && !t.end) due(step.id + ":end", t.endsAt);
    (step.additions || []).forEach(function (a, i) { due(step.id + ":add" + i, addTime(step, a, st)); });
    if (changed) save(r.id, st);
    if (fired) beep();
  }

  // ---------- wake lock ----------
  function wakeSupported() { return "wakeLock" in navigator; }
  function wantWake() { return getPref("wake", true); }
  function requestWake() {
    if (!wakeSupported() || !wantWake() || document.visibilityState !== "visible" || wakeLock) return;
    navigator.wakeLock.request("screen").then(function (l) {
      wakeLock = l; l.addEventListener("release", function () { wakeLock = null; wakeStatus(); });
      wakeStatus();
    }).catch(function () { wakeStatus(); });
  }
  function releaseWake() { if (wakeLock) { wakeLock.release(); wakeLock = null; } wakeStatus(); }
  function wakeStatus() {
    var el = document.getElementById("wakeStatus"); if (!el) return;
    el.textContent = !wakeSupported() ? "Not supported on this browser – keep the screen on in settings." :
      wakeLock ? "Screen will stay on." : (wantWake() ? "Tap anywhere to keep the screen on." : "Off.");
  }

  // ---------- views ----------
  function home() {
    var h = '<section class="card"><h2>Pick a recipe</h2>';
    DATA.recipes.forEach(function (r, ri) {
      var st = load(r.id), started = Object.keys(st.starts).length, step = r.steps[st.cur];
      h += '<button class="pick pick-' + ri + ' pick-' + esc(r.id) + '" data-go="' + esc(r.id) + '"><strong>' + esc(r.name) + '</strong><span>' + esc(r.style) + ' · ' + esc(r.brew) + '</span>' +
        (started ? '<span class="live">On step ' + (st.cur + 1) + ': ' + esc(step ? step.title : "done") + '</span>' : '') + '</button>';
    });
    h += '</section>';
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var up = DATA.upcoming.filter(function (u) { return new Date(u.date + "T23:59:59") >= today; });
    if (up.length) {
      h += '<section class="card"><h2>Upcoming</h2><ul class="up">';
      up.forEach(function (u) { h += '<li><b>' + esc(u.label) + '</b> · ' + esc(u.beer) + '<br>' + esc(u.what) + '</li>'; });
      h += '</ul></section>';
    }
    h += settingsCard();
    h += '<p class="muted">' + esc(DATA.source_note) + ' Updated ' + esc(DATA.updated) + '.</p>';
    app.innerHTML = h;
    wakeStatus();
  }

  function settingsCard(r) {
    return '<section class="card"><h2>Settings</h2>' +
      '<label class="toggle">Keep screen on<input type="checkbox" id="wakeT"' + (wantWake() ? " checked" : "") + '></label>' +
      '<p class="muted" id="wakeStatus"></p>' +
      '<label class="toggle">Beep and buzz when a timer ends<input type="checkbox" id="soundT"' + (getPref("sound", true) ? " checked" : "") + '></label>' +
      '<p class="muted">Beeps only work while this page is open on screen. The timers keep counting either way.</p>' +
      '<a class="btn small syncbtn" href="#sync"><span class="sdot ' + Sync.state() + '" data-live></span>Sync between devices · ' + esc(Sync.label()) + '</a>' +
      (r ? '<button class="btn small" data-act="reset">Reset this brew day</button>' : '') + '</section>';
  }

  function tabs(r, t) {
    function b(k, l) { return '<button role="tab" aria-selected="' + (t === k) + '" data-tab="' + k + '">' + l + '</button>'; }
    return '<div class="tabs" role="tablist">' + b("step", "Now") + b("all", "Steps") + b("ing", "Ingredients") + b("ferm", "Ferment") + '</div>';
  }

  function stepView(r, st) {
    var n = r.steps.length;
    if (st.cur >= n) {
      return '<section class="hero"><p class="kick">' + esc(r.name) + '</p><h2>Brew day done 🎉</h2><p class="meta">Last step finished ' +
        (st.ends[r.steps[n - 1].id] ? hm(st.ends[r.steps[n - 1].id]) : "") + '.</p></section>' +
        '<div class="row"><button class="btn" data-act="back">◀ Back</button><button class="btn" data-tab="all">All steps</button></div>';
    }
    var step = r.steps[st.cur], t = timing(step, st), next = r.steps[st.cur + 1];
    var h = '<div class="split"><div><div class="now"><section class="hero">';
    h += '<p class="kick">Step ' + (st.cur + 1) + ' of ' + n + (step.plan ? ' · plan ' + esc(step.plan) : '') + '</p>';
    h += '<div class="hrow"><h2>' + esc(step.title) + '</h2>' + (step.big ? '<span class="target">' + esc(step.big) + '</span>' : '') + '</div>';
    h += '<div class="bigt" id="bigT" data-cd="main"></div>';
    h += '<p class="meta" id="bigL" data-cd="label"></p>';
    h += '</section>';
    h += '<button class="btn big' + (t ? '' : ' go') + '" data-act="main">' +
      (!t ? '▶ Start ' + esc(step.title.toLowerCase()) : next ? 'Done ▶ ' + esc(next.title) : 'Finish brew ✓') + '</button></div>';
    if (step.additions && step.additions.length) {
      h += '<section class="card"><h2>Additions (minutes left in the boil)</h2>';
      step.additions.forEach(function (a, i) {
        h += '<div class="add' + (a.optional ? ' opt' : '') + '" data-add="' + i + '"><div class="cd" data-cd="add' + i + '">' + a.at + '</div><div class="tx">' + (a.optional ? '<em class="optag">Optional</em> ' : '') + esc(a.text) +
          '<small data-cd="addl' + i + '">at ' + a.at + ' min left</small></div></div>';
      });
      h += '</section>';
    }
    h += '</div><div>';
    if (step.uses && step.uses.length) {
      h += '<section class="card ing"><h2>You need for this step</h2>';
      r.ingredients.forEach(function (g, gi) {
        g.items.forEach(function (it) {
          if (step.uses.indexOf(it.id) < 0) return;
          var k = gi + ":" + it.id, on = !!st.ticks[k];
          h += '<label class="tick' + (on ? ' on' : '') + '"><input type="checkbox" data-tick="' + esc(k) + '"' + (on ? ' checked' : '') + '><span>' + esc(it.text) + '</span></label>';
        });
      });
      h += '</section>';
    }
    if (step.id === "pitch") h += gravCard(r, st, "og", "Original gravity (OG)", "Take a sample before pitching." + (r.targets && r.targets.OG ? " Target " + r.targets.OG + "." : ""));
    h += '<section class="card"><h2>What to do</h2><ol class="do">';
    step.do.forEach(function (d) { h += '<li>' + esc(d) + '</li>'; });
    h += '</ol>' + (step.check ? '<p class="check">⚠️ ' + esc(step.check) + '</p>' : '') + '</section>';
    h += '<details class="more"><summary>Back, skip or fix the time ▾</summary>';
    h += '<div class="row"><button class="btn" data-act="back"' + (st.cur ? '' : ' disabled') + '>◀ Back</button>' +
      '<button class="btn" data-act="skip">' + (next ? 'Skip ▶' : 'Skip to end') + '</button></div>';
    h += '<section class="card"><h2>Fix the start time</h2>';
    h += '<div class="adj"><input type="time" id="startAt" aria-label="Step started at" value="' + (t ? hm(t.start) : hm(Date.now())) + '">' +
      '<button class="btn small" data-act="setstart" style="width:auto;padding:0 18px">Set</button></div>';
    h += '<div class="row3"><button class="btn small" data-act="minus5">−5 min</button><button class="btn small" data-act="minus1">−1 min</button><button class="btn small" data-act="plus1">+1 min</button></div>';
    h += '<p class="muted">Started earlier than you tapped? Set the real time it began. Earlier means less time left.</p>';
    if (t) h += '<button class="btn small" data-act="clear">Clear this step’s start</button>';
    h += '</section></details>';
    if (next) h += '<p class="muted">Next: <b>' + esc(next.title) + '</b>' + (next.big ? ' · ' + esc(next.big) : '') + '</p>';
    h += '</div></div>';
    return h;
  }

  function allView(r, st) {
    var h = '<section class="card"><h2>' + esc(r.name) + ' – all steps</h2><ul class="steps">';
    r.steps.forEach(function (s, i) {
      var t = timing(s, st), cls = i === st.cur ? "cur" : (i < st.cur ? "done" : "");
      var tm = t ? (hm(t.start) + (t.end ? "–" + hm(t.end) : " →")) : (s.plan ? "plan " + s.plan : "");
      h += '<li class="' + cls + '" data-jump="' + i + '" style="cursor:pointer"><span>' + (i + 1) + '. ' + esc(s.title) +
        (s.minutes ? ' · ' + s.minutes + ' min' : '') + (s.big ? ' · ' + esc(s.big) : '') + '</span><span class="tm">' + esc(tm) + '</span></li>';
    });
    h += '</ul><p class="muted">Tap a step to jump to it.</p></section>';
    h += '<p class="muted">From: ' + esc(r.source) + '</p>';
    return h;
  }

  function ingView(r, st) {
    var tg = r.targets || {}, h = '<section class="card"><h2>Targets</h2><div class="targets">';
    ["OG", "FG", "ABV", "IBU"].forEach(function (k) { if (tg[k]) h += '<div><b>' + esc(tg[k]) + '</b><small>' + k + '</small></div>'; });
    h += '</div><p class="muted" style="margin:8px 0 0">' + esc(r.batch) + ' · ' + esc(r.brew) + '</p></section>';
    h += '<section class="card ing"><h2>Ingredients</h2>';
    r.ingredients.forEach(function (g, gi) {
      h += '<h3>' + esc(g.group) + '</h3>';
      g.items.forEach(function (it) {
        var k = gi + ":" + it.id, on = !!st.ticks[k];
        h += '<label class="tick' + (on ? ' on' : '') + '"><input type="checkbox" data-tick="' + esc(k) + '"' + (on ? ' checked' : '') + '><span>' + esc(it.text) + '</span></label>';
      });
    });
    h += '<div class="row"><button class="btn small" data-act="untick">Untick all</button><span></span></div></section>';
    return h;
  }

  function render() {
    if (!DATA) return;
    var o = route(), r = o.r && recipe(o.r);
    if (typingNow()) { renderLater = true; return; }
    setSub(r);
    if ("sync" in o) { setSub(null, "Sync"); syncView(); return; }
    if (!r) { home(); return; }
    localStorage.setItem(KEY + "last", r.id);
    var st = load(r.id), t = o.t || "step";
    var h = '<h2 id="rname" style="font-size:1.5rem;margin:0 0 8px">' + esc(r.name) + '</h2>' + tabs(r, t);
    h += t === "all" ? allView(r, st) : t === "ing" ? ingView(r, st) : t === "ferm" ? fermView(r, st) : stepView(r, st);
    if (t !== "step") h += settingsCard(r);
    var wasOpen = !!document.querySelector('details.more[open]');
    app.innerHTML = h;
    if (wasOpen) { var dm = document.querySelector('details.more'); if (dm) dm.open = true; }
    wakeStatus();
    tick();
  }

  // Header subtitle: beer name and fermenter on recipe screens, page name on the list.
  function setSub(r, page) {
    var el = document.getElementById("sub"); if (!el) return;
    el.textContent = r ? (r.short || r.name) + (r.fermenter ? " · " + r.fermenter : "") : (page || "Brew Day");
    document.title = r ? r.name + " – Brew Day" : "Brew Day";
  }
  function setBarH() {
    var b = document.getElementById("bar");
    if (b) document.documentElement.style.setProperty("--barh", b.offsetHeight + "px");
  }
  window.addEventListener("resize", setBarH);
  setBarH();

  // Updates just the numbers once a second (no state change).
  function tick() {
    var c = document.getElementById("clock"); if (c) c.textContent = hm(Date.now());
    var o = route(), r = o.r && recipe(o.r);
    if (!r || (o.t && o.t !== "step")) return;
    var st = load(r.id), step = r.steps[st.cur]; if (!step) return;
    var t = timing(step, st);
    var big = document.querySelector('[data-cd="main"]'), lab = document.querySelector('[data-cd="label"]');
    if (big) {
      big.classList.remove("over", "warn", "last");
      if (!t) { big.textContent = step.minutes ? dur(step.minutes * 60) : "--:--"; lab.textContent = step.minutes ? step.minutes + " min · not started" : "Not started"; }
      else if (step.minutes) {
        if (t.left >= 0) { big.textContent = dur(t.left); if (t.left <= 60) big.classList.add("last"); else if (t.left <= 300) big.classList.add("warn"); lab.textContent = "left · started " + hm(t.start) + " · ends " + hm(t.endsAt); }
        else { big.textContent = "+" + dur(-t.left); big.classList.add("over"); lab.textContent = "over time · ended " + hm(t.endsAt) + " · tap Done"; }
      } else { big.textContent = dur(t.elapsed); lab.textContent = "elapsed · started " + hm(t.start); }
    }
    (step.additions || []).forEach(function (a, i) {
      var el = document.querySelector('[data-cd="add' + i + '"]'), l = document.querySelector('[data-cd="addl' + i + '"]'), row = document.querySelector('[data-add="' + i + '"]');
      if (!el) return;
      var at = addTime(step, a, st);
      row.classList.remove("due", "past");
      if (!at) { el.textContent = a.at; l.textContent = "at " + a.at + " min left · starts when the boil starts"; return; }
      var s = (at - Date.now()) / 1000;
      if (s > 0) { el.textContent = dur(s); l.textContent = "in " + dur(s) + " · at " + hm(at) + " (" + a.at + " min left)"; if (s <= 60) row.classList.add("due"); }
      else if (s > -120) { el.textContent = "NOW"; l.textContent = "add now · was due " + hm(at); row.classList.add("due"); }
      else { el.textContent = "✓"; l.textContent = "was due " + hm(at) + " (" + a.at + " min left)"; row.classList.add("past"); }
    });
    checkAlerts(r, st);
  }

  // ---------- sync between devices (optional: does nothing until this device is paired) ----------
  var renderLater = false;
  function typingNow() { var a = document.activeElement; return !!(a && a.tagName === "INPUT" && a.type !== "checkbox" && app.contains(a)); }
  var Sync = (function () {
    var SK = KEY + "sync", PK = KEY + "sync:pending", RK = KEY + "sync:rd:";
    var busy = false, again = false, timer = null, status = "off", lastOk = 0, lastErr = "";
    function cfg() { try { return JSON.parse(localStorage.getItem(SK) || "null"); } catch (e) { return null; } }
    function setCfg(c) { localStorage.setItem(SK, JSON.stringify(c)); }
    function pend() { try { return JSON.parse(localStorage.getItem(PK) || "{}"); } catch (e) { return {}; } }
    function setPend(p) { if (Object.keys(p).length) localStorage.setItem(PK, JSON.stringify(p)); else localStorage.removeItem(PK); }
    function stamp() { var c = cfg(); return Date.now() + Math.round((c && c.off) || 0); }
    function queue(id, ch) {
      if (!cfg()) return;
      var p = pend(); p[id] = p[id] || {};
      Object.keys(ch).forEach(function (k) { if (!p[id][k] || p[id][k][1] <= ch[k][1]) p[id][k] = ch[k]; });
      setPend(p); setStatus(); soon(700);
    }
    function soon(ms) { clearTimeout(timer); timer = setTimeout(run, ms || 0); }
    function recipeKeys() {
      var out = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k.indexOf(KEY) === 0 && !/^(last|pref:|sync)/.test(k.slice(KEY.length))) out.push(k.slice(KEY.length));
      }
      return out;
    }
    // First pairing: offer everything this device already has.
    function queueAll() {
      var p = pend();
      recipeKeys().forEach(function (id) {
        var s = load(id), f = flat(s), base = s.saved || Date.now(), dirty = false;
        Object.keys(f).forEach(function (k) {
          if (!s._m[k]) { s._m[k] = base; dirty = true; }
          p[id] = p[id] || {}; p[id][k] = [f[k], s._m[k]];
        });
        Object.keys(s._m).forEach(function (k) { if (!(k in f)) { p[id] = p[id] || {}; p[id][k] = [null, s._m[k]]; } });
        if (dirty) localStorage.setItem(KEY + id, JSON.stringify(s));
      });
      setPend(p);
    }
    function applyRemote(progress) {
      var changed = false, p = pend();
      Object.keys(progress || {}).forEach(function (id) {
        var fields = progress[id], s = load(id), any = false;
        Object.keys(fields).forEach(function (k) {
          var v = fields[k][0], ts = +fields[k][1];
          if (p[id] && p[id][k] && p[id][k][1] < ts) delete p[id][k];
          if (!(ts > (s._m[k] || 0))) return;
          setField(s, k, v); s._m[k] = ts; any = true;
        });
        if (s._reset) { // a reset on any device clears everything older than it
          var f = flat(s);
          Object.keys(f).forEach(function (k) { if (k !== "_reset" && (s._m[k] || 0) < s._reset) { setField(s, k, null); any = true; } });
          if (any) s.alerted = {};
        }
        if (p[id] && !Object.keys(p[id]).length) delete p[id];
        if (any) { s.saved = Date.now(); localStorage.setItem(KEY + id, JSON.stringify(s)); changed = true; }
      });
      setPend(p);
      return changed;
    }
    function wantReadings() {
      var o = route(); if (o.t !== "ferm" || !o.r) return "";
      var c = readings(o.r); return (!c || Date.now() - c.at > 5 * 60000) ? o.r : "";
    }
    function readings(id) { try { return JSON.parse(localStorage.getItem(RK + id) || "null"); } catch (e) { return null; } }
    function run() {
      var c = cfg(); if (!c) { setStatus(); return; }
      if (busy) { again = true; return; }
      if (navigator.onLine === false) { lastErr = "offline"; setStatus(); return; }
      busy = true;
      var p = pend(), hasP = Object.keys(p).length > 0, rd = wantReadings(), t0 = Date.now(), req;
      if (hasP) req = fetch(c.u, { method: "POST", body: JSON.stringify({ k: c.k, dev: c.dev, since: c.since || 0, changes: p, rd: rd }), cache: "no-store", credentials: "omit", redirect: "follow" });
      else req = fetch(c.u + "?k=" + encodeURIComponent(c.k) + "&since=" + (c.since || 0) + (rd ? "&rd=" + encodeURIComponent(rd) : ""), { cache: "no-store", credentials: "omit", redirect: "follow" });
      req.then(function (res) { if (!res.ok) throw new Error("HTTP " + res.status); return res.json(); }).then(function (d) {
        if (!d || !d.ok) { lastErr = d && d.error === "key" ? "key" : "error"; return; }
        var t1 = Date.now(), c2 = cfg(); if (!c2) return;
        var off = d.now - (t0 + t1) / 2;
        c2.off = c2.off ? c2.off * 0.7 + off * 0.3 : off;
        c2.since = d.now - 15000; // small overlap; merging the same change twice is harmless
        setCfg(c2);
        if (hasP) { // drop what we sent, unless it changed again meanwhile
          var now = pend();
          Object.keys(p).forEach(function (id) { Object.keys(p[id]).forEach(function (k) { if (now[id] && now[id][k] && now[id][k][1] === p[id][k][1]) delete now[id][k]; }); if (now[id] && !Object.keys(now[id]).length) delete now[id]; });
          setPend(now);
        }
        var changed = applyRemote(d.progress);
        if (d.readings) { localStorage.setItem(RK + d.readings.recipe, JSON.stringify({ at: Date.now(), info: d.readings })); changed = true; }
        lastOk = Date.now(); lastErr = "";
        if (changed) render();
      }).catch(function () { lastErr = "offline"; }).then(function () {
        busy = false; setStatus();
        if (again || Object.keys(pend()).length && !lastErr) { again = false; soon(300); }
      });
    }
    function state() {
      if (!cfg()) return "off";
      if (lastErr === "key") return "key";
      if (lastErr || navigator.onLine === false) return "down";
      if (Object.keys(pend()).length || !lastOk) return "busy";
      return "ok";
    }
    function label() {
      return { off: "not paired", key: "pairing no longer valid", down: "offline, will catch up", busy: "syncing…", ok: "synced" }[state()];
    }
    function setStatus() {
      var s = state(), d = document.getElementById("sdot");
      if (d) { d.className = "sdot " + s; d.setAttribute("aria-label", "Sync: " + label()); d.title = "Sync: " + label(); }
      Array.prototype.forEach.call(document.querySelectorAll(".sdot[data-live]"), function (e) { e.className = "sdot " + s; });
      var t = document.getElementById("syncState"); if (t) t.textContent = label() + (lastOk ? " · last synced " + hm(lastOk) : "");
    }
    function okUrl(u) {
      return /^https:\/\/script\.google\.com\/macros\/s\/[\w-]{10,}\/exec$/.test(u) ||
        (location.protocol === "http:" && u.indexOf(location.origin + "/macros/s/") === 0); // local test server only
    }
    function decode(tok) {
      try {
        var b = tok.replace(/-/g, "+").replace(/_/g, "/"); while (b.length % 4) b += "=";
        var o = JSON.parse(decodeURIComponent(escape(atob(b))));
        return o && typeof o.k === "string" && o.k.length >= 16 && okUrl(o.u) ? o : null;
      } catch (e) { return null; }
    }
    function encode(o) { return btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
    function pair(tok) {
      var o = decode(tok); if (!o) return false;
      var c = cfg();
      if (c && c.u === o.u && c.k === o.k) return true;
      if (c && !confirm("This device is already paired. Switch to the new pairing?")) return true;
      setCfg({ u: o.u, k: o.k, dev: "d" + Math.random().toString(36).slice(2, 10), since: 0, off: 0 });
      lastErr = ""; lastOk = 0; queueAll(); soon(0);
      return true;
    }
    function link() { var c = cfg(); return c ? location.origin + location.pathname + "#pair=" + encode({ u: c.u, k: c.k }) : ""; }
    function unpair() { localStorage.removeItem(SK); localStorage.removeItem(PK); lastOk = 0; lastErr = ""; setStatus(); }
    function fromHash() {
      var m = location.hash.match(/(?:^#|&)pair=([A-Za-z0-9_-]+)/); if (!m) return;
      var ok = pair(m[1]);
      history.replaceState(null, "", location.pathname + location.search + (ok ? "#sync" : "#sync&bad=1"));
      if (DATA) render();
    }
    function start() {
      fromHash();
      setInterval(function () { if (document.visibilityState === "visible" && cfg()) run(); }, 20000);
      window.addEventListener("online", function () { lastErr = ""; soon(0); });
      window.addEventListener("offline", function () { lastErr = "offline"; setStatus(); });
      document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") soon(0); });
      window.addEventListener("hashchange", function () { fromHash(); if (wantReadings()) soon(0); });
      setStatus(); soon(0);
    }
    return { cfg: cfg, stamp: stamp, queue: queue, start: start, run: function () { soon(0); }, state: state, label: label, setStatus: setStatus,
      pair: pair, link: link, unpair: unpair, readings: readings, lastOk: function () { return lastOk; } };
  })();

  function syncView() {
    var c = Sync.cfg(), h = "", bad = /bad=1/.test(location.hash);
    if (c) {
      var l = Sync.link();
      h += '<section class="card"><h2>Synced between devices</h2><p class="syncline"><span class="sdot ' + Sync.state() + '" data-live></span><b id="syncState">' + esc(Sync.label()) + '</b></p>' +
        '<p class="muted">Steps, timer start times, ticks and gravity readings are shared with your other paired devices. Timers still run with no signal and catch up when it’s back.</p>' +
        '<button class="btn small" data-sync="now">Sync now</button></section>';
      h += '<section class="card pairc"><h2>Pair another device</h2><p class="muted">On the other phone or laptop, scan this with the camera and open the link.</p>' +
        '<div class="qr">' + qrSvg(l) + '</div>' +
        '<button class="btn small" data-sync="copy">Copy pairing link</button><p class="muted" id="copyMsg"></p>' +
        '<p class="muted">Keep this private: anyone with it can see and change brew progress.</p></section>';
      h += '<details class="more"><summary>Unpair this device ▾</summary><button class="btn small" data-sync="unpair">Unpair this device</button>' +
        '<p class="muted">Progress stays on this device; it just stops sharing.</p></details>';
    } else {
      h += '<section class="card"><h2>Sync between devices</h2>' + (bad ? '<p class="check">⚠️ That pairing link didn’t work. Try the link from the Setup tab again.</p>' : '') +
        '<p class="syncline"><span class="sdot off"></span><b>Not paired</b></p>' +
        '<p class="muted">This device keeps its own progress. To share it, open the pairing link from the Setup tab of your Brew Sync sheet, or scan the QR code on a device that’s already paired.</p>' +
        '<label class="lbl" for="pairIn">Or paste the pairing link</label><div class="adj"><input type="text" id="pairIn" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://…#pair=…">' +
        '<button class="btn small" data-sync="paste" style="width:auto;padding:0 18px">Pair</button></div></section>';
    }
    h += '<p><a class="btn small" href="#">◀ Back to recipes</a></p>';
    app.innerHTML = h;
  }
  function syncAct(a) {
    if (a === "now") Sync.run();
    if (a === "copy") {
      var l = Sync.link(), m = document.getElementById("copyMsg");
      (navigator.clipboard ? navigator.clipboard.writeText(l) : Promise.reject()).then(function () { m.textContent = "Copied. Send it to yourself privately."; }, function () { m.textContent = l; });
    }
    if (a === "unpair" && confirm("Stop syncing on this device?")) { Sync.unpair(); render(); }
    if (a === "paste") {
      var v = (document.getElementById("pairIn") || {}).value || "", m2 = v.match(/pair=([A-Za-z0-9_-]+)/);
      document.activeElement && document.activeElement.blur();
      location.hash = (m2 && Sync.pair(m2[1])) ? "sync" : "sync&bad=1"; render();
    }
  }
  function qrSvg(text) {
    if (typeof qrcode !== "function") return '<p class="muted">QR code unavailable; use Copy instead.</p>';
    var q = qrcode(0, "L"); q.addData(text); q.make();
    var n = q.getModuleCount(), d = "";
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (q.isDark(y, x)) d += "M" + (x + 4) + " " + (y + 4) + "h1v1h-1z";
    return '<svg viewBox="0 0 ' + (n + 8) + ' ' + (n + 8) + '" role="img" aria-label="Pairing QR code" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="' + d + '" fill="#1F1A17"/></svg>';
  }

  // ---------- gravity readings and fermentation ----------
  function parseSG(v) {
    v = String(v || "").trim().replace(",", "."); if (!v) return null;
    var n = parseFloat(v); if (!isFinite(n)) return null;
    if (n >= 990 && n <= 1200) n = n / 1000; else if (n > 0 && n < 200 && v.indexOf(".") < 0) n = 1 + n / 1000;
    return n >= 0.98 && n <= 1.2 ? Math.round(n * 10000) / 10000 : null;
  }
  function sg3(n) { return (+n).toFixed(3); }
  function dayLabel(ts) { var d = new Date(ts); return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }); }
  function gravCard(r, st, gid, title, hint) {
    var g = st.grav[gid];
    return '<section class="card grav"><h2>' + esc(title) + '</h2>' + (hint ? '<p class="muted">' + esc(hint) + '</p>' : '') +
      (g ? '<p class="gsaved"><b>' + sg3(g.sg) + '</b> saved ' + esc(dayLabel(g.at)) + ' ' + hm(g.at) + '</p>' : '') +
      '<div class="adj"><input type="text" inputmode="decimal" id="g-' + esc(gid) + '" placeholder="1.0xx" aria-label="' + esc(title) + '" value="">' +
      '<button class="btn small" data-grav="' + esc(gid) + '" data-gact="save" style="width:auto;padding:0 18px">' + (g ? "Update" : "Save") + '</button></div>' +
      (g ? '<button class="linkbtn" data-grav="' + esc(gid) + '" data-gact="del">Remove this reading</button>' : '') + '</section>';
  }
  // Tilt calibration: offset = hydrometer reading minus the Tilt's own reading around that time. Saved with the brew (synced).
  function calAct(r, a) {
    var st = load(r.id), msg = document.getElementById("calMsg");
    if (a === "clear") { delete st.grav.cal; renderLater = false; save(r.id, st); render(); return; }
    var m = manualReadings(st).pop(), c = Sync.readings(r.id), raw = (c && c.info && c.info.points) || [];
    if (!m) { msg.textContent = "Add a hydrometer reading first (above), then press this."; return; }
    var near = raw.filter(function (p) { return Math.abs(p[0] - m.at) <= 90 * 60000; }).map(function (p) { return p[1]; }).sort(function (x, y) { return x - y; });
    if (!near.length) { msg.textContent = "No Tilt reading within 90 minutes of that hydrometer reading. Take a fresh hydrometer reading while the Tilt is logging, then try again."; return; }
    var mid = near.length >> 1, tilt = near.length % 2 ? near[mid] : (near[mid - 1] + near[mid]) / 2;
    st.grav.cal = { off: Math.round((m.sg - tilt) * 10000) / 10000, at: Date.now(), ref: m.sg, tilt: Math.round(tilt * 10000) / 10000 };
    renderLater = false; save(r.id, st); render();
  }
  function manualReadings(st) {
    return Object.keys(st.grav).filter(function (k) { return k !== "og" && k !== "cal"; }).map(function (k) { return { id: k, sg: st.grav[k].sg, at: st.grav[k].at }; }).sort(function (a, b) { return a.at - b.at; });
  }
  function signed(n) { return (n >= 0 ? "+" : "−") + Math.abs(n).toFixed(3); }
  function gravAct(r, gid, a) {
    if (gid === "cal") { calAct(r, a); return; }
    var st = load(r.id);
    if (a === "del") { if (!confirm("Remove this reading?")) return; delete st.grav[gid]; }
    else {
      var inp = document.getElementById("g-" + gid), v = parseSG(inp && inp.value);
      if (v === null) { if (inp) { inp.classList.add("bad"); inp.focus(); } return; }
      if (gid === "new") gid = "m-" + Date.now();
      st.grav[gid] = { sg: v, at: Date.now() };
      if (inp) inp.blur();
    }
    renderLater = false; save(r.id, st); render();
  }
  function recipeChecks(r) {
    var nm = (r.name + " " + (r.short || "")).toLowerCase();
    return (DATA.upcoming || []).filter(function (u) { return /gravity/i.test(u.what) && nm.indexOf(String(u.beer).toLowerCase()) >= 0; });
  }
  function fgTarget(r) { var v = parseFloat((r.targets || {}).FG); return v > 0.9 ? v : null; }
  // "Gravity stable" (an estimate): smoothed readings (hourly medians, then a 6-hour median) move 0.001 or less across the last 48 h,
  // with at least 36 h of readings and no gap over 6 h. Hydrometer only: two readings 44 h+ apart within 0.001.
  function stability(pts, manual, fg) {
    function med(a) { a = a.slice().sort(function (x, y) { return x - y; }); var m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
    var res = { state: "none" };
    if (pts.length) {
      var hrs = {}, keys;
      pts.forEach(function (p) { var h = Math.floor(p[0] / 3600000); (hrs[h] = hrs[h] || []).push(p[1]); });
      keys = Object.keys(hrs).map(Number).sort(function (a, b) { return a - b; });
      var H1 = keys.map(function (h) { return { t: h * 3600000, sg: med(hrs[h]) }; });
      // smooth again: median of the hourly medians over the previous 6 hours (Tilt jitters by about ±0.001)
      var H = H1.map(function (x) { return { t: x.t, sg: med(H1.filter(function (y) { return y.t <= x.t && y.t > x.t - 6 * 3600000; }).map(function (y) { return y.sg; })) }; }), last = H[H.length - 1].t;
      var win = H.filter(function (x) { return x.t > last - 48 * 3600000; }), gap = 0;
      for (var i = 1; i < win.length; i++) gap = Math.max(gap, win[i].t - win[i - 1].t);
      var cur = med(H.slice(-3).map(function (x) { return x.sg; }));
      res.cur = cur;
      if (win[win.length - 1].t - win[0].t < 36 * 3600000 || gap > 6 * 3600000) res.state = "wait";
      else {
        var lo = Math.min.apply(null, win.map(function (x) { return x.sg; })), hi = Math.max.apply(null, win.map(function (x) { return x.sg; }));
        res.range = hi - lo;
        res.state = hi - lo <= 0.00105 ? "stable" : "drop";
        var dayAgo = H.filter(function (x) { return x.t <= last - 24 * 3600000; }).pop();
        if (dayAgo) res.perDay = dayAgo.sg - cur;
      }
    } else if (manual.length >= 2) {
      var a = manual[manual.length - 1], b = null;
      for (var j = manual.length - 2; j >= 0; j--) if (a.at - manual[j].at >= 44 * 3600000) { b = manual[j]; break; }
      res.cur = a.sg;
      res.state = b ? (Math.abs(a.sg - b.sg) <= 0.00105 ? "stable" : "drop") : "wait";
    } else if (manual.length) res.cur = manual[0].sg;
    if (res.state === "stable") res.high = fg && res.cur > fg + 0.004;
    return res;
  }
  function fermView(r, st) {
    var paired = !!Sync.cfg(), cache = Sync.readings(r.id), info = cache && cache.info, raw = (info && info.points) || [], fg = fgTarget(r), cfg = r.ferm || {};
    // Calibration: an offset saved from a hydrometer reading wins; else the one in the sheet's Fermenters tab; else none (0) and "uncalibrated".
    var cal = st.grav.cal, sheetOff = info && typeof info.offset === "number" ? info.offset : null;
    var off = cal ? cal.off : (sheetOff !== null ? sheetOff : 0), calibrated = !!cal || sheetOff !== null;
    var pts = raw.map(function (p) { return [p[0], Math.round((p[1] + off) * 10000) / 10000, p[2]]; });
    var manual = manualReadings(st);
    var og = st.grav.og ? st.grav.og.sg : (cfg.og || null), s = stability(pts, manual, fg), lastP = pts[pts.length - 1], lastM = manual[manual.length - 1];
    var curSG = lastP && (!lastM || lastP[0] >= lastM.at) ? { sg: lastP[1], at: lastP[0], src: "Tilt" } : lastM ? { sg: lastM.sg, at: lastM.at, src: "Hydrometer" } : null;
    var h = '<section class="hero ferm"><p class="kick">' + esc(r.fermenter || "Fermenter") + (info && info.colour ? ' · ' + esc(info.colour.charAt(0) + info.colour.slice(1).toLowerCase()) + ' Tilt' : '') + '</p>';
    h += '<div class="fbig"><div><b>' + (curSG ? sg3(curSG.sg) : "–") + '</b><small>gravity</small></div>' +
      '<div><b>' + (lastP && lastP[2] !== null && lastP[2] !== undefined ? lastP[2].toFixed(1) + "°" : "–") + '</b><small>°C</small></div>' +
      '<div><b>' + (fg ? sg3(fg) : "–") + '</b><small>FG target</small></div></div>';
    var stable = s.high ? ["warn", "Stable but high – check it"] : ["ok", "Stable – at target"];
    if (s.state === "stable" && !calibrated && curSG && curSG.src === "Tilt") stable = ["warn", "Looks stable – but Tilt uncalibrated"];
    var flag = { stable: stable, drop: ["", "Still dropping"], wait: ["", "Too early to tell"], none: ["", "No readings yet"] }[s.state];
    h += '<p class="flag ' + flag[0] + '">' + flag[1] + ' <em>estimate</em></p>';
    if (info && info.colour) h += '<p class="flag ' + (calibrated ? "ok" : "warn") + '">' + (calibrated ? "Tilt offset " + signed(off) + (cal ? " (from hydrometer)" : " (set in the sheet)") : "Uncalibrated Tilt – offset 0") + '</p>';
    h += '<p class="meta">' + (curSG ? esc(curSG.src) + ' · ' + esc(dayLabel(curSG.at)) + ' ' + hm(curSG.at) : 'Add a reading below') +
      (og && curSG && (calibrated || curSG.src === "Hydrometer") ? ' · ABV ≈ ' + ((og - curSG.sg) * 131.25).toFixed(1) + '% (estimate)' : '') + '</p></section>';
    var marks = (cfg.markers || []).map(function (m) { return { at: new Date(m.date + "T12:00:00").getTime(), short: m.short || m.label, label: m.label, date: m.date }; });
    h += '<section class="card"><h2>Gravity and temperature</h2>' + chartSvg(pts, manual, fg, { og: og, marks: marks }) +
      '<p class="legend"><span class="lg g"></span>Gravity <span class="lg t"></span>Temp <span class="lg f"></span>FG target' + (og ? ' <span class="lg o"></span>OG' : '') + ' <span class="lg m"></span>Hydrometer</p>' +
      (marks.length ? '<p class="plan"><b>Plan:</b> ' + marks.map(function (m) { return esc(dayLabel(new Date(m.date + "T12:00:00").getTime()).replace(/,? \d{4}$/, "")) + " " + esc(m.label.toLowerCase()); }).join(" · ") + '</p>' : '') +
      '<p class="muted">' + (!paired ? 'Pair this device to see Tilt readings. <a href="#sync">Sync settings</a>' :
        info && info.colour ? 'Tilt readings: averaged per hour after the first 48 hours. Updated ' + hm(cache.at) + '.' :
        cache ? 'No Tilt linked to this brew yet: put its colour in the Fermenters tab of the Brew Sync sheet.' : 'Loading Tilt readings…') +
      ' “Stable” means less than 0.001 change over 48 hours; check with a hydrometer before kegging.</p></section>';
    if (info && info.colour) {
      h += '<section class="card calc"><h2>Calibrate the Tilt</h2><p class="muted">' + (calibrated ? 'Offset ' + signed(off) + ' is added to every Tilt reading for this brew.' : 'Not calibrated yet, so the graph shows the Tilt’s raw readings.') +
        ' Add a hydrometer reading below while the Tilt is logging, then press the button: the offset is the hydrometer reading minus the Tilt’s.</p>' +
        '<button class="btn small" data-grav="cal" data-gact="set">Set offset from my latest hydrometer reading</button>' +
        (cal ? '<p class="muted">Set from hydrometer ' + sg3(cal.ref) + ' vs Tilt ' + sg3(cal.tilt) + ', ' + esc(dayLabel(cal.at)) + ' ' + hm(cal.at) + '.</p><button class="linkbtn" data-grav="cal" data-gact="clear">Clear offset</button>' : '') +
        '<p class="muted" id="calMsg"></p></section>';
    }
    recipeChecks(r).forEach(function (u) { h += gravCard(r, st, "chk-" + u.date, u.label + " · " + u.what, ""); });
    h += gravCard(r, st, "new", "Add a hydrometer reading now", "");
    h += gravCard(r, st, "og", "Original gravity (OG)", (cfg.og ? "Hydrometer OG " + cfg.og.toFixed(3) + (r.targets && r.targets.OG ? " (target " + r.targets.OG + ")" : "") + "." : r.targets && r.targets.OG ? "Target " + r.targets.OG + "." : ""));
    if (manual.length) {
      h += '<section class="card"><h2>Hydrometer readings</h2><ul class="steps">';
      manual.slice().reverse().forEach(function (m) { h += '<li><span>' + esc(dayLabel(m.at)) + ' ' + hm(m.at) + '</span><span class="tm"><b>' + sg3(m.sg) + '</b></span></li>'; });
      h += '</ul></section>';
    }
    return h;
  }
  function hourly(pts) { // hourly median gravity and mean temperature, for a calm line
    var by = {}, out = [];
    pts.forEach(function (p) { var h = Math.floor(p[0] / 3600000); (by[h] = by[h] || []).push(p); });
    Object.keys(by).map(Number).sort(function (a, b) { return a - b; }).forEach(function (h) {
      var a = by[h], g = a.map(function (p) { return p[1]; }).sort(function (x, y) { return x - y; }), m = g.length >> 1;
      var c = a.filter(function (p) { return p[2] !== null && p[2] !== undefined; });
      out.push([a[a.length - 1][0], g.length % 2 ? g[m] : (g[m - 1] + g[m]) / 2, c.length ? c.reduce(function (s, p) { return s + p[2]; }, 0) / c.length : null]);
    });
    return out;
  }
  function chartSvg(pts, manual, fg, x) {
    x = x || {};
    var floor = Date.now() - 60 * 86400000; // never stretch the chart past 60 days (e.g. a reading with a bad date)
    pts = hourly(pts.filter(function (p) { return p[0] >= floor; }));
    manual = manual.filter(function (m) { return m.at >= floor && m.at <= Date.now() + 3600000; });
    var all = pts.map(function (p) { return p[0]; }).concat(manual.map(function (m) { return m.at; }));
    if (!all.length) return '<div class="nochart">No readings yet</div>';
    var marks = (x.marks || []).filter(function (m) { return m.at > Math.min.apply(null, all) - 86400000 && m.at < Math.min.apply(null, all) + 60 * 86400000; });
    var W = 360, H = 210, L = 44, R = 34, T = 10, B = 26, now = Date.now();
    var t0 = Math.min.apply(null, all), t1 = Math.max(now, Math.max.apply(null, all), marks.length ? Math.max.apply(null, marks.map(function (m) { return m.at; })) + 10 * 3600000 : 0);
    if (t1 - t0 < 6 * 3600000) t0 = t1 - 6 * 3600000;
    var sgs = pts.map(function (p) { return p[1]; }).concat(manual.map(function (m) { return m.sg; }));
    if (fg) sgs.push(fg);
    if (x.og) sgs.push(x.og);
    var lo = Math.floor((Math.min.apply(null, sgs) - 0.002) * 500) / 500, hi = Math.ceil((Math.max.apply(null, sgs) + 0.002) * 500) / 500;
    var temps = pts.map(function (p) { return p[2]; }).filter(function (c) { return c !== null && c !== undefined; });
    var clo = temps.length ? Math.floor(Math.min.apply(null, temps) - 2) : 0, chi = temps.length ? Math.ceil(Math.max.apply(null, temps) + 2) : 1;
    function X(t) { return (L + (t - t0) / (t1 - t0) * (W - L - R)).toFixed(1); }
    function Y(v) { return (T + (hi - v) / (hi - lo) * (H - T - B)).toFixed(1); }
    function YC(c) { return (T + (chi - c) / (chi - clo) * (H - T - B)).toFixed(1); }
    var s = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Gravity and temperature chart">';
    var step = (hi - lo) > 0.03 ? 0.01 : (hi - lo) > 0.012 ? 0.004 : 0.002;
    for (var v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) {
      s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" class="gl"/><text x="' + (L - 4) + '" y="' + (+Y(v) + 4) + '" class="ax" text-anchor="end">' + v.toFixed(3) + '</text>';
    }
    if (temps.length) [clo, Math.round((clo + chi) / 2), chi].forEach(function (c) { s += '<text x="' + (W - R + 4) + '" y="' + (+YC(c) + 4) + '" class="ax t">' + c + '°</text>'; });
    var d0 = new Date(t0); d0.setHours(0, 0, 0, 0); var days = (t1 - t0) / 86400000, every = days > 10 ? 3 : days > 5 ? 2 : 1;
    for (var dd = d0.getTime() + 86400000, i = 0; dd < t1; dd += 86400000, i++) {
      if (i % every) continue;
      s += '<line x1="' + X(dd) + '" x2="' + X(dd) + '" y1="' + T + '" y2="' + (H - B) + '" class="gl v"/><text x="' + X(dd) + '" y="' + (H - 8) + '" class="ax" text-anchor="middle">' + new Date(dd).toLocaleDateString("en-GB", { weekday: "short" }) + '</text>';
    }
    if (fg) s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(fg) + '" y2="' + Y(fg) + '" class="fgl"/><text x="' + (L + 4) + '" y="' + (+Y(fg) - 5) + '" class="ax f">FG target ' + fg.toFixed(3) + '</text>';
    if (x.og) s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(x.og) + '" y2="' + Y(x.og) + '" class="ogl"/><text x="' + (L + 4) + '" y="' + (+Y(x.og) + 12) + '" class="ax o">OG ' + x.og.toFixed(3) + '</text>';
    marks.forEach(function (m) {
      s += '<line x1="' + X(m.at) + '" x2="' + X(m.at) + '" y1="' + T + '" y2="' + (H - B) + '" class="mk"/>' +
        '<text transform="translate(' + (+X(m.at) - 3) + ' ' + (T + 3) + ') rotate(-90)" text-anchor="end" class="ax mt">' + esc(m.short) + '</text>';
    });
    var tp = pts.filter(function (p) { return p[2] !== null && p[2] !== undefined; });
    if (tp.length > 1) s += '<polyline class="tl" points="' + tp.map(function (p) { return X(p[0]) + "," + YC(p[2]); }).join(" ") + '"/>';
    if (pts.length > 1) s += '<polyline class="sgl" points="' + pts.map(function (p) { return X(p[0]) + "," + Y(p[1]); }).join(" ") + '"/>';
    else if (pts.length) s += '<circle class="sgd" cx="' + X(pts[0][0]) + '" cy="' + Y(pts[0][1]) + '" r="3"/>';
    manual.forEach(function (m) { s += '<circle class="md" cx="' + X(m.at) + '" cy="' + Y(m.sg) + '" r="5"/>'; });
    return s + '</svg>';
  }

  // ---------- actions ----------
  function act(name, r) {
    var st = load(r.id), step = r.steps[st.cur], now = Date.now();
    switch (name) {
      case "main":
        if (!step) break;
        if (!st.starts[step.id]) { st.starts[step.id] = now; delete st.ends[step.id]; }
        else {
          st.ends[step.id] = now; st.cur++;
          var nx = r.steps[st.cur];
          if (nx && !st.starts[nx.id]) st.starts[nx.id] = now; // next step starts as this one ends
          window.scrollTo(0, 0);
        }
        break;
      case "skip": st.cur = Math.min(st.cur + 1, r.steps.length); window.scrollTo(0, 0); break;
      case "back":
        if (st.cur <= 0) break;
        if (step && st.starts[step.id]) { // undo: the step we leave goes back to not started
          var ran = (now - st.starts[step.id]) / 60000;
          if (ran > 2 && !confirm("Go back? This clears the " + step.title + " timer (running " + Math.round(ran) + " min).")) return;
          delete st.starts[step.id]; delete st.ends[step.id]; clearAlerts(st, step);
        }
        st.cur--; delete st.ends[r.steps[st.cur].id]; break;
      case "clear": if (step && confirm("Clear the start time for " + step.title + "?")) { delete st.starts[step.id]; delete st.ends[step.id]; clearAlerts(st, step); } break;
      case "minus1": case "minus5": case "plus1":
        if (!step) break;
        if (!st.starts[step.id]) st.starts[step.id] = now;
        st.starts[step.id] += (name === "plus1" ? 1 : name === "minus1" ? -1 : -5) * 60000;
        if (st.starts[step.id] > now) st.starts[step.id] = now;
        clearAlerts(st, step); break;
      case "setstart":
        if (!step) break;
        var v = (document.getElementById("startAt") || {}).value || "";
        var m = v.match(/^(\d{1,2}):(\d{2})/); if (!m) break;
        var d = new Date(); d.setHours(+m[1], +m[2], 0, 0);
        if (d.getTime() > now + 60000) d.setDate(d.getDate() - 1); // a time later than now means last night
        st.starts[step.id] = d.getTime(); delete st.ends[step.id];
        clearAlerts(st, step); break;
      case "untick": st.ticks = {}; break;
      case "reset":
        if (!confirm("Reset all steps, times and ticks for " + r.name + "?")) return;
        if (Sync.cfg()) { save(r.id, fix({ _reset: Sync.stamp() })); } else localStorage.removeItem(KEY + r.id);
        render(); return;
    }
    save(r.id, st); render();
  }
  function clearAlerts(st, step) { Object.keys(st.alerted).forEach(function (k) { if (k.indexOf(step.id + ":") === 0) delete st.alerted[k]; }); }

  document.addEventListener("click", function (e) {
    unlockAudio(); requestWake();
    var el = e.target.closest("[data-go],[data-tab],[data-act],[data-jump],[data-grav],[data-sync]");
    if (!el) return;
    var o = route(), r = o.r && recipe(o.r);
    if (el.hasAttribute("data-sync")) { e.preventDefault(); syncAct(el.getAttribute("data-sync")); return; }
    if (el.hasAttribute("data-grav")) { e.preventDefault(); if (r) gravAct(r, el.getAttribute("data-grav"), el.getAttribute("data-gact")); return; }
    if (el.hasAttribute("data-go")) { go(el.getAttribute("data-go"), "step"); return; }
    if (el.hasAttribute("data-tab")) { go(o.r, el.getAttribute("data-tab")); return; }
    if (!r) return;
    if (el.hasAttribute("data-jump")) { var st = load(r.id); st.cur = +el.getAttribute("data-jump"); save(r.id, st); go(r.id, "step"); return; }
    e.preventDefault(); act(el.getAttribute("data-act"), r);
  });
  document.addEventListener("change", function (e) {
    var el = e.target;
    if (el.id === "wakeT") { setPref("wake", el.checked); el.checked ? requestWake() : releaseWake(); return; }
    if (el.id === "soundT") { setPref("sound", el.checked); return; }
    if (el.hasAttribute("data-tick")) {
      var r = recipe(route().r); if (!r) return;
      var st = load(r.id), k = el.getAttribute("data-tick");
      if (el.checked) st.ticks[k] = 1; else delete st.ticks[k];
      save(r.id, st); el.parentNode.classList.toggle("on", el.checked);
    }
  });
  document.getElementById("homeLink").addEventListener("click", function (e) { e.preventDefault(); go(""); });
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") { requestWake(); render(); } });
  window.addEventListener("hashchange", render);
  window.addEventListener("storage", function (e) { if (!e.key || e.key.indexOf(KEY + "sync") !== 0) render(); }); // another tab changed it
  document.addEventListener("focusout", function () { setTimeout(function () { if (renderLater && !typingNow()) { renderLater = false; render(); } }, 50); });
  setInterval(tick, 1000);
  Sync.start();

  fetch("recipes.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (d) { DATA = d; render(); requestWake(); })
    .catch(function (err) { app.innerHTML = '<section class="card"><h2>Couldn’t load recipes</h2><p>' + esc(err.message || err) + '. Check your signal and reload.</p></section>'; });
  tick();
})();
