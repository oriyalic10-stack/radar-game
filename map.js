// מפות: תצוגה מקדימה של האזור בלובי, ועורך לסימון האזור, נקודת היעד והאזור הסופי.
// Leaflet (window.L) נטענת מקובץ מקומי ב-vendor/leaflet.
import { areaM2, areaText, centroid, selfIntersects, contains, polyInside, stageCount, zoneAtStep } from './zone.js';

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTR = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
const ISRAEL = { center: [31.75, 34.95], zoom: 8 };
const ZONE_STYLE = { color: '#6246ea', weight: 3, fillColor: '#6246ea', fillOpacity: 0.12 };
const REF_STYLE = { color: '#6b6890', weight: 2, dashArray: '4 6', fillOpacity: 0.04, interactive: false };
const FINAL_STYLE = { color: '#c92a2a', weight: 3, fillColor: '#c92a2a', fillOpacity: 0.12 };
const STAGE_STYLE = { color: '#c92a2a', weight: 1.5, dashArray: '5 6', fill: false, interactive: false, opacity: 0.8 };
const MAX_POINTS = 100; // החוקים בשרת מאפשרים עד 100 (מפתחות 0–99)

export const MIN_AREA = 2000;      // מ"ר: קטן מזה זה כנראה טעות
export const MIN_FINAL = 200;      // מ"ר: אזור סופי יכול להיות קטן
export const BIG_AREA = 4000000;   // מ"ר: 4 קמ"ר

export function baseMap(el, opts = {}) {
  const L = window.L;
  const map = L.map(el, { zoomControl: true, attributionControl: true, doubleClickZoom: false, maxZoom: 20, ...opts });
  map.attributionControl.setPrefix(false);
  L.tileLayer(TILES, { maxZoom: 20, maxNativeZoom: 19, attribution: ATTR }).addTo(map);
  map.setView(ISRAEL.center, ISRAEL.zoom);
  return map;
}

const toLatLngs = (pts) => pts.map((p) => [p.lat, p.lng]);

function readPts(raw) {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : Object.keys(raw).sort((a, b) => a - b).map((k) => raw[k]);
  return list.filter((p) => p && typeof p.lat === 'number' && typeof p.lng === 'number').map((p) => ({ lat: p.lat, lng: p.lng }));
}

/** קריאת האזור מהשרת: Firebase יכול להחזיר מערך או אובייקט */
export function readZone(zone) {
  const z = { pts: readPts(zone && zone.pts), focus: null, final: [] };
  if (zone && zone.focus && typeof zone.focus.lat === 'number') z.focus = { lat: zone.focus.lat, lng: zone.focus.lng };
  if (zone && zone.final) z.final = readPts(zone.final.pts);
  return z;
}
export const normPts = (zone) => readZone(zone).pts;

/** מה עוד חסר באזור לפי צורת ההצטמצמות שנבחרה */
export function zoneMissing(z, st) {
  if (z.pts.length < 3) return 'zone';
  if (st.shrinkMode === 'point' && !z.focus) return 'focus';
  if (st.shrinkMode === 'final' && z.final.length < 3) return 'final';
  return null;
}

function divIcon(html, size) {
  return window.L.divIcon({ className: '', html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
}
const meIcon = () => divIcon('<div class="me-dot"></div>', 18);
const focusIcon = () => divIcon('<div class="focus-dot"></div>', 26);

function geoError(e) {
  if (!window.isSecureContext) return 'המיקום עובד רק בכתובת מאובטחת (https).';
  if (e && e.code === 1) return 'לא אישרתם גישה למיקום. אפשר לאשר בהגדרות הדפדפן, בהרשאות של האתר.';
  if (e && e.code === 3) return 'לקח יותר מדי זמן למצוא את המיקום. נסו שוב, עדיף בחוץ.';
  return 'לא הצלחתי למצוא את המיקום.';
}

/** המיקום הנוכחי, פעם אחת. לא נשלח לשום מקום. */
export function locate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('המכשיר לא תומך במיקום.')); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
      (e) => reject(new Error(geoError(e))),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 }
    );
  });
}

/** קווים מקווקווים לכל שלב של ההצטמצמות */
function drawStages(layer, z, st) {
  const L = window.L;
  layer.clearLayers();
  if (!st || zoneMissing(z, st)) return 0;
  const K = stageCount(st);
  // לכל היותר 6 קווים, בהפרשים שווים, ותמיד גם השלב האחרון. אחרת המפה עמוסה מדי.
  const every = Math.max(1, Math.ceil(K / 6));
  for (let k = every; k <= K; k += every) {
    L.polygon(toLatLngs(zoneAtStep(z, st, k)), STAGE_STYLE).addTo(layer);
  }
  if (K && K % every) L.polygon(toLatLngs(zoneAtStep(z, st, K)), STAGE_STYLE).addTo(layer);
  return K;
}

/* ---------- תצוגה מקדימה בלובי ---------- */
export class ZonePreview {
  constructor(el) { this.el = el; this.map = null; this.layer = null; this.me = null; this.key = null; this.shapeKey = null; }

  ensure() {
    if (!this.map) {
      this.map = baseMap(this.el, { scrollWheelZoom: false });
      this.layer = window.L.layerGroup().addTo(this.map);
    }
    this.map.invalidateSize();
  }

  setZone(z, st) {
    const L = window.L;
    const key = JSON.stringify([z, st]);
    this.ensure();
    if (key === this.key) return;
    this.key = key;
    this.layer.clearLayers();
    if (z.pts.length < 3) return;
    const poly = L.polygon(toLatLngs(z.pts), { ...ZONE_STYLE, interactive: false }).addTo(this.layer);
    drawStages(L.layerGroup().addTo(this.layer), z, st);
    if (st.shrinkMode === 'final' && z.final.length >= 3) L.polygon(toLatLngs(z.final), { ...FINAL_STYLE, interactive: false }).addTo(this.layer);
    if (st.shrinkMode === 'point' && z.focus) L.marker([z.focus.lat, z.focus.lng], { icon: focusIcon(), interactive: false, keyboard: false }).addTo(this.layer);
    // ממרכזים את המפה רק כשהאזור עצמו השתנה, לא בכל שינוי הגדרה
    const shapeKey = JSON.stringify(z.pts);
    if (shapeKey !== this.shapeKey) { this.shapeKey = shapeKey; this.map.fitBounds(poly.getBounds(), { padding: [16, 16] }); }
  }

  showMe(p) {
    this.ensure();
    if (!this.me) this.me = window.L.marker([p.lat, p.lng], { icon: meIcon(), interactive: false, keyboard: false }).addTo(this.map);
    else this.me.setLatLng([p.lat, p.lng]);
    if (!this.shapeKey) this.map.setView([p.lat, p.lng], 16);
  }
}

/* ---------- עורך ---------- */
// mode: 'zone' (האזור), 'final' (האזור הסופי), 'focus' (נקודת היעד)
export class ZoneEditor {
  constructor(el, onChange) {
    this.el = el;
    this.onChange = onChange;
    this.map = null;
    this.mode = 'zone';
    this.zone = null;     // האזור כפי שהוא בשרת
    this.st = null;
    this.pts = [];
    this.sel = null;      // פינה שנבחרה למחיקה
    this.markers = [];
    this.mids = [];
    this.shape = null;
    this.center = null;
    this.me = null;
  }

  open(mode, zone, st) {
    const L = window.L;
    if (!this.map) {
      this.map = baseMap(this.el);
      this.refLayer = L.layerGroup().addTo(this.map);
      this.stageLayer = L.layerGroup().addTo(this.map);
      this.map.on('click', (e) => this.add(e.latlng));
      // נקודות האמצע מוצגות רק בזום קרוב, כדי שהמפה לא תהיה עמוסה
      const near = () => this.el.classList.toggle('far', this.map.getZoom() < 15);
      this.map.on('zoomend', near);
      near();
    }
    this.mode = mode;
    this.zone = zone;
    this.st = st;
    this.sel = null;
    this.pts = mode === 'zone' ? zone.pts.map((p) => ({ ...p }))
      : mode === 'final' ? zone.final.map((p) => ({ ...p }))
      : zone.focus ? [{ ...zone.focus }] : [];

    this.refLayer.clearLayers();
    if (mode !== 'zone') L.polygon(toLatLngs(zone.pts), REF_STYLE).addTo(this.refLayer);
    this.redraw();
    requestAnimationFrame(() => {
      this.map.invalidateSize();
      const fit = mode === 'zone' ? this.pts : zone.pts;
      if (fit.length) this.map.fitBounds(L.latLngBounds(toLatLngs(fit)), { padding: [40, 40] });
    });
  }

  get ref() { return this.zone ? this.zone.pts : []; }

  add(ll) {
    if (this.sel !== null) { this.sel = null; this.redraw(); return; } // הקשה ראשונה רק מבטלת את הבחירה
    if (this.mode === 'focus') { this.pts = [{ lat: ll.lat, lng: ll.lng }]; this.redraw(); return; }
    if (this.pts.length >= MAX_POINTS) return;
    this.pts.push({ lat: ll.lat, lng: ll.lng });
    this.redraw();
  }
  addCenter() { this.sel = null; this.add(this.map.getCenter()); }
  /** מוחק את הפינה שנבחרה, ואם לא נבחרה פינה, את האחרונה */
  undo() {
    if (this.sel !== null) { this.pts.splice(this.sel, 1); this.sel = null; }
    else this.pts.pop();
    this.redraw();
  }
  clear() { this.pts = []; this.sel = null; this.redraw(); }

  async goToMe() {
    const p = await locate();
    if (!this.me) this.me = window.L.marker([p.lat, p.lng], { icon: meIcon(), interactive: false, keyboard: false }).addTo(this.map);
    else this.me.setLatLng([p.lat, p.lng]);
    this.map.setView([p.lat, p.lng], 17);
    return p;
  }

  /** האזור כפי שהוא ייראה אם שומרים עכשיו */
  draft() {
    const z = this.zone || { pts: [], focus: null, final: [] };
    if (this.mode === 'zone') return { pts: this.pts, focus: z.focus, final: z.final };
    if (this.mode === 'final') return { pts: z.pts, focus: z.focus, final: this.pts };
    return { pts: z.pts, focus: this.pts[0] || null, final: z.final };
  }

  info() {
    const mode = this.mode;
    const n = this.pts.length;
    if (mode === 'focus') {
      const inside = n === 1 && contains(this.ref, this.pts[0]);
      return { mode, n, sel: null, inside, valid: inside };
    }
    const area = n >= 3 ? areaM2(this.pts) : 0;
    const crossing = selfIntersects(this.pts);
    if (mode === 'final') {
      const inside = n >= 3 && !crossing && polyInside(this.pts, this.ref);
      return { mode, n, sel: this.sel, area, crossing, inside, max: n >= MAX_POINTS, valid: n >= 3 && !crossing && inside && area >= MIN_FINAL };
    }
    const centerOutside = n >= 3 && !crossing && !contains(this.pts, centroid(this.pts));
    return { mode, n, sel: this.sel, area, crossing, centerOutside, max: n >= MAX_POINTS, valid: n >= 3 && !crossing && area >= MIN_AREA };
  }

  // מעדכן רק את הצורה, בלי לבנות מחדש את הפינות (כדי שהגרירה תהיה חלקה)
  drawShape() {
    const L = window.L;
    if (this.shape) { this.shape.remove(); this.shape = null; }
    if (this.center) { this.center.remove(); this.center = null; }
    const info = this.info();
    const base = this.mode === 'final' ? FINAL_STYLE : ZONE_STYLE;
    if (this.mode !== 'focus') {
      if (this.pts.length >= 3) {
        const bad = info.crossing || (this.mode === 'final' && !info.inside);
        this.shape = L.polygon(toLatLngs(this.pts), bad ? { ...base, color: '#c0263d', fillColor: '#c0263d', dashArray: '4 4' } : base).addTo(this.map);
        if (this.mode === 'zone' && !info.crossing && (!this.st || this.st.shrinkMode === 'center')) {
          const c = centroid(this.pts);
          this.center = L.marker([c.lat, c.lng], { icon: divIcon('<div class="center-dot"></div>', 12), interactive: false, keyboard: false }).addTo(this.map);
        }
      } else if (this.pts.length === 2) {
        this.shape = L.polyline(toLatLngs(this.pts), { ...base, dashArray: '6 6' }).addTo(this.map);
      }
    }
    // תצוגה של שלבי ההצטמצמות, רק כשהכול תקין
    if (info.valid && this.st) info.stages = drawStages(this.stageLayer, this.draft(), this.st);
    else { this.stageLayer.clearLayers(); info.stages = 0; }
    this.onChange(info);
  }

  // נקודות האמצע של כל קו: גרירה או הקשה מוסיפה פינה במקום הזה
  placeMids() {
    const L = window.L;
    this.mids.forEach((m) => m.remove());
    this.mids = [];
    const n = this.pts.length;
    if (this.mode === 'focus' || n < 2 || n >= MAX_POINTS) return;
    const edges = n >= 3 ? n : 1;
    for (let i = 0; i < edges; i++) {
      const a = this.pts[i], b = this.pts[(i + 1) % n];
      const mid = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
      const m = L.marker([mid.lat, mid.lng], {
        draggable: true, keyboard: false, zIndexOffset: -100,
        icon: divIcon('<div class="mid-dot"></div>', 18),
      }).addTo(this.map);
      let at = -1;
      m.on('dragstart', () => {
        this.sel = null;
        at = i + 1;
        this.pts.splice(at, 0, { ...mid });
        // בזמן הגרירה מסתירים את שאר נקודות האמצע, כי המיקום שלהן כבר לא נכון
        this.mids.forEach((o) => { if (o !== m) o.setOpacity(0); });
      });
      m.on('drag', (e) => {
        const ll = e.target.getLatLng();
        this.pts[at] = { lat: ll.lat, lng: ll.lng };
        this.drawShape();
      });
      m.on('dragend', () => this.redraw());
      m.on('click', () => {
        if (this.pts.length >= MAX_POINTS) return;
        this.sel = null;
        this.pts.splice(i + 1, 0, { ...mid });
        this.redraw();
      });
      this.mids.push(m);
    }
  }

  redraw() {
    const L = window.L;
    this.markers.forEach((m) => m.remove());
    if (this.mode === 'focus') {
      this.markers = this.pts.map((p) => {
        const m = L.marker([p.lat, p.lng], { draggable: true, keyboard: false, icon: focusIcon() }).addTo(this.map);
        m.on('drag', (e) => { const ll = e.target.getLatLng(); this.pts[0] = { lat: ll.lat, lng: ll.lng }; this.drawShape(); });
        return m;
      });
    } else {
      this.markers = this.pts.map((p, i) => {
        const cls = `v-dot${this.mode === 'final' ? ' fin' : ''}${i === 0 ? ' first' : ''}${i === this.sel ? ' sel' : ''}`;
        const m = L.marker([p.lat, p.lng], {
          draggable: true,
          keyboard: false,
          icon: divIcon(`<div class="${cls}">${i + 1}</div>`, 22),
        }).addTo(this.map);
        m.on('dragstart', () => this.mids.forEach((o) => o.setOpacity(0)));
        m.on('drag', (e) => {
          const ll = e.target.getLatLng();
          this.pts[i] = { lat: ll.lat, lng: ll.lng };
          this.drawShape();
        });
        m.on('dragend', () => this.placeMids());
        m.on('click', () => { this.sel = this.sel === i ? null : i; this.redraw(); });
        return m;
      });
    }
    this.placeMids();
    this.drawShape();
  }
}

/** כותרת והסבר לכל מצב של העורך */
export const EDITOR_TEXT = {
  zone: {
    title: 'סימון אזור המשחק',
    help: 'הקישו על המפה כדי לסמן פינות, לפי הסדר מסביב. גררו פינה כדי להזיז אותה. גררו נקודה קטנה שבאמצע קו כדי להוסיף שם פינה ולעקוב אחרי עיקול. הקשה על פינה בוחרת אותה למחיקה.',
    add: 'הוספת פינה כאן', save: 'שמירת האזור',
  },
  final: {
    title: 'סימון האזור הסופי',
    help: 'סמנו את האזור שבו המשחק ייגמר. הוא צריך להיות כולו בתוך האזור הגדול (הקו האפור), והאזור יעבור אליו בהדרגה. אותם כלים כמו בסימון האזור.',
    add: 'הוספת פינה כאן', save: 'שמירת האזור הסופי',
  },
  focus: {
    title: 'סימון נקודת יעד',
    help: 'הקישו על המקום שאליו האזור יצטמצם. הצד הקרוב לנקודה כמעט לא יזוז, והצדדים הרחוקים יתקרבו אליה. אפשר לגרור את הנקודה.',
    add: 'הצבת הנקודה כאן', save: 'שמירת הנקודה',
  },
};

/** טקסט מצב לעורך */
export function editorStatus(info) {
  const stages = !info.stages ? '' : info.stages <= 6 ? ` הקווים האדומים המקווקווים מראים את ${info.stages} שלבי ההצטמצמות.` : ` האזור יקטן ${info.stages} פעמים. הקווים המקווקווים מראים חלק מהשלבים.`;
  if (info.mode === 'focus') {
    if (info.n === 0) return { text: 'עוד לא סומנה נקודה.', bad: false };
    if (!info.inside) return { text: 'הנקודה צריכה להיות בתוך האזור.', bad: true };
    return { text: `הנקודה בתוך האזור.${stages}`, bad: false };
  }
  if (info.n === 0) return { text: 'עוד לא סומנו פינות.', bad: false };
  if (info.n < 3) return { text: `סומנו ${info.n} פינות. צריך לפחות 3.`, bad: false };
  if (info.crossing) return { text: 'הקווים חוצים זה את זה. הזיזו פינה או בטלו אותה.', bad: true };
  if (info.sel !== null && info.sel !== undefined) return { text: `נבחרה פינה ${info.sel + 1}. אפשר למחוק אותה בכפתור, או להקיש שוב כדי לבטל את הבחירה.`, bad: false };
  const base = `${info.n} פינות · ${areaText(info.area)}`;
  if (info.mode === 'final') {
    if (!info.inside) return { text: `${base}. האזור הסופי צריך להיות כולו בתוך האזור הגדול.`, bad: true };
    if (info.area < MIN_FINAL) return { text: `${base}. האזור הסופי קטן מדי.`, bad: true };
    return { text: `${base}.${stages}`, bad: false };
  }
  if (info.area < MIN_AREA) return { text: `${base}. האזור קטן מדי בשביל משחק.`, bad: true };
  if (info.centerOutside) return { text: `${base}. שימו לב: המרכז של הצורה מחוץ לאזור, אז הצטמצמות לכיוון המרכז תיראה מוזר. אפשר לבחור בהגדרות "לכיוון נקודה" או "לאזור סופי".`, bad: false };
  if (info.area > BIG_AREA) return { text: `${base}. זה אזור גדול מאוד. אפשר, אבל יהיה קשה למצוא את המתחבאים.${stages}`, bad: false };
  if (info.max) return { text: `${base}. הגעתם למספר הפינות המקסימלי.`, bad: false };
  return { text: `${base}.${stages}`, bad: false };
}
