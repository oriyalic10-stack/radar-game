/* תפריט נגישות. מבוסס על התפריט של אתר העזרה.
   ההעדפות נשמרות רק במכשיר (localStorage, מפתח "a11y"). אין בהן שום פרט אישי. */
(function () {
  var KEY = 'a11y';
  var SIZES = [90, 95, 100, 112, 125, 140, 160];
  var CLASSES = {
    contrast: 'a11y-contrast', motion: 'a11y-no-motion', font: 'a11y-font',
    links: 'a11y-links', spacing: 'a11y-spacing', gray: 'a11y-gray'
  };
  var root = document.documentElement;
  var t = {};
  try { t = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { t = {}; }

  function save() { try { localStorage.setItem(KEY, JSON.stringify(t)); } catch (e) {} }
  function isNight() {
    var h = new Date().getHours();
    return (!!t.night || (!!t.auto && (h < 6 || h >= 18))) && !t.contrast;
  }

  // מוחל מיד, לפני שהדף מצויר, כדי שלא יהיה הבהוב
  function applyClasses() {
    var size = SIZES.indexOf(t.size) === -1 ? 100 : t.size;
    root.style.fontSize = size === 100 ? '' : size + '%';
    Object.keys(CLASSES).forEach(function (k) { root.classList.toggle(CLASSES[k], !!t[k]); });
    root.classList.toggle('a11y-night', isNight());
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', root.classList.contains('a11y-night') ? '#121028' : '#f3f1ff');
  }
  applyClasses();

  var ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="4.6" r="2"/><path d="M5 8.6h14M12 8.6V14M12 14l-3.4 6.4M12 14l3.4 6.4"/></svg>';

  var PANEL =
    '<div class="a11y-head">' +
      '<h2 id="a11yTitle">נגישות</h2>' +
      '<button type="button" class="a11y-close" data-a11y-close aria-label="סגירה"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg></button>' +
    '</div>' +
    '<div class="a11y-row"><span class="a11y-label">גודל טקסט</span>' +
      '<div class="a11y-size">' +
        '<button type="button" id="a11yMinus" aria-label="הקטנת טקסט">A−</button>' +
        '<output id="a11ySizeVal" aria-live="polite">100%</output>' +
        '<button type="button" id="a11yPlus" aria-label="הגדלת טקסט">A+</button>' +
      '</div></div>' +
    '<div class="a11y-row a11y-col"><span class="a11y-label" id="a11yDnLabel">מצב תצוגה</span>' +
      '<div class="a11y-seg" role="radiogroup" aria-labelledby="a11yDnLabel">' +
        '<button type="button" role="radio" data-a11y-mode="day">יום</button>' +
        '<button type="button" role="radio" data-a11y-mode="night">לילה</button>' +
        '<button type="button" role="radio" data-a11y-mode="auto">אוטומטי</button>' +
      '</div>' +
      '<p class="a11y-hint">אוטומטי: יום 06:00–18:00, לילה בשאר השעות.</p>' +
      '<p class="a11y-hint" id="a11yDnNote" hidden>ניגודיות גבוהה פעילה. בחירה בלילה או באוטומטי תכבה אותה.</p>' +
    '</div>' +
    '<div class="a11y-grid">' +
      '<button type="button" class="a11y-opt" data-a11y-toggle="contrast">ניגודיות גבוהה</button>' +
      '<button type="button" class="a11y-opt" data-a11y-toggle="motion">עצירת אנימציות</button>' +
      '<button type="button" class="a11y-opt" data-a11y-toggle="font">גופן פשוט</button>' +
      '<button type="button" class="a11y-opt" data-a11y-toggle="links">הדגשת קישורים</button>' +
      '<button type="button" class="a11y-opt" data-a11y-toggle="spacing">ריווח טקסט מוגדל</button>' +
      '<button type="button" class="a11y-opt" data-a11y-toggle="gray">גווני אפור</button>' +
    '</div>' +
    '<button type="button" class="a11y-read" id="a11yRead" aria-pressed="false" hidden>הקראת הדף</button>' +
    '<p class="a11y-status" id="a11yStatus" role="status" aria-live="polite"></p>' +
    '<button type="button" class="a11y-reset" data-a11y-reset>איפוס הגדרות</button>' +
    '<a class="a11y-statement" data-a11y-statement href="#">הצהרת נגישות</a>';

  function init() {
    var base = document.body.getAttribute('data-base') || '';

    var fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'a11y-fab';
    fab.id = 'a11yFab';
    fab.setAttribute('aria-haspopup', 'dialog');
    fab.setAttribute('aria-expanded', 'false');
    fab.setAttribute('aria-controls', 'a11yPanel');
    fab.setAttribute('aria-label', 'תפריט נגישות');
    fab.innerHTML = ICON;

    var panel = document.createElement('div');
    panel.className = 'a11y-panel';
    panel.id = 'a11yPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'a11yTitle');
    panel.tabIndex = -1;
    panel.hidden = true;
    panel.innerHTML = PANEL;
    panel.querySelector('[data-a11y-statement]').href = base + 'accessibility/';

    document.body.append(fab, panel);

    var q = function (s) { return panel.querySelector(s); };
    var modes = Array.prototype.slice.call(panel.querySelectorAll('[data-a11y-mode]'));

    function render() {
      applyClasses();
      var size = SIZES.indexOf(t.size) === -1 ? 100 : t.size;
      var i = SIZES.indexOf(size);
      q('#a11ySizeVal').textContent = size + '%';
      q('#a11yMinus').disabled = i === 0;
      q('#a11yPlus').disabled = i === SIZES.length - 1;
      var mode = t.night ? 'night' : t.auto ? 'auto' : 'day';
      modes.forEach(function (b) {
        var on = b.getAttribute('data-a11y-mode') === mode;
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.tabIndex = on ? 0 : -1;
      });
      q('#a11yDnNote').hidden = !t.contrast;
      panel.querySelectorAll('[data-a11y-toggle]').forEach(function (b) {
        b.setAttribute('aria-pressed', t[b.getAttribute('data-a11y-toggle')] ? 'true' : 'false');
      });
    }

    function open() { panel.hidden = false; fab.setAttribute('aria-expanded', 'true'); panel.focus(); }
    function close(refocus) {
      if (panel.hidden) return;
      panel.hidden = true;
      fab.setAttribute('aria-expanded', 'false');
      if (refocus) fab.focus();
    }

    fab.addEventListener('click', function () { panel.hidden ? open() : close(true); });
    document.querySelectorAll('[data-a11y-open]').forEach(function (b) { b.addEventListener('click', open); });
    q('[data-a11y-close]').addEventListener('click', function () { close(true); });

    document.addEventListener('keydown', function (e) {
      if (panel.hidden) return;
      if (e.key === 'Escape') { close(true); return; }
      if (e.key === 'Tab') { // הפוקוס נשאר בתוך החלונית
        var f = Array.prototype.filter.call(
          panel.querySelectorAll('button,a[href],input,select,textarea,[tabindex]'),
          function (el) { return !el.disabled && !el.hidden && el.offsetParent !== null && el.tabIndex !== -1; }
        );
        if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    document.addEventListener('click', function (e) {
      if (!panel.hidden && !e.target.closest('#a11yPanel') && !e.target.closest('#a11yFab') && !e.target.closest('[data-a11y-open]')) close(false);
    });

    function step(d) {
      var cur = SIZES.indexOf(t.size === undefined ? 100 : t.size);
      var n = Math.min(SIZES.length - 1, Math.max(0, cur + d));
      t.size = SIZES[n];
      if (t.size === 100) delete t.size;
      save(); render();
    }
    q('#a11yMinus').addEventListener('click', function () { step(-1); });
    q('#a11yPlus').addEventListener('click', function () { step(1); });

    panel.querySelectorAll('[data-a11y-toggle]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-a11y-toggle');
        if (t[k]) delete t[k];
        else {
          t[k] = true;
          if (k === 'contrast') { delete t.night; delete t.auto; }
        }
        save(); render();
      });
    });

    function setMode(m) {
      delete t.night; delete t.auto;
      if (m !== 'day') { t[m] = true; delete t.contrast; }
      save(); render();
    }
    modes.forEach(function (b, i) {
      b.addEventListener('click', function () { setMode(b.getAttribute('data-a11y-mode')); });
      b.addEventListener('keydown', function (e) {
        var d = 0;
        if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') d = 1;      // בכיוון קריאה מימין לשמאל
        else if (e.key === 'ArrowUp' || e.key === 'ArrowRight') d = -1;
        else if (e.key === 'Home') d = -i;
        else if (e.key === 'End') d = modes.length - 1 - i;
        else return;
        e.preventDefault();
        var next = modes[(i + d + modes.length) % modes.length];
        setMode(next.getAttribute('data-a11y-mode'));
        next.focus();
      });
    });
    setInterval(function () { if (t.auto) render(); }, 30000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && t.auto) render(); });

    q('[data-a11y-reset]').addEventListener('click', function () { t = {}; save(); render(); });

    /* ---------- הקראת הדף ---------- */
    var readBtn = q('#a11yRead');
    var status = q('#a11yStatus');
    var synth = window.speechSynthesis;
    var canRead = !!(synth && window.SpeechSynthesisUtterance);
    var reading = false, run = 0;
    if (canRead) readBtn.hidden = false;

    function setReading(on) {
      reading = on;
      readBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      readBtn.textContent = on ? 'עצירת ההקראה' : 'הקראת הדף';
    }
    function stop() { run++; if (canRead) synth.cancel(); if (reading) setReading(false); }
    function chunks() {
      var main = document.querySelector('main');
      if (!main) return [];
      var out = [];
      main.innerText.split(/\n+/).forEach(function (line) {
        line = line.replace(/\s+/g, ' ').trim();
        while (line.length > 190) {
          var c = line.lastIndexOf(' ', 190);
          if (c < 80) c = 190;
          out.push(line.slice(0, c));
          line = line.slice(c).trim();
        }
        if (line) out.push(line);
      });
      return out;
    }
    function hebrewVoice() {
      var v = synth.getVoices();
      if (!v.length) return { known: false, voice: null };
      var he = v.filter(function (x) { return /^(he|iw)/i.test(x.lang); });
      return { known: true, voice: he[0] || null };
    }
    function whenVoices(fn) {
      if (synth.getVoices().length) return fn();
      var done = false;
      function go() { if (done) return; done = true; synth.removeEventListener('voiceschanged', go); fn(); }
      synth.addEventListener('voiceschanged', go);
      setTimeout(go, 1200);
    }
    function read() {
      status.textContent = '';
      var parts = chunks();
      if (!parts.length) return;
      var my = ++run;
      setReading(true);
      whenVoices(function () {
        if (my !== run) return;
        var hv = hebrewVoice();
        if (hv.known && !hv.voice) { status.textContent = 'אין קול בעברית זמין במכשיר הזה.'; setReading(false); return; }
        (function next(i) {
          if (my !== run) return;
          if (i >= parts.length) { setReading(false); return; }
          var u = new SpeechSynthesisUtterance(parts[i]);
          u.lang = hv.voice ? hv.voice.lang : 'he-IL';
          if (hv.voice) u.voice = hv.voice;
          u.rate = 0.95;
          u.onend = function () { next(i + 1); };
          u.onerror = function (e) {
            if (my !== run || e.error === 'canceled' || e.error === 'interrupted') return;
            status.textContent = 'אין קול בעברית זמין במכשיר הזה.';
            stop();
          };
          synth.speak(u);
        })(0);
      });
    }
    readBtn.addEventListener('click', function () { reading ? stop() : read(); });
    window.addEventListener('pagehide', stop);

    render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
