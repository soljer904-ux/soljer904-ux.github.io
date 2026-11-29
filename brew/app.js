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
  function fix(s) { s.cur = s.cur || 0; s.starts = s.starts || {}; s.ends = s.ends || {}; s.ticks = s.ticks || {}; s.alerted = s.alerted || {}; return s; }
  function save(id, s) { s.saved = Date.now(); localStorage.setItem(KEY + id, JSON.stringify(s)); }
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
      (r ? '<button class="btn small" data-act="reset">Reset this brew day</button>' : '') + '</section>';
  }

  function tabs(r, t) {
    function b(k, l) { return '<button role="tab" aria-selected="' + (t === k) + '" data-tab="' + k + '">' + l + '</button>'; }
    return '<div class="tabs" role="tablist">' + b("step", "Now") + b("all", "Steps") + b("ing", "Ingredients") + '</div>';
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
    setSub(r);
    if (!r) { home(); return; }
    localStorage.setItem(KEY + "last", r.id);
    var st = load(r.id), t = o.t || "step";
    var h = '<h2 id="rname" style="font-size:1.5rem;margin:0 0 8px">' + esc(r.name) + '</h2>' + tabs(r, t);
    h += t === "all" ? allView(r, st) : t === "ing" ? ingView(r, st) : stepView(r, st);
    if (t !== "step") h += settingsCard(r);
    var wasOpen = !!document.querySelector('details.more[open]');
    app.innerHTML = h;
    if (wasOpen) { var dm = document.querySelector('details.more'); if (dm) dm.open = true; }
    wakeStatus();
    tick();
  }

  // Header subtitle: beer name and fermenter on recipe screens, page name on the list.
  function setSub(r) {
    var el = document.getElementById("sub"); if (!el) return;
    el.textContent = r ? (r.short || r.name) + (r.fermenter ? " · " + r.fermenter : "") : "Brew Day";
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
        localStorage.removeItem(KEY + r.id); render(); return;
    }
    save(r.id, st); render();
  }
  function clearAlerts(st, step) { Object.keys(st.alerted).forEach(function (k) { if (k.indexOf(step.id + ":") === 0) delete st.alerted[k]; }); }

  document.addEventListener("click", function (e) {
    unlockAudio(); requestWake();
    var el = e.target.closest("[data-go],[data-tab],[data-act],[data-jump]");
    if (!el) return;
    var o = route(), r = o.r && recipe(o.r);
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
  window.addEventListener("storage", render); // another tab changed it
  setInterval(tick, 1000);

  fetch("recipes.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (d) { DATA = d; render(); requestWake(); })
    .catch(function (err) { app.innerHTML = '<section class="card"><h2>Couldn’t load recipes</h2><p>' + esc(err.message || err) + '. Check your signal and reload.</p></section>'; });
  tick();
})();
