import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  getAuth, signInAnonymously, connectAuthEmulator, setPersistence, browserSessionPersistence
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  getDatabase, connectDatabaseEmulator, ref, get, set, update, remove,
  onValue, onDisconnect, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-database.js';
import { firebaseConfig } from './firebase-config.js';
import { ZonePreview, ZoneEditor, normPts, readZone, zoneMissing, locate, editorStatus, EDITOR_TEXT } from './map.js';
import { areaM2, areaText, contains, isOutside, polyInside, stageCount } from './zone.js';
import { GameView } from './game.js';
import { timeline } from './timeline.js';

/* ---------- חיבור ---------- */
const HOST = location.hostname;
const EMU = !firebaseConfig || /^(localhost|127\.0\.0\.1|192\.168\.|10\.)/.test(HOST);
const cfg = EMU
  ? { apiKey: 'demo-key', projectId: 'demo-radar', databaseURL: `http://${HOST}:9000?ns=demo-radar-default-rtdb` }
  : firebaseConfig;

const app = initializeApp(cfg);
const auth = getAuth(app);
const db = getDatabase(app);
if (EMU) {
  connectAuthEmulator(auth, `http://${HOST}:9099`, { disableWarnings: true });
  connectDatabaseEmulator(db, HOST, 9000);
}

/* ---------- קבועים ---------- */
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // בלי I, O, 0, 1 שמתבלבלים
const DEFAULTS = {
  durationMin: 45, hideMin: 5, revealEveryMin: 5,
  seekers: 0,
  shrinkMode: 'center', shrinkEveryMin: 10, shrinkPct: 25, minPct: 10,
  outSec: 60, outAction: 'seeker', marginM: 20,
  seekerView: 'always', caughtAction: 'seeker', warnSec: 30, finaleMin: 5,
  revealType: 'point', circleM: 100, revealLiveSec: 0, revealSplit: 'none', splitSec: 30,
};

/* ---------- מצב ---------- */
const S = {
  uid: null,
  name: sessionStorage.getItem('name') || '',
  photo: sessionStorage.getItem('photo') || '',
  code: null,
  game: null,
  unsub: null,
  inLobby: false,
  settingsBuilt: false,
  editing: false,
  preview: null,
  editor: null,
  meShown: false,
  view: null,       // GameView בזמן משחק
  ended: false,
  introDone: false,
  offset: 0,        // ההפרש בין השעון בטלפון לשעון השרת
};
const serverNow = () => Date.now() + S.offset;
const mins = (n) => (n === 1 ? 'דקה אחת' : `${n} דקות`);

/* ---------- עזרים ---------- */
const $ = (s) => document.querySelector(s);
const gameRef = (code) => ref(db, `games/${code}`);
const meRef = () => ref(db, `games/${S.code}/players/${S.uid}`);

function show(id) {
  const target = $('#' + id);
  if (!target.hidden) return; // כבר מוצג: בלי לקפוץ למעלה ובלי אנימציה מחדש
  document.querySelectorAll('main > section, #boot').forEach((el) => { el.hidden = el !== target; });
  window.scrollTo(0, 0);
}
function say(text) { $('#live').textContent = text; }
function showMsg(text) { $('#m-text').textContent = text; show('s-msg'); }

function newCode() {
  const a = new Uint32Array(6);
  crypto.getRandomValues(a);
  return Array.from(a, (n) => CODE_CHARS[n % CODE_CHARS.length]).join('');
}
function cleanCode(v) { return (v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); }
function firstLetter(name) { return [...(name || '?').trim()][0] || '?'; }

function avatar(p) {
  const el = document.createElement('span');
  el.className = 'avatar';
  el.setAttribute('aria-hidden', 'true');
  if (p.photo) {
    const img = new Image();
    img.src = p.photo;
    img.alt = '';
    el.append(img);
  } else {
    el.textContent = firstLetter(p.name);
  }
  return el;
}

function seekerCount(n, setting) {
  if (n < 2) return 1;
  const auto = Math.max(1, Math.round(n / 5));
  return Math.min(setting > 0 ? setting : auto, n - 1);
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const r = new Uint32Array(1);
    crypto.getRandomValues(r);
    const j = r[0] % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ---------- תמונה: מוקטנת בטלפון לעיגול קטן ---------- */
async function shrinkPhoto(file) {
  const bmp = await createImageBitmap(file);
  const size = 96;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const side = Math.min(bmp.width, bmp.height);
  c.getContext('2d').drawImage(
    bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size
  );
  bmp.close?.();
  let url = c.toDataURL('image/jpeg', 0.75);
  if (url.length > 20000) url = c.toDataURL('image/jpeg', 0.45);
  if (url.length > 20000) throw new Error('big');
  return url;
}

function paintMyPhoto() {
  const img = $('#photo-img');
  const has = !!S.photo;
  img.hidden = !has;
  if (has) img.src = S.photo;
  $('#photo-initial').hidden = has;
  $('#photo-initial').textContent = S.name ? firstLetter(S.name) : '+';
  $('#photo-btn').classList.toggle('has', has);
  $('#photo-clear').hidden = !has;
}

/* ---------- מסך פתיחה ---------- */
function initHome() {
  $('#name').value = S.name;
  paintMyPhoto();

  $('#name').addEventListener('input', () => {
    S.name = $('#name').value.trim();
    sessionStorage.setItem('name', S.name);
    paintMyPhoto();
  });
  $('#photo-btn').addEventListener('click', () => $('#photo-file').click());
  $('#photo-file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      S.photo = await shrinkPhoto(f);
      sessionStorage.setItem('photo', S.photo);
      paintMyPhoto();
    } catch {
      $('#home-err').textContent = 'לא הצלחתי לטעון את התמונה. אפשר לנסות תמונה אחרת, או בלי תמונה.';
    }
  });
  $('#photo-clear').addEventListener('click', () => {
    S.photo = '';
    sessionStorage.removeItem('photo');
    paintMyPhoto();
  });

  $('#code').addEventListener('input', () => { $('#code').value = cleanCode($('#code').value); });
  $('#code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#join').click(); });
  $('#create').addEventListener('click', () => guard(createGame));
  $('#join').addEventListener('click', () => guard(() => joinGame(cleanCode($('#code').value))));

  const fromLink = cleanCode(new URLSearchParams(location.search).get('g'));
  if (fromLink) $('#code').value = fromLink;
}

async function guard(fn) {
  const err = $('#home-err');
  err.textContent = '';
  if (!S.name) { err.textContent = 'כתבו שם לפני שממשיכים.'; $('#name').focus(); return; }
  $('#create').disabled = $('#join').disabled = true;
  try { await fn(); }
  catch (e) { console.error(e); err.textContent = 'משהו השתבש. בדקו את החיבור לאינטרנט ונסו שוב.'; }
  finally { $('#create').disabled = $('#join').disabled = false; }
}

/* ---------- יצירה והצטרפות ---------- */
async function createGame() {
  let code = null;
  for (let i = 0; i < 5 && !code; i++) {
    const c = newCode();
    if (!(await get(gameRef(c))).exists()) code = c;
  }
  if (!code) throw new Error('no code');
  await set(gameRef(code), {
    hostUid: S.uid,
    status: 'lobby',
    createdAt: serverTimestamp(),
    settings: { ...DEFAULTS },
  });
  await enter(code);
}

async function joinGame(code) {
  if (code.length !== 6) { $('#home-err').textContent = 'הקוד צריך להיות 6 תווים.'; return; }
  await enter(code);
}

async function enter(code, quiet = false) {
  const snap = await get(gameRef(code));
  const g = snap.val();
  const fail = (t) => {
    sessionStorage.removeItem('code');
    if (quiet) show('s-home'); else $('#home-err').textContent = t;
  };
  if (!g) return fail('לא נמצא משחק עם הקוד הזה.');
  const mine = g.players && g.players[S.uid];
  if (g.banned && g.banned[S.uid]) return fail('אי אפשר להצטרף למשחק הזה.');
  if (g.status !== 'lobby' && !mine) return fail('המשחק הזה כבר התחיל.');
  if (g.locked && !mine && !(g.known && g.known[S.uid])) return fail('החדר נעול. מי שיצר את המשחק צריך לפתוח אותו כדי שתוכלו להצטרף.');

  S.code = code;
  sessionStorage.setItem('code', code);
  history.replaceState(null, '', `?g=${code}`);
  if (g.status === 'lobby') await writeMe(mine && mine.wants);
  listen();
}

async function writeMe(wants = false) {
  // קודם "רשומים בחדר" (זה מה שמאפשר לחזור לחדר נעול אחרי שהחיבור נפל), ואז הפרטים
  await set(ref(db, `games/${S.code}/known/${S.uid}`), true);
  const p = { name: S.name, wants: !!wants, joinedAt: serverTimestamp() };
  if (S.photo) p.photo = S.photo;
  await set(meRef(), p);
  // בלובי: מי שהחיבור שלו נפל יוצא מהרשימה, וחוזר כשהוא מתחבר שוב
  await onDisconnect(meRef()).remove();
  S.inLobby = true;
}

function listen() {
  stopListening();
  S.unsub = onValue(gameRef(S.code), (snap) => onGame(snap.val()), (e) => {
    console.error(e);
    leaveLocal('החיבור למשחק נותק.');
  });
}
function stopListening() {
  if (S.unsub) S.unsub();
  S.unsub = null;
}

/* ---------- עדכון מהשרת ---------- */
function onGame(g) {
  if (S.ended) {
    // במסך הסיום לא מגיבים יותר לשינויים, חוץ מהזמנה לסיבוב הבא
    if (g && g.next && g.hostUid !== S.uid) { S.next = g.next; $('#e-next').hidden = false; }
    return;
  }
  if (!g) { leaveLocal('המשחק בוטל או הסתיים.'); return; }
  S.game = g;
  const me = g.players && g.players[S.uid];
  if (g.banned && g.banned[S.uid]) { leaveLocal('מי שיצר את המשחק הוציא אותך מהמשחק.'); return; }

  if (g.status === 'lobby') {
    renderLobby(g, me);
    if (!S.editing) {
      show('s-lobby');
      updateZoneCard(g);
    }
    return;
  }
  if (S.editing) closeEditor(false);

  // המשחק התחיל: מפסיקים להוציא מהרשימה כשהחיבור נופל
  if (S.inLobby) {
    S.inLobby = false;
    onDisconnect(meRef()).cancel().catch(() => {});
  }
  if (!me) { leaveLocal(S.view ? 'יצאת מהמשחק.' : 'המשחק התחיל בלי שהספקת להצטרף.'); return; }
  if (typeof g.startedAt !== 'number') return; // שעת ההתחלה עוד לא הגיעה מהשרת

  if (!S.view) {
    S.view = new GameView({
      db, uid: S.uid, code: S.code, now: serverNow, settingsOf,
      onEnd: showEnd, say, kick: kickPlayer,
    });
    // מסך התפקיד מוצג רק בהתחלה, לא אחרי רענון באמצע המשחק
    const fresh = serverNow() - g.startedAt < 30000 && !sessionStorage.getItem('intro-' + S.code);
    if (fresh && !S.introDone) {
      renderRole(me.role || 'hider', settingsOf(g));
      show('s-role');
      S.introT = setTimeout(enterGame, 8000);
      S.view.update(g);
      return;
    }
    S.introDone = true;
    enterGame();
    return;
  }
  S.view.update(g);
}

function enterGame() {
  clearTimeout(S.introT);
  if (!S.view || !S.game || S.ended) return;
  S.introDone = true;
  sessionStorage.setItem('intro-' + S.code, '1');
  document.body.classList.add('in-game');
  show('s-game');
  if (!S.view.map) S.view.start(S.game);
}

/* ---------- סוף משחק ---------- */
function showEnd(result, g) {
  S.ended = true;
  document.body.classList.remove('in-game');
  document.body.classList.add('in-end');
  const st = settingsOf(g);
  const seekersWin = result === 'seekers';
  $('#s-end').dataset.win = result;
  $('#e-title').textContent = result === 'stopped' ? 'המשחק הסתיים' : seekersWin ? 'הציידים ניצחו!' : 'המתחבאים ניצחו!';
  $('#e-sub').textContent = result === 'stopped' ? 'מי שיצר את המשחק סיים אותו לפני הזמן.'
    : seekersWin ? 'כל המתחבאים נתפסו.' : `עברו ${mins(st.durationMin)} ולא תפסו את כולם.`;

  const start = timeline(g.startedAt, st).hideEnd;
  const rows = Object.entries(g.players || {}).map(([uid, p]) => ({ uid, ...p }));
  const minute = (t) => Math.max(0, Math.round((t - start) / 60000));
  const order = (p) => ((p.role || 'hider') === 'hider' ? -1 : p.caughtAt ? p.caughtAt : Infinity);
  rows.sort((a, b) => order(b) - order(a));
  $('#e-list').replaceChildren(...rows.map((p) => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'pname';
    name.textContent = p.name + (p.uid === S.uid ? ' (אני)' : '');
    const b = document.createElement('span');
    b.className = 'badge' + ((p.role || 'hider') === 'hider' ? '' : ' hot');
    b.textContent = (p.role || 'hider') === 'hider' ? (result === 'stopped' ? 'לא נתפס' : 'לא נתפס!')
      : p.how === 'caught' ? `נתפס בדקה ${minute(p.caughtAt)}`
      : p.how === 'out' ? `יצא מהאזור בדקה ${minute(p.caughtAt)}`
      : 'צייד מההתחלה';
    li.append(name, b);
    return li;
  }));
  // עוד סיבוב: האזור וההגדרות נשמרים רק בזיכרון של הטלפון של מי שיצר את המשחק, עד שעוזבים את המסך
  S.last = host0(g) ? { settings: settingsOf(g), zone: g.zone || null } : null;
  $('#e-again').hidden = !S.last;
  $('#e-next').hidden = true;
  show('s-end');

  // 20 שניות אחרי הסוף כל טלפון מוחק את עצמו. ההמתנה היא כדי שכל הטלפונים יספיקו לראות מי ניצח.
  const code = S.code;
  const host = g.hostUid === S.uid;
  setTimeout(async () => {
    try {
      if (host) await remove(gameRef(code));
      else {
        await remove(ref(db, `games/${code}/players/${S.uid}`));
        const left = await get(ref(db, `games/${code}/players`));
        if (!left.exists()) await remove(gameRef(code));
      }
    } catch { /* המשחק כבר נמחק */ }
    $('#e-del').textContent = 'המיקום והפרטים שלך נמחקו מהשרת.';
  }, 20000);
}

const host0 = (g) => g && g.hostUid === S.uid;

async function againGame() {
  const last = S.last;
  const old = S.code;
  if (!last) return;
  $('#e-again').disabled = true;
  try {
    let code = null;
    for (let i = 0; i < 5 && !code; i++) {
      const c = newCode();
      if (!(await get(gameRef(c))).exists()) code = c;
    }
    if (!code) throw new Error('no code');
    const game = { hostUid: S.uid, status: 'lobby', createdAt: serverTimestamp(), settings: last.settings };
    if (last.zone) game.zone = last.zone;
    await set(gameRef(code), game);
    await set(ref(db, `games/${old}/next`), code).catch(() => {}); // השחקנים שעוד במסך הסיום יקבלו הזמנה
    leaveLocal(null);
    await enter(code);
  } catch (e) {
    console.error(e);
    $('#e-del').textContent = 'לא הצלחתי לפתוח סיבוב חדש. בדקו את החיבור ונסו שוב.';
  } finally {
    $('#e-again').disabled = false;
  }
}

async function joinNext() {
  const code = S.next;
  if (!code) return;
  leaveLocal(null);
  try { await enter(code); } catch (e) { console.error(e); $('#home-err').textContent = 'לא הצלחתי להצטרף לסיבוב החדש.'; }
}

/* ---------- לובי ---------- */
function renderLobby(g, me) {
  const isHost = g.hostUid === S.uid;
  const players = Object.entries(g.players || {})
    .map(([uid, p]) => ({ uid, ...p }))
    .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));

  $('#l-code').textContent = S.code;
  $('#l-count').textContent = `(${players.length})`;
  $('#wants').checked = !!(me && me.wants);

  const ul = $('#l-players');
  ul.replaceChildren(...players.map((p) => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'pname';
    name.textContent = p.name + (p.uid === S.uid ? ' (אני)' : '');
    li.append(avatar(p), name);
    if (p.uid === g.hostUid) li.append(badge('יצר את המשחק'));
    if (p.wants) li.append(badge('רוצה להיות צייד', true));
    if (isHost && p.uid !== S.uid) li.append(kickButton(p));
    return li;
  }));

  $('#lock').hidden = !isHost;
  $('#lock').textContent = g.locked ? 'פתיחת החדר' : 'נעילת החדר';
  $('#lock').setAttribute('aria-pressed', String(!!g.locked));
  $('#l-locked').hidden = !g.locked;
  $('#l-locked').textContent = isHost
    ? 'החדר נעול: שחקנים חדשים לא יכולים להצטרף. מי שכבר בפנים יכול לחזור אם החיבור שלו נפל.'
    : 'החדר נעול: שחקנים חדשים לא יכולים להצטרף.';

  renderSettings(g, isHost, players.length);

  $('#start').hidden = !isHost;
  $('#l-wait').hidden = isHost;
  if (isHost) {
    const st = settingsOf(g);
    const missing = zoneMissing(readZone(g.zone), st);
    const ok = players.length >= 2 && !missing;
    $('#start').disabled = !ok;
    $('#start').textContent = ok ? 'התחלת המשחק'
      : missing === 'zone' ? 'צריך לסמן אזור משחק'
      : missing === 'focus' ? 'צריך לסמן נקודת יעד'
      : missing === 'final' ? 'צריך לסמן אזור סופי'
      : 'צריך לפחות 2 שחקנים';
  }
}

const settingsOf = (g) => ({ ...DEFAULTS, ...((g && g.settings) || {}) });

/* ---------- אזור המשחק בלובי ---------- */
function updateZoneCard(g) {
  const isHost = g.hostUid === S.uid;
  const st = settingsOf(g);
  const z = readZone(g.zone);
  const has = z.pts.length >= 3;
  const missing = zoneMissing(z, st);

  $('#z-edit').hidden = !isHost;
  $('#z-edit').textContent = has ? 'עריכת האזור' : 'סימון האזור';
  $('#z-focus').hidden = !isHost || !has || st.shrinkMode !== 'point';
  $('#z-focus').textContent = z.focus ? 'עריכת נקודת היעד' : 'סימון נקודת יעד';
  $('#z-final').hidden = !isHost || !has || st.shrinkMode !== 'final';
  $('#z-final').textContent = z.final.length >= 3 ? 'עריכת האזור הסופי' : 'סימון אזור סופי';

  $('#z-area').textContent = has ? areaText(areaM2(z.pts)) : '';
  const who = isHost ? 'עוד לא סימנת' : 'מי שיצר את המשחק עוד לא סימן';
  let text = '';
  if (missing === 'zone') text = isHost ? 'עוד לא סימנת אזור. צריך לסמן אזור לפני שמתחילים.' : 'מי שיצר את המשחק עוד לא סימן אזור.';
  else if (missing === 'focus') text = `${who} את נקודת היעד שאליה האזור יצטמצם.`;
  else if (missing === 'final') text = `${who} את האזור הסופי.`;
  else {
    const K = stageCount(st);
    text = K ? `האזור יקטן ${K} פעמים במשחק, ${SHRINK_TEXT[st.shrinkMode]}. הקווים המקווקווים מראים ${K <= 6 ? 'את השלבים' : 'חלק מהשלבים'}.` : 'האזור לא מצטמצם במשחק הזה.';
  }
  $('#z-empty').textContent = text;

  const mapEl = $('#l-map');
  mapEl.hidden = !has && !S.meShown;
  if (mapEl.hidden || !window.L) return;
  if (!S.preview) S.preview = new ZonePreview(mapEl);
  S.preview.setZone(z, st);
}

const SHRINK_TEXT = {
  center: 'לכיוון המרכז',
  point: 'לכיוון נקודת היעד',
  final: 'עד האזור הסופי',
  none: '',
};

async function showMyLocation() {
  const msg = $('#z-me-msg');
  msg.textContent = 'מחפש את המיקום שלך…';
  try {
    const p = await locate();
    S.meShown = true;
    if (S.game) updateZoneCard(S.game);
    if (!S.preview) S.preview = new ZonePreview($('#l-map'));
    S.preview.showMe(p);
    const pts = S.game ? normPts(S.game.zone) : [];
    let where = '';
    if (pts.length >= 3) {
      const margin = settingsOf(S.game).marginM;
      where = contains(pts, p) ? ' אתם בתוך האזור.'
        : !isOutside(pts, p, margin) ? ' אתם קצת מעבר לקו, אבל בתוך המרווח.'
        : ' אתם מחוץ לאזור.';
    }
    msg.textContent = `המיקום שלך מוצג רק אצלך ולא נשלח לאף אחד. דיוק: בערך ${Math.round(p.acc)} מטר.${where}`;
  } catch (e) {
    msg.textContent = e.message;
  }
}

/* ---------- עורך האזור ---------- */
function openEditor(mode = 'zone') {
  if (!S.game || S.game.hostUid !== S.uid || !window.L) return;
  const z = readZone(S.game.zone);
  if (mode !== 'zone' && z.pts.length < 3) return;
  S.editing = true;
  document.body.classList.add('editing');
  const tx = EDITOR_TEXT[mode];
  $('#ze-title').textContent = tx.title;
  $('#ze-help').textContent = tx.help;
  $('#ze-add').textContent = tx.add;
  $('#ze-save').textContent = tx.save;
  $('#ze-undo').hidden = mode === 'focus';
  $('#s-zone').dataset.mode = mode;
  show('s-zone');
  if (!S.editor) {
    S.editor = new ZoneEditor($('#ze-map'), (info) => {
      const st = editorStatus(info);
      const el = $('#ze-status');
      el.textContent = st.text;
      el.classList.toggle('bad', st.bad);
      $('#ze-save').disabled = !info.valid;
      $('#ze-undo').disabled = info.n === 0;
      $('#ze-undo').textContent = info.sel !== null && info.sel !== undefined ? `מחיקת פינה ${info.sel + 1}` : 'ביטול פינה';
      $('#ze-clear').disabled = info.n === 0;
    });
  }
  S.editor.open(mode, z, settingsOf(S.game));
  if (mode === 'zone' && !z.pts.length) S.editor.goToMe().catch(() => {}); // בלי אישור מיקום נשארים במפת הארץ
}

function closeEditor(back = true) {
  S.editing = false;
  document.body.classList.remove('editing');
  if (back && S.game) {
    show('s-lobby');
    updateZoneCard(S.game);
  }
}

const clean = (pts) => pts.map((p) => ({ lat: p.lat, lng: p.lng }));

async function saveZone() {
  const ed = S.editor;
  const info = ed.info();
  if (!info.valid) return;
  $('#ze-save').disabled = true;
  const zref = ref(db, `games/${S.code}/zone`);
  let note = '';
  try {
    if (ed.mode === 'zone') {
      // אם נקודת היעד או האזור הסופי כבר לא בתוך האזור החדש, הם נמחקים
      const old = readZone(S.game.zone);
      const upd = { pts: clean(ed.pts) };
      if (old.focus && !contains(ed.pts, old.focus)) { upd.focus = null; note = 'נקודת היעד נמחקה כי היא כבר לא בתוך האזור. צריך לסמן אותה מחדש.'; }
      if (old.final.length >= 3 && !polyInside(old.final, ed.pts)) { upd.final = null; note = 'האזור הסופי נמחק כי הוא כבר לא בתוך האזור. צריך לסמן אותו מחדש.'; }
      await update(zref, upd);
    } else if (ed.mode === 'final') {
      await set(ref(db, `games/${S.code}/zone/final`), { pts: clean(ed.pts) });
    } else {
      await set(ref(db, `games/${S.code}/zone/focus`), clean(ed.pts)[0]);
    }
    closeEditor();
    $('#z-me-msg').textContent = note;
    say(note || 'נשמר');
  } catch (e) {
    console.error(e);
    $('#ze-status').textContent = 'לא הצלחתי לשמור. בדקו את החיבור ונסו שוב.';
    $('#ze-status').classList.add('bad');
    $('#ze-save').disabled = false;
  }
}

/* ---------- הוצאת שחקן ונעילת החדר (רק מי שיצר את המשחק) ---------- */
function kickButton(p) {
  const b = document.createElement('button');
  b.className = 'kick';
  b.type = 'button';
  b.textContent = 'הוצאה';
  b.setAttribute('aria-label', `להוציא את ${p.name} מהמשחק`);
  b.addEventListener('click', () => kickPlayer(p.uid, p.name));
  return b;
}

async function kickPlayer(uid, name) {
  if (!S.game || S.game.hostUid !== S.uid || uid === S.uid) return;
  if (!confirm(`להוציא את ${name} מהמשחק? הוא לא יוכל להצטרף שוב למשחק הזה.`)) return;
  try {
    await update(gameRef(S.code), {
      [`banned/${uid}`]: true,
      [`known/${uid}`]: null,
      [`players/${uid}`]: null,
      [`locs/${uid}`]: null,
    });
    say(`${name} הוצא מהמשחק`);
  } catch (e) {
    console.error(e);
    const t = 'לא הצלחתי להוציא את השחקן. נסו שוב.';
    if (S.view) S.view.banner(t); else $('#lobby-err').textContent = t;
  }
}

async function toggleLock() {
  if (!S.game || S.game.hostUid !== S.uid) return;
  await set(ref(db, `games/${S.code}/locked`), !S.game.locked)
    .catch(() => { $('#lobby-err').textContent = 'לא הצלחתי לשנות. נסו שוב.'; });
}

async function stopGame() {
  if (!S.game || S.game.hostUid !== S.uid || S.game.status === 'lobby') return;
  if (!confirm('לסיים את המשחק עכשיו, לכל השחקנים?')) return;
  await set(ref(db, `games/${S.code}/endedAt`), serverTimestamp())
    .catch(() => S.view && S.view.banner('לא הצלחתי לסיים. נסו שוב.'));
}

function badge(text, hot = false) {
  const b = document.createElement('span');
  b.className = 'badge' + (hot ? ' hot' : '');
  b.textContent = text;
  return b;
}

/* ---------- הגדרות ---------- */
// לכל הגדרה: אפשרויות מהירות, ו"אחר…" שפותח שדה למספר מדויק (אם יש custom)
const shrinks = (st) => st.shrinkMode === 'center' || st.shrinkMode === 'point';
const longReveal = (st) => st.revealLiveSec > 0;
const split = (st) => longReveal(st) && st.revealSplit !== 'none';
const usesCircle = (st) => st.revealType === 'circle' || split(st);
const SETTING_GROUPS = [
  { title: 'זמנים', fields: [
    { key: 'durationMin', label: 'משך המשחק, אחרי ההתחבאות', opts: [30, 45, 60, 90], unit: 'דקות', custom: [5, 240] },
    { key: 'hideMin', label: 'זמן התחבאות', opts: [3, 5, 10], unit: 'דקות', custom: [1, 30] },
    { key: 'revealEveryMin', label: 'המתחבאים נחשפים כל', opts: [3, 5, 10], unit: 'דקות', custom: [1, 30] },
  ] },
  { title: 'ציידים ומתחבאים', fields: [
    { key: 'seekers', label: 'מספר ציידים בהתחלה', opts: [[0, 'אוטומטי (1 לכל 5 שחקנים)'], 1, 2, 3], unit: 'ציידים', custom: [1, 50] },
    { key: 'seekerView', label: 'המתחבאים רואים את הציידים', opts: [['always', 'כל הזמן'], ['reveal', 'רק בחשיפות'], ['never', 'אף פעם']] },
    { key: 'caughtAction', label: 'מי שנתפס', opts: [['seeker', 'הופך לצייד'], ['out', 'יוצא מהמשחק וצופה']] },
  ] },
  { title: 'חשיפות', fields: [
    { key: 'revealLiveSec', label: 'כמה זמן נמשכת חשיפה', opts: [[0, 'רגע אחד (מיקום אחד)'], [30, '30 שניות, בזמן אמת'], [60, 'דקה, בזמן אמת'], [120, '2 דקות, בזמן אמת']], unit: 'שניות, בזמן אמת', custom: [10, 600] },
    { key: 'revealType', label: 'מה הציידים רואים בחשיפה', opts: [['point', 'נקודה מדויקת'], ['circle', 'עיגול שהמתחבא נמצא בתוכו']], show: (st) => !split(st) },
    { key: 'revealSplit', label: 'לחלק את החשיפה לשני חלקים', opts: [['none', 'לא, כל החשיפה אותו דבר'], ['circleFirst', 'קודם עיגול, ואחר כך נקודה מדויקת'], ['pointFirst', 'קודם נקודה מדויקת, ואחר כך עיגול']], show: longReveal },
    { key: 'splitSec', label: 'אורך החלק הראשון', opts: [[15, '15 שניות'], [30, '30 שניות'], [60, 'דקה']], unit: 'שניות', custom: [5, 600], show: split },
    { key: 'circleM', label: 'גודל העיגול (מהמרכז לקצה)', opts: [[50, '50 מטר'], [100, '100 מטר'], [200, '200 מטר']], unit: 'מטר', custom: [20, 1000], show: usesCircle },
    { key: 'warnSec', label: 'אזהרה לפני חשיפה', opts: [[0, 'בלי אזהרה'], [15, '15 שניות לפני'], [30, '30 שניות לפני'], [60, 'דקה לפני']], unit: 'שניות לפני', custom: [5, 300] },
  ] },
  { title: 'סוף המשחק', fields: [
    { key: 'finaleMin', label: 'סוף דרמטי: בדקות האחרונות כולם רואים את כולם כל הזמן', opts: [[0, 'בלי סוף דרמטי'], [3, '3 דקות אחרונות'], [5, '5 דקות אחרונות'], [10, '10 דקות אחרונות']], unit: 'דקות אחרונות', custom: [1, 60] },
  ] },
  { title: 'הצטמצמות האזור', fields: [
    { key: 'shrinkMode', label: 'איך האזור מצטמצם', opts: [['center', 'לכיוון המרכז'], ['point', 'לכיוון נקודה שמסמנים'], ['final', 'לאזור סופי שמסמנים'], ['none', 'בלי הצטמצמות']] },
    { key: 'shrinkEveryMin', label: 'כל כמה זמן', opts: [5, 10, 15], unit: 'דקות', custom: [1, 120], show: (st) => st.shrinkMode !== 'none' },
    { key: 'shrinkPct', label: 'בכמה הוא קטן בכל פעם', opts: [[10, '10%'], [25, 'רבע (25%)'], [50, 'חצי (50%)']], unit: '%', custom: [1, 90], show: shrinks },
    { key: 'minPct', label: 'הכי קטן שהוא יכול להיות', opts: [[10, '10% מהשטח'], [25, '25% מהשטח']], unit: '% מהשטח', custom: [1, 100], show: shrinks },
  ] },
  { title: 'יציאה מהגבולות', fields: [
    { key: 'outSec', label: 'זמן לחזור לאזור', opts: [[30, '30 שניות'], [60, 'דקה'], [120, '2 דקות']], unit: 'שניות', custom: [10, 600] },
    { key: 'outAction', label: 'מי שלא חזר בזמן', opts: [['seeker', 'הופך לצייד'], ['out', 'יוצא מהמשחק וצופה'], ['reveal', 'המיקום שלו נחשף לציידים'], ['warn', 'רק אזהרה']] },
    { key: 'marginM', label: 'מרווח מעבר לקו (בגלל סטייה של ה-GPS)', opts: [[0, 'בלי מרווח'], [20, '20 מטר'], [40, '40 מטר']], unit: 'מטר', custom: [0, 200] },
  ] },
];
const FIELDS = SETTING_GROUPS.flatMap((g) => g.fields);
const ONE = { 'דקות': 'דקה אחת', 'ציידים': 'צייד אחד', 'דקות אחרונות': 'הדקה האחרונה', 'שניות': 'שנייה אחת', 'מטר': 'מטר אחד' };
const optList = (f) => f.opts.map((o) => (Array.isArray(o) ? o : [o, o === 1 && ONE[f.unit] ? ONE[f.unit] : `${o} ${f.unit}`]));
const isNum = (f) => typeof DEFAULTS[f.key] === 'number';

function valueText(f, v) {
  const hit = optList(f).find(([x]) => String(x) === String(v));
  if (hit) return hit[1];
  if (Number(v) === 1 && ONE[f.unit]) return ONE[f.unit];
  return `${v} ${f.unit || ''}`.trim();
}

/* ---------- מצבי משחק מוכנים ---------- */
// מספר הציידים והמרווח של ה-GPS תלויים בקבוצה ובמקום, אז מצב משחק לא משנה אותם
const KEEP = ['seekers', 'marginM'];
const PRESETS = [
  { id: 'regular', name: 'רגיל', desc: 'המשחק המאוזן, מתאים לרוב הפעמים.', s: {} },
  { id: 'quick', name: 'מהיר', desc: 'משחק קצר של 20 דקות, עם חשיפות תכופות ואזור שקטן מהר.', s: { durationMin: 20, hideMin: 3, revealEveryMin: 3, shrinkEveryMin: 5, finaleMin: 3, warnSec: 15 } },
  { id: 'hard', name: 'קשה למתחבאים', desc: 'חשיפה כל 3 דקות שנמשכת 30 שניות בזמן אמת, והמתחבאים רואים את הציידים רק בחשיפות.', s: { revealEveryMin: 3, revealLiveSec: 30, seekerView: 'reveal', finaleMin: 10 } },
  { id: 'sneaky', name: 'קשה לציידים', desc: 'בחשיפה הציידים רואים רק עיגול שהמתחבא נמצא בתוכו, לא נקודה מדויקת.', s: { revealType: 'circle', circleM: 100, finaleMin: 3 } },
];
const presetValues = (p, st) => {
  const v = { ...DEFAULTS, ...p.s };
  for (const k of KEEP) v[k] = st[k];
  return v;
};
function currentPreset(st) {
  return PRESETS.find((p) => {
    const v = presetValues(p, st);
    return Object.keys(DEFAULTS).every((k) => String(v[k]) === String(st[k]));
  }) || null;
}
const changed = (st, key) => String(st[key]) !== String(DEFAULTS[key]);

/** שילובים של הגדרות שעלולים להרוס את המשחק. מוצג לכולם בלובי. */
function settingWarnings(st, zone) {
  const w = [];
  const every = mins(st.revealEveryMin);
  if (st.revealEveryMin >= st.durationMin) w.push('החשיפה הראשונה מגיעה רק אחרי סוף המשחק, אז לא תהיה אף חשיפה.');
  if (st.shrinkMode === 'none' && st.revealEveryMin >= 10) w.push(`בלי הצטמצמות ועם חשיפה רק כל ${every}, יהיה לציידים קשה למצוא. המשחק עלול להיות ארוך ומשעמם.`);
  if (st.shrinkMode !== 'none' && stageCount(st) === 0) w.push('הזמן עד שהאזור קטן ארוך מכל המשחק, אז הוא לא יקטן אף פעם.');
  if (longReveal(st) && st.revealLiveSec >= st.revealEveryMin * 60) w.push('החשיפה ארוכה כמו הזמן שבין חשיפות, אז הציידים יראו את המתחבאים כל הזמן.');
  if (split(st) && st.splitSec >= st.revealLiveSec) w.push('החלק הראשון של החשיפה ארוך כמו כל החשיפה, אז החלק השני לא יקרה.');
  if (st.warnSec > 0 && st.warnSec >= st.revealEveryMin * 60) w.push('האזהרה לפני חשיפה ארוכה יותר מהזמן שבין חשיפות.');
  if (st.finaleMin > 0 && st.finaleMin >= st.durationMin) w.push('הסוף הדרמטי ארוך כמו כל המשחק, אז כולם יראו את כולם כל הזמן.');
  if (usesCircle(st) && zone && zone.length >= 3 && Math.PI * st.circleM ** 2 > 0.5 * areaM2(zone)) w.push('העיגול כמעט בגודל כל האזור, אז החשיפה כמעט לא תעזור לציידים.');
  return w;
}

function saveSetting(key, value) {
  update(ref(db, `games/${S.code}/settings`), { [key]: value })
    .catch(() => { $('#lobby-err').textContent = 'לא הצלחתי לשמור את ההגדרה. בדקו שהמספר בטווח.'; });
}

function buildHostSettings(box) {
  // מצב משחק
  const pw = document.createElement('div');
  pw.className = 'field preset';
  const pl = document.createElement('label');
  pl.textContent = 'מצב משחק';
  pl.htmlFor = 'st-preset';
  const ps = document.createElement('select');
  ps.id = 'st-preset';
  for (const p of PRESETS) ps.append(new Option(p.name, p.id));
  const own = new Option('מותאם אישית', 'own');
  own.disabled = true;
  ps.append(own);
  ps.addEventListener('change', () => {
    const p = PRESETS.find((x) => x.id === ps.value);
    if (!p) return;
    update(ref(db, `games/${S.code}/settings`), presetValues(p, settingsOf(S.game)))
      .catch(() => { $('#lobby-err').textContent = 'לא הצלחתי לשמור. נסו שוב.'; });
  });
  const pd = document.createElement('p');
  pd.className = 'hint';
  pd.id = 'st-preset-desc';
  pw.append(pl, ps, pd);
  box.append(pw);

  const adv = document.createElement('details');
  adv.className = 'st-adv';
  adv.id = 'st-adv';
  const sum = document.createElement('summary');
  sum.textContent = 'הגדרות מתקדמות';
  adv.append(sum);
  box.append(adv);

  for (const grp of SETTING_GROUPS) {
    const h = document.createElement('h3');
    h.className = 'st-group';
    h.textContent = grp.title;
    adv.append(h);
    for (const f of grp.fields) {
      const wrap = document.createElement('div');
      wrap.className = 'field';
      wrap.id = 'fw-' + f.key;
      const lab = document.createElement('label');
      lab.htmlFor = 'st-' + f.key;
      const lt = document.createElement('span');
      lt.textContent = f.label;
      const mark = document.createElement('span');
      mark.className = 'badge changed-mark';
      mark.textContent = 'שונה מהרגיל';
      mark.hidden = true;
      lab.append(lt, ' ', mark);
      const row = document.createElement('div');
      row.className = 'st-row';
      const sel = document.createElement('select');
      sel.id = 'st-' + f.key;
      for (const [v, t] of optList(f)) sel.append(new Option(t, v));
      if (f.custom) sel.append(new Option('אחר…', 'custom'));
      row.append(sel);

      let num = null;
      if (f.custom) {
        const box2 = document.createElement('span');
        box2.className = 'st-custom';
        box2.hidden = true;
        num = document.createElement('input');
        num.type = 'number';
        num.inputMode = 'numeric';
        num.min = f.custom[0];
        num.max = f.custom[1];
        num.step = 1;
        num.id = 'stn-' + f.key;
        num.setAttribute('aria-label', `${f.label}, מספר מדויק, בין ${f.custom[0]} ל-${f.custom[1]}`);
        const unit = document.createElement('span');
        unit.className = 'st-unit';
        unit.textContent = f.unit;
        box2.append(num, unit);
        row.append(box2);
        num.addEventListener('change', () => {
          const v = Math.round(Number(num.value));
          if (!Number.isFinite(v)) return;
          const c = Math.min(f.custom[1], Math.max(f.custom[0], v));
          num.value = c;
          saveSetting(f.key, c);
        });
      }
      sel.addEventListener('change', () => {
        if (sel.value === 'custom') {
          num.parentElement.hidden = false;
          num.value = settingsOf(S.game)[f.key] || f.custom[0];
          num.focus();
          return;
        }
        if (num) num.parentElement.hidden = true;
        saveSetting(f.key, isNum(f) ? Number(sel.value) : sel.value);
      });
      wrap.append(lab, row);
      adv.append(wrap);
    }
  }
}

function dlRows(dl, st, fields) {
  dl.replaceChildren();
  for (const f of fields) {
    const dt = document.createElement('dt');
    dt.textContent = f.label;
    const dd = document.createElement('dd');
    dd.textContent = valueText(f, st[f.key]);
    if (changed(st, f.key)) { dt.className = dd.className = 'changed'; }
    dl.append(dt, dd);
  }
}

function renderSettings(g, isHost, n) {
  const box = $('#l-settings');
  const st = settingsOf(g);
  const preset = currentPreset(st);

  if (!S.settingsBuilt || box.dataset.host !== String(isHost)) {
    box.replaceChildren();
    const h = document.createElement('h2');
    h.textContent = 'הגדרות';
    box.append(h);
    if (isHost) buildHostSettings(box);
    else {
      const mode = document.createElement('p');
      mode.className = 'st-mode';
      mode.id = 'st-mode';
      const chTitle = document.createElement('h3');
      chTitle.className = 'st-group';
      chTitle.id = 'st-changed-title';
      chTitle.textContent = 'מה שונה מהמשחק הרגיל';
      const ch = document.createElement('dl');
      ch.className = 'st-list';
      ch.id = 'st-changed';
      const all = document.createElement('details');
      all.className = 'st-adv';
      const sum = document.createElement('summary');
      sum.textContent = 'כל ההגדרות';
      const dl = document.createElement('dl');
      dl.className = 'st-list';
      dl.id = 'st-list';
      all.append(sum, dl);
      box.append(mode, chTitle, ch, all);
    }
    const warn = document.createElement('ul');
    warn.className = 'st-warn';
    warn.id = 'st-warn';
    box.append(warn);
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.id = 'st-hint';
    box.append(hint);
    box.dataset.host = String(isHost);
    S.settingsBuilt = true;
  }

  const visible = FIELDS.filter((f) => !f.show || f.show(st));
  if (isHost) {
    const ps = $('#st-preset');
    if (document.activeElement !== ps) ps.value = preset ? preset.id : 'own';
    $('#st-preset-desc').textContent = preset ? preset.desc
      : 'שינית הגדרות בהגדרות המתקדמות. אפשר לבחור מצב משחק כדי לחזור להגדרות מוכנות.';
    for (const f of FIELDS) {
      const wrap = $('#fw-' + f.key);
      wrap.hidden = f.show ? !f.show(st) : false;
      wrap.classList.toggle('changed', changed(st, f.key));
      wrap.querySelector('.changed-mark').hidden = !changed(st, f.key);
      if (wrap.contains(document.activeElement)) continue; // לא משנים שדה שהמשתמש עובד עליו
      const sel = $('#st-' + f.key);
      const v = st[f.key];
      const known = optList(f).some(([x]) => String(x) === String(v));
      sel.value = known ? String(v) : 'custom';
      if (f.custom) {
        const num = $('#stn-' + f.key);
        num.parentElement.hidden = known;
        if (!known) num.value = v;
      }
    }
  } else {
    $('#st-mode').textContent = `מצב משחק: ${preset ? preset.name : 'מותאם אישית'}`;
    const ch = visible.filter((f) => changed(st, f.key));
    $('#st-changed-title').hidden = $('#st-changed').hidden = !ch.length;
    dlRows($('#st-changed'), st, ch);
    dlRows($('#st-list'), st, visible);
  }

  const warns = settingWarnings(st, g ? normPts(g.zone) : []);
  $('#st-warn').replaceChildren(...warns.map((t) => {
    const li = document.createElement('li');
    li.textContent = t;
    return li;
  }));
  $('#st-warn').hidden = !warns.length;

  const k = seekerCount(n, st.seekers);
  const K = stageCount(st);
  $('#st-hint').textContent =
    `${n >= 2 ? `${k === 1 ? 'יהיה צייד אחד' : `יהיו ${k} ציידים`}${st.seekers > k ? ` (ביקשת ${st.seekers}, אבל צריך שיישאר לפחות מתחבא אחד)` : ''}. ` : ''}` +
    `בסך הכול ${mins(st.hideMin + st.durationMin)}: ${mins(st.hideMin)} התחבאות ו-${mins(st.durationMin)} משחק. ` +
    `חשיפה כל ${st.revealEveryMin === 1 ? 'דקה' : mins(st.revealEveryMin)}${K ? `, והאזור יקטן ${K === 1 ? 'פעם אחת' : `${K} פעמים`}` : ''}.` +
    (st.finaleMin > 0 && st.finaleMin < st.durationMin
      ? ` ${st.finaleMin === 1 ? 'בדקה האחרונה' : `ב-${st.finaleMin} הדקות האחרונות`} כולם יראו את כולם כל הזמן.`
      : '');
}

async function startGame() {
  const g = S.game;
  if (!g || g.hostUid !== S.uid) return;
  const ids = Object.keys(g.players || {});
  if (ids.length < 2) return;
  if (zoneMissing(readZone(g.zone), settingsOf(g))) return;

  const k = seekerCount(ids.length, settingsOf(g).seekers || 0);
  const volunteers = shuffle(ids.filter((id) => g.players[id].wants));
  const others = shuffle(ids.filter((id) => !g.players[id].wants));
  const seekers = new Set([...volunteers, ...others].slice(0, k));

  const updates = { status: 'hiding', startedAt: serverTimestamp() };
  for (const id of ids) updates[`players/${id}/role`] = seekers.has(id) ? 'seeker' : 'hider';
  await update(gameRef(S.code), updates);
}

/* ---------- תפקיד ---------- */
function renderRole(role, st = DEFAULTS) {
  const el = $('#r-role');
  const seeker = role === 'seeker';
  el.textContent = seeker ? 'צייד' : 'מתחבא';
  el.className = 'role';
  $('#s-role').dataset.role = seeker ? 'seeker' : 'hider';
  const every = st.revealEveryMin === 1 ? 'דקה' : mins(st.revealEveryMin);
  $('#r-desc').textContent = seeker
    ? `חכו ${mins(st.hideMin)} עד שהמתחבאים יתחבאו. אחרי זה תראו אותם על המפה כל ${every}.`
    : `יש לכם ${mins(st.hideMin)} להתחבא. ${seekerViewText(st)}`;
  say(seeker ? 'התפקיד שלך: צייד' : 'התפקיד שלך: מתחבא');
}

function seekerViewText(st) {
  if (st.seekerView === 'reveal') return 'את הציידים תראו על המפה רק בחשיפות.';
  if (st.seekerView === 'never') return st.finaleMin > 0 ? 'את הציידים לא תראו על המפה, חוץ מבסוף הדרמטי.' : 'את הציידים לא תראו על המפה.';
  return 'את הציידים תראו על המפה כל הזמן.';
}

/* ---------- יציאה ---------- */
async function leaveGame() {
  const code = S.code;
  const g = S.game;
  if (!code) return;
  const host = g && g.hostUid === S.uid;
  const running = g && g.status !== 'lobby';
  if (!confirm(host && running ? 'יצרת את המשחק. אם תצא, המשחק ייגמר לכולם. לצאת?' : host ? 'יצרת את המשחק. אם תצא, המשחק יבוטל לכולם. לצאת?' : 'לצאת מהמשחק?')) return;
  stopListening();
  if (S.view) S.view.stop();
  try {
    if (host) {
      await remove(gameRef(code)); // מי שיצר את המשחק יוצא: המשחק נמחק לכולם
    } else {
      await onDisconnect(meRef()).cancel();
      if (running) await remove(ref(db, `games/${code}/locs/${S.uid}`));
      await remove(meRef());
      const left = await get(ref(db, `games/${code}/players`));
      if (!left.exists()) await remove(gameRef(code)); // השחקן האחרון: מוחק הכול
    }
  } catch (e) { console.error(e); }
  leaveLocal(null);
}

function leaveLocal(message) {
  stopListening();
  if (S.view) { S.view.stop(); S.view = null; }
  clearTimeout(S.introT);
  S.ended = false;
  S.introDone = false;
  S.next = null;
  S.last = null; // האזור וההגדרות של הסיבוב הקודם נמחקים מהזיכרון
  document.body.classList.remove('in-game', 'in-end', 'out-zone');
  S.code = null;
  S.game = null;
  S.inLobby = false;
  S.settingsBuilt = false;
  S.meShown = false;
  if (S.editing) closeEditor(false);
  sessionStorage.removeItem('code');
  history.replaceState(null, '', location.pathname);
  if (message) showMsg(message); else show('s-home');
}

/* ---------- הפעלה ---------- */
async function boot() {
  initHome();
  $('#wants').addEventListener('change', () => {
    update(meRef(), { wants: $('#wants').checked }).catch(() => {});
  });
  $('#share').addEventListener('click', share);
  $('#lock').addEventListener('click', toggleLock);
  $('#g-stop').addEventListener('click', stopGame);
  $('#start').addEventListener('click', () => {
    $('#start').disabled = true;
    startGame().catch((e) => {
      console.error(e);
      $('#lobby-err').textContent = 'לא הצלחתי להתחיל. נסו שוב.';
      $('#start').disabled = false;
    });
  });
  document.querySelectorAll('.leave').forEach((b) => b.addEventListener('click', leaveGame));
  $('#z-edit').addEventListener('click', () => openEditor('zone'));
  $('#z-focus').addEventListener('click', () => openEditor('focus'));
  $('#z-final').addEventListener('click', () => openEditor('final'));
  $('#z-me').addEventListener('click', showMyLocation);
  $('#ze-add').addEventListener('click', () => S.editor && S.editor.addCenter());
  $('#ze-undo').addEventListener('click', () => S.editor && S.editor.undo());
  $('#ze-clear').addEventListener('click', () => S.editor && S.editor.clear());
  $('#ze-locate').addEventListener('click', () => {
    if (!S.editor) return;
    S.editor.goToMe().catch((e) => { $('#ze-status').textContent = e.message; $('#ze-status').classList.add('bad'); });
  });
  $('#ze-cancel').addEventListener('click', () => closeEditor());
  $('#ze-save').addEventListener('click', saveZone);
  $('#m-home').addEventListener('click', () => show('s-home'));

  try {
    await setPersistence(auth, browserSessionPersistence); // כל לשונית היא שחקן נפרד, ושום דבר לא נשמר אחרי שסוגרים
    const cred = await signInAnonymously(auth);
    S.uid = cred.user.uid;
  } catch (e) {
    console.error(e);
    showMsg('אין חיבור לשרת המשחק. בדקו את האינטרנט ורעננו את הדף.');
    return;
  }

  onValue(ref(db, '.info/serverTimeOffset'), (snap) => { S.offset = snap.val() || 0; });

  // כפתורי המשחק
  $('#r-go').addEventListener('click', enterGame);
  $('#g-caught').addEventListener('click', () => S.view && S.view.caught().catch(() => S.view.banner('לא הצלחתי לשמור. נסו שוב.')));
  $('#g-center').addEventListener('click', () => S.view && S.view.centerMe());
  const sheet = (open) => {
    $('#g-sheet').hidden = !open;
    $('#g-menu').setAttribute('aria-expanded', String(open));
    if (open && S.view) S.view.renderSheet(serverNow());
    if (open) $('#g-sheet-close').focus(); else $('#g-menu').focus();
  };
  $('#g-menu').addEventListener('click', () => sheet($('#g-sheet').hidden));
  $('#g-sheet-close').addEventListener('click', () => sheet(false));
  $('#g-mute').checked = sessionStorage.getItem('mute') === '1';
  $('#g-mute').addEventListener('change', () => sessionStorage.setItem('mute', $('#g-mute').checked ? '1' : '0'));
  $('#e-home').addEventListener('click', () => leaveLocal(null));
  $('#e-again').addEventListener('click', againGame);
  $('#e-next').addEventListener('click', joinNext);

  // חזרה לחיבור: בלובי מחזירים את עצמי לרשימה
  onValue(ref(db, '.info/connected'), (snap) => {
    if (snap.val() && S.code && S.game && S.game.status === 'lobby') {
      const me = S.game.players && S.game.players[S.uid];
      writeMe(me && me.wants).catch(() => {});
    }
  });

  const saved = sessionStorage.getItem('code');
  if (saved && S.name) {
    try { await enter(saved, true); return; } catch { sessionStorage.removeItem('code'); }
  }
  show('s-home');
}

async function share() {
  const url = `${location.origin}${location.pathname}?g=${S.code}`;
  const text = `בואו לשחק מחבואים. קוד המשחק: ${S.code}`;
  try {
    if (navigator.share) { await navigator.share({ title: 'מחבואים', text, url }); return; }
    await navigator.clipboard.writeText(`${text}\n${url}`);
    say('הקישור הועתק');
    $('#share').textContent = 'הקישור הועתק';
    setTimeout(() => { $('#share').textContent = 'שיתוף הקישור'; }, 2000);
  } catch { /* המשתמש ביטל את השיתוף */ }
}

boot();
