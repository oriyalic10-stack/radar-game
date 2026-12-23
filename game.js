// מסך המשחק: המפה החיה, הטיימרים, שליחת מיקום, חשיפות, גבולות ו"נתפסתי".
import { ref, set, update, remove, serverTimestamp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-database.js';
import { baseMap, readZone } from './map.js';
import { zoneAtStep, isOutside, distToEdgeM } from './zone.js';
import { timeline, phaseAt, outcome, fmt, ago } from './timeline.js';

const $ = (s) => document.querySelector(s);
const SEEKER_EVERY = 4000;    // ציידים: שליחת מיקום לכל היותר כל 4 שניות
const SEEKER_KEEPALIVE = 15000;
const STALE = 60000;          // מעל דקה בלי עדכון = "לא מחובר"
const BLINK = 16000;          // כמה זמן נקודה של חשיפה מהבהבת (קצת יותר מ-15 שניות, כדי שחשיפה ארוכה לא תהבהב לסירוגין)
const toLL = (pts) => pts.map((p) => [p.lat, p.lng]);

/* ---------- גיאומטריה קטנה ---------- */
const M_LAT = 111320;
function distM(a, b) {
  const x = (b.lng - a.lng) * M_LAT * Math.cos((a.lat * Math.PI) / 180);
  const y = (b.lat - a.lat) * M_LAT;
  return Math.hypot(x, y);
}
function bearing(a, b) {
  const x = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  const y = b.lat - a.lat;
  return ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360; // 0 = צפון, עם כיוון השעון
}
/** מרכז של עיגול שהמתחבא נמצא בתוכו, אבל לא באמצע. רק המרכז הזה נשלח, לא המיקום המדויק. */
function fuzzCenter(p, r) {
  const a = new Uint32Array(2);
  crypto.getRandomValues(a);
  const d = r * 0.7 * Math.sqrt(a[0] / 2 ** 32);
  const ang = (a[1] / 2 ** 32) * 2 * Math.PI;
  return {
    lat: p.lat + (d * Math.cos(ang)) / M_LAT,
    lng: p.lng + (d * Math.sin(ang)) / (M_LAT * Math.cos((p.lat * Math.PI) / 180)),
  };
}

/** 40 שניות / דקה / 2 דקות / דקה ו-30 שניות */
function secText(sec) {
  const m = Math.floor(sec / 60), r = sec % 60;
  const mt = m === 1 ? 'דקה' : `${m} דקות`;
  if (!m) return `${r} שניות`;
  return r ? `${mt} ו-${r} שניות` : mt;
}

function meEl() {
  const w = document.createElement('div');
  w.className = 'me-wrap';
  const arrow = document.createElement('div');
  arrow.className = 'me-arrow';
  const dot = document.createElement('div');
  dot.className = 'me-dot';
  w.append(arrow, dot);
  return w;
}

function seekerViewText(st) {
  if (st.seekerView === 'reveal') return 'את הציידים תראו על המפה רק בחשיפות.';
  if (st.seekerView === 'never') return st.finaleMin > 0 ? 'את הציידים לא תראו על המפה, חוץ מבסוף הדרמטי.' : 'את הציידים לא תראו על המפה.';
  return 'את הציידים תראו על המפה כל הזמן.';
}

/* ---------- צלילים ורטט ---------- */
let audio = null;
function beep(freq = 880, ms = 160, times = 1) {
  if (sessionStorage.getItem('mute') === '1') return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    for (let i = 0; i < times; i++) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      const t0 = audio.currentTime + i * (ms / 1000 + 0.08);
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + ms / 1000);
      o.connect(g).connect(audio.destination);
      o.start(t0);
      o.stop(t0 + ms / 1000 + 0.02);
    }
  } catch { /* אין צליל במכשיר */ }
}
const buzz = (pattern) => { try { navigator.vibrate && navigator.vibrate(pattern); } catch { /* */ } };

function personEl(p, cls) {
  const wrap = document.createElement('div');
  wrap.className = 'pm ' + cls;
  const av = document.createElement('span');
  av.className = 'pm-av';
  if (p.photo) {
    const img = new Image();
    img.src = p.photo;
    img.alt = '';
    av.append(img);
  } else {
    av.textContent = [...(p.name || '?').trim()][0] || '?';
  }
  const name = document.createElement('span');
  name.className = 'pm-name';
  name.textContent = p.label || p.name;
  wrap.append(av, name);
  return wrap;
}

export class GameView {
  constructor({ db, uid, code, now, settingsOf, onEnd, say, kick }) {
    Object.assign(this, { db, uid, code, now, settingsOf, onEnd, say, kick });
    this._st = null;
    this.g = null;
    this.map = null;
    this.zoneLayer = null;
    this.people = new Map();   // uid -> { marker, key }
    this.me = null;            // { lat, lng, acc, t }
    this.meMarker = null;
    this.watch = null;
    this.timer = null;
    this.heart = null;
    this.lastSent = 0;
    this.lastSentPos = null;
    this.prevReveal = null;
    this.prevStep = null;
    this.warnedShrink = -1;
    this.warnedReveal = null;
    this.warnedFinale = false;
    this.prevFinale = null;
    this.seekerSnap = {};
    this.fuzz = null;          // מרכז העיגול בחשיפה הנוכחית
    this.lastRevealType = null;
    this.heading = null;       // לאן אני הולך (מעלות), לפי ה-GPS
    this.headFrom = null;
    this.headAt = 0;
    this.meEl = null;      // איפה הציידים היו בחשיפה האחרונה (למתחבאים, כשהם רואים ציידים רק בחשיפות)
    this.outSince = null;
    this.outDone = false;
    this.wake = null;
    this.ended = false;
    this.fitted = false;
    this.onVis = () => { if (document.visibilityState === 'visible') this.keepAwake(); };
  }

  get myRole() { const p = this.g && this.g.players && this.g.players[this.uid]; return p ? p.role || 'hider' : 'hider'; }
  get st() { return this._st; }

  start(g) {
    this.update(g);
    const L = window.L;
    if (!this.map) {
      this.map = baseMap($('#g-map'), { zoomControl: false });
      L.control.zoom({ position: 'bottomleft' }).addTo(this.map); // למעלה יש כרטיסים והודעות
      this.zoneLayer = L.layerGroup().addTo(this.map);
    }
    requestAnimationFrame(() => this.map.invalidateSize());
    this.drawZone(true);

    if (navigator.geolocation) {
      this.watch = navigator.geolocation.watchPosition(
        (p) => this.onPos({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, t: this.now(), heading: p.coords.heading, speed: p.coords.speed }),
        (e) => this.onPosError(e),
        { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 }
      );
    } else this.banner('המכשיר לא תומך במיקום, אז אי אפשר לשחק ממנו.', true);

    this.timer = setInterval(() => this.tick(), 1000);
    this.heart = setInterval(() => this.heartbeat(), 20000);
    this.heartbeat();
    this.keepAwake();
    document.addEventListener('visibilitychange', this.onVis);
    this.tick();
  }

  stop() {
    if (this.watch !== null && navigator.geolocation) navigator.geolocation.clearWatch(this.watch);
    this.watch = null;
    clearInterval(this.timer);
    clearInterval(this.heart);
    document.removeEventListener('visibilitychange', this.onVis);
    if (this.wake) { this.wake.release().catch(() => {}); this.wake = null; }
    $('#g-out').hidden = true;
    document.body.classList.remove('out-zone');
  }

  /* ---------- נתונים מהשרת ---------- */
  update(g) {
    const prevRole = this.g ? this.myRole : null;
    this.g = g;
    this._st = this.settingsOf(g);
    if (prevRole && prevRole !== this.myRole && this.myRole === 'seeker') {
      this.banner('עכשיו אתם ציידים! תפסו את מי שנשאר.');
      buzz([300, 100, 300]);
      beep(520, 200, 2);
      this.outSince = null;
      this.outDone = false;
      this.sendMine(true);
    }
    if (prevRole && prevRole !== this.myRole && this.myRole === 'out') {
      // יצאתי מהמשחק: המיקום שלי נמחק, ואני רק צופה
      this.outSince = null;
      this.outDone = false;
      remove(ref(this.db, `games/${this.code}/locs/${this.uid}`)).catch(() => {});
      this.banner('יצאתם מהמשחק. אפשר להמשיך לצפות עד הסוף.');
      buzz([300, 100, 300]);
      beep(440, 200, 2);
    }
    if (this.map) { this.drawPeople(); this.renderHud(); }
  }

  /* ---------- מיקום ---------- */
  onPos(pos) {
    this.me = pos;
    this.updateHeading(pos);
    const L = window.L;
    if (this.map) {
      if (!this.meMarker) {
        this.meEl = meEl();
        this.meMarker = L.marker([pos.lat, pos.lng], {
          icon: L.divIcon({ className: '', html: '', iconSize: [44, 44] }),
          interactive: false, keyboard: false, zIndexOffset: 1000,
        }).addTo(this.map);
        this.meMarker.setIcon(L.divIcon({ className: '', html: this.meEl, iconSize: [44, 44], iconAnchor: [22, 22] }));
      } else this.meMarker.setLatLng([pos.lat, pos.lng]);
      this.paintHeading();
    }
    $('#g-gps').hidden = true;
    this.checkBounds();
    if (this.myRole === 'seeker') this.sendMine(false);
    else if (this.hiderLive()) this.sendMine(false, { live: true });
  }

  /** כיוון ההליכה: מה-GPS אם הוא יודע, אחרת לפי שתי נקודות שרחוקות 5 מטר לפחות זו מזו */
  updateHeading(pos) {
    let h = null;
    if (typeof pos.heading === 'number' && !Number.isNaN(pos.heading) && (pos.speed || 0) > 0.6) h = pos.heading;
    else if (this.headFrom && distM(this.headFrom, pos) >= 5 && (pos.acc || 0) < 40) h = bearing(this.headFrom, pos);
    if (h !== null) { this.heading = h; this.headAt = this.now(); this.headFrom = pos; }
    if (!this.headFrom) this.headFrom = pos;
  }

  paintHeading() {
    if (!this.meEl) return;
    const has = this.heading !== null;
    this.meEl.classList.toggle('has-dir', has);
    this.meEl.classList.toggle('still', has && this.now() - this.headAt > 15000); // עומדים: החץ נשאר חלש
    if (has) this.meEl.querySelector('.me-arrow').style.transform = `rotate(${Math.round(this.heading)}deg)`;
  }

  onPosError(e) {
    const msg = e && e.code === 1
      ? 'צריך לאשר גישה למיקום כדי לשחק. אפשר לאשר בהגדרות הדפדפן, בהרשאות של האתר.'
      : 'מחפש את המיקום שלך… עדיף להיות בחוץ.';
    $('#g-gps').textContent = msg;
    $('#g-gps').hidden = false;
  }

  liveOut() {
    return this.myRole === 'hider' && this.outDone && this.st.outAction === 'reveal' && this.outSince !== null;
  }

  inFinale(now = this.now()) {
    return phaseAt(now, this.tl()).finale;
  }

  /** מתחבא שהמיקום שלו נשלח כל הזמן: בסוף הדרמטי, או כשנחשף בגלל יציאה מהאזור */
  hiderLive() {
    return this.myRole === 'hider' && (this.liveOut() || this.inFinale());
  }

  /** שולח את המיקום שלי. ציידים: כל כמה שניות. מתחבאים: רק בחשיפה, או כשהם נחשפים בגלל יציאה. */
  sendMine(force, extra = {}, at = null) {
    if (!this.me || this.ended || this.myRole === 'out') return;
    const now = this.now();
    if (!force) {
      const moved = !this.lastSentPos || Math.hypot(this.me.lat - this.lastSentPos.lat, (this.me.lng - this.lastSentPos.lng) * 0.85) > 0.00004;
      if (now - this.lastSent < SEEKER_EVERY) return;
      if (!moved && now - this.lastSent < SEEKER_KEEPALIVE) return;
    }
    this.lastSent = now;
    this.lastSentPos = { ...this.me };
    const p = at || this.me; // at = מרכז העיגול, כשחושפים עיגול ולא נקודה
    const loc = { lat: p.lat, lng: p.lng, acc: at ? 0 : Math.round(this.me.acc || 0), t: now, ...extra };
    set(ref(this.db, `games/${this.code}/locs/${this.uid}`), loc).catch(() => {});
  }

  /** האם עכשיו חשיפה ארוכה, ומה סוג החשיפה (נקודה או עיגול) */
  revealState(now) {
    const tl = this.tl();
    const ph = phaseAt(now, tl);
    if (ph.phase !== 'playing' || ph.finale || ph.revealIdx < 1) return null;
    const R = tl.hideEnd + ph.revealIdx * tl.revealMs;
    const live = (this.st.revealLiveSec || 0) * 1000;
    if (!live || now >= R + live) return null;
    return { idx: ph.revealIdx, type: this.typeAt(now - R), left: R + live - now };
  }

  typeAt(elapsed) {
    const st = this.st;
    if (st.revealLiveSec > 0 && st.revealSplit && st.revealSplit !== 'none') {
      const first = st.revealSplit === 'circleFirst' ? 'circle' : 'point';
      return elapsed < st.splitSec * 1000 ? first : first === 'circle' ? 'point' : 'circle';
    }
    return st.revealType || 'point';
  }

  sendReveal(force, idx, type) {
    if (type === 'circle') {
      const r = this.st.circleM;
      // אותו מרכז לכל החשיפה, אחרת אפשר לנחש את המיקום מהממוצע. מרכז חדש רק אם יצאתי מהעיגול.
      if (!this.fuzz || this.fuzz.idx !== idx || distM(this.fuzz.c, this.me) > r * 0.9) this.fuzz = { idx, c: fuzzCenter(this.me, r) };
      this.sendMine(force, { r }, this.fuzz.c);
    } else this.sendMine(force);
  }

  heartbeat() {
    if (this.ended) return;
    update(ref(this.db, `games/${this.code}/players/${this.uid}`), { seen: serverTimestamp() }).catch(() => {});
  }

  async keepAwake() {
    try {
      if ('wakeLock' in navigator && document.visibilityState === 'visible' && !this.wake) {
        this.wake = await navigator.wakeLock.request('screen');
        this.wake.addEventListener('release', () => { this.wake = null; });
      }
    } catch { /* לא נתמך או נדחה */ }
  }

  /* ---------- שעון ---------- */
  tick() {
    if (!this.g || this.ended) return;
    const now = this.now();
    const tl = this.tl();
    const ph = phaseAt(now, tl);

    const res = outcome(this.g.players, now, tl, this.g.endedAt);
    if (res) { this.finish(res); return; }

    // חשיפה
    if (this.prevReveal === null) this.prevReveal = ph.revealIdx;
    if (ph.revealIdx > this.prevReveal) {
      this.prevReveal = ph.revealIdx;
      this.snapSeekers();
      const type = this.typeAt(0);
      const long = this.st.revealLiveSec > 0 ? ` החשיפה נמשכת ${secText(this.st.revealLiveSec)}.` : '';
      if (this.myRole === 'hider') {
        if (this.me) { this.sendReveal(true, ph.revealIdx, type); this.lastRevealType = type; }
        this.banner((type === 'circle' ? 'חשיפה! הציידים רואים עיגול שאתם נמצאים בתוכו.' : 'חשיפה! הציידים רואים עכשיו איפה אתם.') + long);
      } else {
        this.banner((type === 'circle' ? 'חשיפה! כל מתחבא נמצא איפשהו בתוך העיגול שלו.' : 'חשיפה! המיקומים של המתחבאים מופיעים על המפה.') + long);
      }
      buzz([200, 100, 200]);
      beep(990, 140, 2);
    }

    // אזהרה לפני חשיפה
    const warnMs = (this.st.warnSec || 0) * 1000;
    if (warnMs && ph.phase === 'playing' && ph.nextReveal && ph.nextReveal - now <= warnMs && this.warnedReveal !== ph.nextReveal) {
      this.warnedReveal = ph.nextReveal;
      const left = Math.round((ph.nextReveal - now) / 1000);
      const when = left >= 55 ? 'בעוד דקה' : `בעוד ${left} שניות`;
      this.banner(this.myRole === 'hider' ? `חשיפה ${when}! אם אתם רוצים לזוז, זה הזמן.` : `חשיפה ${when}.`);
      buzz(120);
      beep(740, 120, 1);
    }

    // הסוף הדרמטי: אזהרה דקה לפני, ואז כולם גלויים
    if (ph.nextFinale && ph.nextFinale > this.tl().hideEnd && ph.nextFinale - now <= 60000 && !this.warnedFinale) {
      this.warnedFinale = true;
      this.banner('בעוד דקה מתחיל הסוף: כולם יראו את כולם עד סוף המשחק!');
      buzz(150);
    }
    if (this.prevFinale === null) this.prevFinale = ph.finale;
    if (ph.finale && !this.prevFinale) {
      this.prevFinale = true;
      this.banner('הסוף! מעכשיו כולם רואים את כולם, עד סוף המשחק.');
      buzz([300, 100, 300, 100, 300]);
      beep(880, 160, 3);
      if (this.myRole === 'hider') this.sendMine(true, { live: true });
    }

    // אזהרה דקה לפני שהאזור קטן
    if (ph.nextShrink && ph.nextShrink - now <= 60000 && this.warnedShrink !== ph.step) {
      this.warnedShrink = ph.step;
      this.banner('האזור יקטן בעוד דקה. הקו המקווקו מראה לאן.');
      buzz(150);
    }
    if (this.prevStep === null) this.prevStep = ph.step;
    if (ph.step !== this.prevStep) {
      this.prevStep = ph.step;
      this.drawZone(false);
      this.banner('האזור קטן!');
      beep(660, 180, 1);
      this.checkBounds();
    }

    // גם כשה-GPS לא מדווח (עומדים במקום), צייד שולח סימן מיקום כל 15 שניות, כדי שלא ייראה "לא מחובר"
    if (this.myRole === 'seeker') this.sendMine(false);
    else if (this.hiderLive()) this.sendMine(false, { live: true });
    else if (this.myRole === 'hider' && this.me) {
      // חשיפה ארוכה: שולחים כל כמה שניות עד שהיא נגמרת
      const rs = this.revealState(now);
      if (rs) {
        const switched = this.lastRevealType !== null && rs.type !== this.lastRevealType;
        if (switched) this.banner(rs.type === 'circle' ? 'עכשיו הציידים רואים רק עיגול שאתם בתוכו.' : 'עכשיו הציידים רואים בדיוק איפה אתם!');
        this.lastRevealType = rs.type;
        this.sendReveal(switched, rs.idx, rs.type);
      } else this.lastRevealType = null;
    }
    this.paintHeading();
    this.checkOutTimer(now);
    this.renderHud(ph, now);
    this.drawPeople();
  }

  tl() { return timeline(this.g.startedAt, this.st); }

  /* ---------- אזור ---------- */
  zoneNow(step) {
    const z = readZone(this.g.zone);
    return zoneAtStep(z, this.st, step);
  }

  drawZone(fit) {
    const L = window.L;
    const now = this.now();
    const ph = phaseAt(now, this.tl());
    const cur = this.zoneNow(ph.step);
    this.zoneLayer.clearLayers();
    L.polygon(toLL(cur), { color: '#6246ea', weight: 3, fillColor: '#6246ea', fillOpacity: 0.08, interactive: false }).addTo(this.zoneLayer);
    if (ph.nextShrink) {
      L.polygon(toLL(this.zoneNow(ph.step + 1)), { color: '#c92a2a', weight: 2, dashArray: '6 6', fill: false, interactive: false }).addTo(this.zoneLayer);
    }
    if (fit && !this.fitted) {
      this.fitted = true;
      this.map.fitBounds(L.latLngBounds(toLL(cur)), { padding: [24, 24] });
    }
  }

  checkBounds() {
    if (!this.me || this.ended || !this.g || this.myRole === 'out') return;
    const ph = phaseAt(this.now(), this.tl());
    const zone = this.zoneNow(ph.step);
    const acc = this.me.acc || 0;
    if (acc > 100) return; // ה-GPS לא מדויק מספיק כדי לשפוט
    const out = isOutside(zone, this.me, this.st.marginM);
    if (out && this.outSince === null) {
      this.outSince = this.now();
      this.outDone = false;
      buzz([400, 200, 400, 200, 400]);
      beep(330, 300, 2);
    } else if (!out && this.outSince !== null) {
      const wasLive = this.liveOut();
      this.outSince = null;
      this.outDone = false;
      $('#g-out').hidden = true;
      document.body.classList.remove('out-zone');
      this.banner('חזרתם לאזור.');
      if (wasLive) this.sendMine(true, { live: this.inFinale() });
    }
  }

  checkOutTimer(now) {
    const box = $('#g-out');
    if (this.outSince === null || this.myRole === 'out') { box.hidden = true; document.body.classList.remove('out-zone'); return; }
    box.hidden = false;
    document.body.classList.add('out-zone');
    const leftMs = this.outSince + this.st.outSec * 1000 - now;
    const seeker = this.myRole === 'seeker';
    const ph = phaseAt(now, this.tl());
    const dist = this.me ? Math.round(distToEdgeM(this.zoneNow(ph.step), this.me)) : null;
    $('#g-out-dist').textContent = dist !== null ? `אתם בערך ${dist} מטר מחוץ לאזור.` : '';

    if (seeker) {
      $('#g-out-text').textContent = 'גם ציידים צריכים להישאר באזור. חזרו פנימה.';
      $('#g-out-timer').textContent = '';
      return;
    }
    if (leftMs > 0) {
      $('#g-out-text').textContent = this.st.outAction === 'seeker' ? 'אם לא תחזרו בזמן, תהפכו לציידים.'
        : this.st.outAction === 'out' ? 'אם לא תחזרו בזמן, תצאו מהמשחק.'
        : this.st.outAction === 'reveal' ? 'אם לא תחזרו בזמן, הציידים יראו את המיקום שלכם כל הזמן.'
        : 'חזרו לאזור.';
      $('#g-out-timer').textContent = fmt(leftMs);
      return;
    }
    $('#g-out-timer').textContent = '';
    if (!this.outDone) {
      this.outDone = true;
      if (this.st.outAction === 'seeker' || this.st.outAction === 'out') {
        update(ref(this.db, `games/${this.code}/players/${this.uid}`), { role: this.st.outAction, caughtAt: serverTimestamp(), how: 'out' }).catch(() => {});
      } else if (this.st.outAction === 'reveal') {
        this.sendMine(true, { live: true });
        buzz([400, 200, 400]);
      }
    }
    $('#g-out-text').textContent = this.st.outAction === 'reveal' ? 'הזמן נגמר. הציידים רואים אתכם עכשיו, עד שתחזרו לאזור.'
      : this.st.outAction === 'warn' ? 'הזמן נגמר. חזרו לאזור.'
      : '';
  }

  /* ---------- שחקנים על המפה ---------- */
  drawPeople() {
    if (!this.map || !this.g) return;
    const L = window.L;
    const now = this.now();
    const players = this.g.players || {};
    const locs = this.g.locs || {};
    const seen = new Set();
    const finale = this.inFinale(now);
    // מה מתחבא רואה מהציידים: כל הזמן, רק מהחשיפה האחרונה, או כלום. בסוף הדרמטי רואים הכול.
    const view = this.myRole === 'hider' && !finale ? this.st.seekerView : 'always';
    for (const [uid, p] of Object.entries(players)) {
      if (uid === this.uid) continue;
      const role = p.role || 'hider';
      if (role === 'out') continue;
      let loc = locs[uid];
      let snap = false;
      if (role === 'seeker' && view !== 'always') {
        if (view === 'never') continue;
        loc = this.seekerSnap[uid];
        snap = true;
      }
      if (!loc) continue;
      const age = now - loc.t;
      let cls, label = p.name;
      if (role === 'seeker' && snap) {
        cls = age < BLINK ? 'seeker blink' : 'seeker old';
        label = `${p.name} · ${ago(age)}`;
      } else if (role === 'seeker') {
        cls = age > STALE ? 'seeker stale' : 'seeker';
        if (age > STALE) label = `${p.name} · לא מחובר`;
      } else {
        // מתחבאים: רק המיקום מהחשיפה האחרונה (או "חי" בסוף הדרמטי, או כשנחשף בגלל יציאה)
        cls = loc.live ? 'hider live' : age < BLINK ? 'hider blink' : 'hider old';
        label = loc.live ? `${p.name} · ${finale ? 'בזמן אמת' : 'מחוץ לאזור'}` : `${p.name} · ${ago(age)}`;
        if (loc.r && !loc.live) { cls += ' area'; label = `${p.name} · בערך כאן · ${ago(age)}`; }
      }
      const key = `${cls}|${label}|${p.photo ? 1 : 0}`;
      seen.add(uid);
      let rec = this.people.get(uid);
      if (!rec) {
        const marker = L.marker([loc.lat, loc.lng], {
          interactive: false, keyboard: false,
          icon: L.divIcon({ className: '', html: '', iconSize: [44, 44] }), // הצורה האמיתית נכנסת מיד אחרי זה
        }).addTo(this.map);
        rec = { marker, key: '' };
        this.people.set(uid, rec);
      }
      rec.marker.setLatLng([loc.lat, loc.lng]);
      // חשיפת עיגול: העיגול מראה איפה המתחבא יכול להיות
      const r = role === 'hider' && loc.r && !loc.live ? loc.r : 0;
      if (r) {
        const style = { radius: r, color: '#087f5b', weight: 2, fillColor: '#12b886', fillOpacity: age < BLINK ? 0.18 : 0.08, dashArray: age < BLINK ? null : '6 6', interactive: false };
        if (!rec.circle) rec.circle = L.circle([loc.lat, loc.lng], style).addTo(this.map);
        else { rec.circle.setLatLng([loc.lat, loc.lng]); rec.circle.setRadius(r); rec.circle.setStyle(style); }
      } else if (rec.circle) { rec.circle.remove(); rec.circle = null; }
      if (rec.key !== key) {
        rec.key = key;
        rec.marker.setIcon(L.divIcon({ className: '', html: personEl({ ...p, label }, cls), iconSize: [44, 44], iconAnchor: [22, 22] }));
      }
    }
    for (const [uid, rec] of this.people) {
      if (!seen.has(uid)) { rec.marker.remove(); if (rec.circle) rec.circle.remove(); this.people.delete(uid); }
    }
  }

  /** בחשיפה: שומרים איפה הציידים היו ברגע הזה (למתחבאים שרואים ציידים רק בחשיפות) */
  snapSeekers() {
    const players = this.g.players || {};
    const locs = this.g.locs || {};
    const snap = {};
    for (const [uid, p] of Object.entries(players)) {
      if (p.role === 'seeker' && locs[uid]) snap[uid] = { ...locs[uid], t: this.now() };
    }
    this.seekerSnap = snap;
  }

  /* ---------- מה שמוצג על המסך ---------- */
  renderHud(ph = phaseAt(this.now(), this.tl()), now = this.now()) {
    const role = this.myRole;
    const seeker = role === 'seeker' || role === 'out'; // צופה רואה כמו צייד
    $('#s-game').dataset.role = role;
    $('#g-role').textContent = role === 'out' ? 'צופה' : seeker ? 'צייד' : 'מתחבא';

    const players = Object.values(this.g.players || {});
    const hiders = players.filter((p) => (p.role || 'hider') === 'hider').length;
    $('#g-left').textContent = hiders === 1 ? 'נשאר מתחבא אחד' : `נשארו ${hiders} מתחבאים`;
    $('#g-end').textContent = `סוף המשחק בעוד ${fmt(ph.left)}`;
    $('#g-shrink').textContent = ph.nextShrink ? `האזור יקטן בעוד ${fmt(ph.nextShrink - now)}` : '';
    $('#g-shrink').hidden = !ph.nextShrink;

    if (ph.phase === 'hiding') {
      $('#g-label').textContent = seeker ? 'יוצאים לחפש בעוד' : 'זמן להתחבא';
      $('#g-timer').textContent = fmt(this.tl().hideEnd - now);
      $('#g-hide').hidden = false;
      $('#g-hide-text').textContent = seeker
        ? 'המתחבאים מתחבאים עכשיו. חכו כאן, ואתם כבר רואים את המפה.'
        : `התחבאו! הציידים יוצאים כשהזמן נגמר. ${seekerViewText(this.st)}`;
    } else {
      $('#g-hide').hidden = true;
      const rs = ph.finale ? null : this.revealState(now);
      if (ph.finale) {
        $('#g-label').textContent = 'כולם גלויים! סוף בעוד';
        $('#g-timer').textContent = fmt(ph.left);
      } else if (rs) {
        $('#g-label').textContent = rs.type === 'circle' ? 'חשיפה בעיגול! נגמרת בעוד' : 'חשיפה! נגמרת בעוד';
        $('#g-timer').textContent = fmt(rs.left);
      } else if (ph.nextReveal) {
        $('#g-label').textContent = seeker ? 'חשיפה בעוד' : 'תיחשפו בעוד';
        $('#g-timer').textContent = fmt(ph.nextReveal - now);
      } else {
        $('#g-label').textContent = 'סוף המשחק בעוד';
        $('#g-timer').textContent = fmt(ph.left);
      }
    }
    $('#g-caught').hidden = role !== 'hider';
    $('#g-stop').hidden = this.g.hostUid !== this.uid;
    this.renderSheet(now);
  }

  renderSheet(now) {
    const ul = $('#g-players');
    if (!ul || $('#g-sheet').hidden) return;
    const rows = Object.entries(this.g.players || {}).map(([uid, p]) => ({ uid, ...p }))
      .sort((a, b) => (a.role === b.role ? 0 : a.role === 'hider' ? -1 : 1));
    ul.replaceChildren(...rows.map((p) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'pname';
      name.textContent = p.name + (p.uid === this.uid ? ' (אני)' : '');
      const role = document.createElement('span');
      role.className = 'badge' + (p.role === 'seeker' || p.role === 'out' ? ' hot' : '');
      role.textContent = p.role === 'out' ? (p.how === 'caught' ? 'נתפס, צופה' : 'יצא מהאזור, צופה')
        : p.role === 'seeker' ? (p.how === 'caught' ? 'נתפס, עכשיו צייד' : p.how === 'out' ? 'יצא מהאזור, עכשיו צייד' : 'צייד') : 'מתחבא';
      li.append(name, role);
      const seen = p.seen || 0;
      if (now - seen > STALE && p.uid !== this.uid) {
        const off = document.createElement('span');
        off.className = 'badge';
        off.textContent = 'לא מחובר';
        li.append(off);
      }
      if (this.g.hostUid === this.uid && p.uid !== this.uid && this.kick) {
        const b = document.createElement('button');
        b.className = 'kick';
        b.type = 'button';
        b.textContent = 'הוצאה';
        b.setAttribute('aria-label', `להוציא את ${p.name} מהמשחק`);
        b.addEventListener('click', () => this.kick(p.uid, p.name));
        li.append(b);
      }
      return li;
    }));
  }

  banner(text, sticky = false) {
    const b = $('#g-banner');
    b.textContent = text;
    b.hidden = false;
    this.say(text);
    clearTimeout(this.bannerT);
    if (!sticky) this.bannerT = setTimeout(() => { b.hidden = true; }, 5000);
  }

  /* ---------- פעולות ---------- */
  async caught() {
    if (this.myRole !== 'hider') return;
    const out = this.st.caughtAction === 'out';
    if (!confirm(out ? 'נגעו בכם? לחיצה על אישור מוציאה אתכם מהמשחק, ותוכלו להמשיך לצפות.' : 'נגעו בכם? לחיצה על אישור הופכת אתכם לציידים.')) return;
    await update(ref(this.db, `games/${this.code}/players/${this.uid}`), { role: out ? 'out' : 'seeker', caughtAt: serverTimestamp(), how: 'caught' });
  }

  centerMe() {
    if (this.me) this.map.setView([this.me.lat, this.me.lng], Math.max(this.map.getZoom(), 17));
    else this.banner('עוד לא נמצא המיקום שלך.');
  }

  finish(result) {
    if (this.ended) return;
    this.ended = true;
    const snapshot = JSON.parse(JSON.stringify(this.g));
    this.stop();
    // המיקום שלי נמחק מיד בסוף המשחק
    remove(ref(this.db, `games/${this.code}/locs/${this.uid}`)).catch(() => {});
    buzz([300, 150, 300, 150, 600]);
    beep(result === 'hiders' ? 784 : 523, 220, 3);
    this.onEnd(result, snapshot);
  }
}

