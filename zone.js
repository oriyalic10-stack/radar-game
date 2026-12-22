// חישובים על אזור המשחק (מצולע של נקודות {lat, lng}).
// כל החישובים נעשים במטרים, בהטלה מקומית סביב האזור. בגודל של שכונה זה מדויק מספיק.

const R = 6371000; // רדיוס כדור הארץ במטרים
const rad = (d) => (d * Math.PI) / 180;

function projector(pts) {
  const lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
  const lng0 = pts.reduce((s, p) => s + p.lng, 0) / pts.length;
  const kx = R * Math.cos(rad(lat0)) * (Math.PI / 180);
  const ky = R * (Math.PI / 180);
  return {
    to: (p) => ({ x: (p.lng - lng0) * kx, y: (p.lat - lat0) * ky }),
    from: (q) => ({ lat: lat0 + q.y / ky, lng: lng0 + q.x / kx }),
  };
}

function signedArea(xy) {
  let a = 0;
  for (let i = 0; i < xy.length; i++) {
    const p = xy[i], q = xy[(i + 1) % xy.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** שטח במ"ר */
export function areaM2(pts) {
  if (!pts || pts.length < 3) return 0;
  const pr = projector(pts);
  return Math.abs(signedArea(pts.map(pr.to)));
}

/** מרכז הכובד של השטח (לא ממוצע הפינות), כדי שההקטנה תהיה לכיוון המרכז האמיתי */
export function centroid(pts) {
  const pr = projector(pts);
  const xy = pts.map(pr.to);
  const a = signedArea(xy);
  if (Math.abs(a) < 1e-9) {
    return pr.from({ x: xy.reduce((s, p) => s + p.x, 0) / xy.length, y: xy.reduce((s, p) => s + p.y, 0) / xy.length });
  }
  let cx = 0, cy = 0;
  for (let i = 0; i < xy.length; i++) {
    const p = xy[i], q = xy[(i + 1) % xy.length];
    const f = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  return pr.from({ x: cx / (6 * a), y: cy / (6 * a) });
}

function segCross(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

/** האם קווי האזור חוצים זה את זה (צורה של "פפיון") */
export function selfIntersects(pts) {
  if (!pts || pts.length < 4) return false;
  const pr = projector(pts);
  const xy = pts.map(pr.to);
  const n = xy.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue; // צלעות סמוכות
      if (segCross(xy[i], xy[(i + 1) % n], xy[j], xy[(j + 1) % n])) return true;
    }
  }
  return false;
}

/** האם נקודה נמצאת בתוך האזור */
export function contains(pts, p) {
  if (!pts || pts.length < 3) return false;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.lat > p.lat) !== (b.lat > p.lat) &&
        p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) inside = !inside;
  }
  return inside;
}

/**
 * הקטנה לכיוון המרכז. areaFactor הוא חלק השטח שנשאר:
 * "קטן ברבע" = 0.75 מהשטח. הצורה נשארת אותה צורה.
 */
export function shrink(pts, areaFactor, center = centroid(pts)) {
  const k = Math.sqrt(Math.max(0, areaFactor));
  return pts.map((p) => ({ lat: center.lat + (p.lat - center.lat) * k, lng: center.lng + (p.lng - center.lng) * k }));
}

/** שטח בשפה פשוטה */
export function areaText(m2) {
  if (m2 >= 1e6) return `${(m2 / 1e6).toFixed(1)} קמ"ר`;
  if (m2 >= 1000) return `${Math.round(m2 / 1000)} דונם`;
  return `${Math.round(m2)} מ"ר`;
}

/** המרחק במטרים מנקודה לקו הגבול הקרוב ביותר */
export function distToEdgeM(pts, p) {
  if (!pts || pts.length < 2) return Infinity;
  const pr = projector([...pts, p]);
  const q = pr.to(p);
  const xy = pts.map(pr.to);
  let best = Infinity;
  for (let i = 0; i < xy.length; i++) {
    const a = xy[i], b = xy[(i + 1) % xy.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / len2)) : 0;
    const ex = a.x + t * dx - q.x, ey = a.y + t * dy - q.y;
    best = Math.min(best, Math.hypot(ex, ey));
  }
  return best;
}

/** מרווח ברירת מחדל מחוץ לגבול, בגלל הסטייה של ה-GPS */
export const MARGIN_M = 20;

/**
 * האם השחקן באמת מחוץ לאזור: מחוץ לצורה, וגם רחוק מהגבול יותר מהמרווח.
 * מי שנמצא קצת מעבר לקו לא נחשב בחוץ.
 */
export function isOutside(pts, p, margin = MARGIN_M) {
  if (!pts || pts.length < 3) return false;
  if (contains(pts, p)) return false;
  return distToEdgeM(pts, p) > margin;
}

/* ---------- שלבי ההצטמצמות ---------- */

/** כיוון אחיד (נגד כיוון השעון) כדי שאפשר יהיה להשוות בין שתי צורות */
function ccw(pts) {
  const pr = projector(pts);
  return signedArea(pts.map(pr.to)) < 0 ? pts.slice().reverse() : pts.slice();
}

/** דגימה של n נקודות במרחקים שווים לאורך הגבול */
function resample(pts, n) {
  const pr = projector(pts);
  const xy = pts.map(pr.to);
  const seg = xy.map((p, i) => { const q = xy[(i + 1) % xy.length]; return Math.hypot(q.x - p.x, q.y - p.y); });
  const total = seg.reduce((a, b) => a + b, 0);
  const out = [];
  let i = 0, acc = 0;
  for (let k = 0; k < n; k++) {
    const target = (k / n) * total;
    while (i < seg.length - 1 && acc + seg[i] < target) { acc += seg[i]; i++; }
    const t = seg[i] ? (target - acc) / seg[i] : 0;
    const p = xy[i], q = xy[(i + 1) % xy.length];
    out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  }
  return out.map(pr.from);
}

const RES = 120;

/** מעבר הדרגתי מצורה a לצורה b. f=0 זה a, f=1 זה b. */
export function interpolate(a, b, f) {
  if (f <= 0) return a.map((p) => ({ ...p }));
  if (f >= 1) return b.map((p) => ({ ...p }));
  const A = resample(ccw(a), RES);
  const B = resample(ccw(b), RES);
  // מסובבים את b כך שכל נקודה תתאים לנקודה הקרובה אליה ב-a
  let best = 0, bestCost = Infinity;
  for (let s = 0; s < RES; s++) {
    let c = 0;
    for (let k = 0; k < RES; k += 4) {
      const p = A[k], q = B[(k + s) % RES];
      c += (p.lat - q.lat) ** 2 + (p.lng - q.lng) ** 2;
    }
    if (c < bestCost) { bestCost = c; best = s; }
  }
  return A.map((p, k) => {
    const q = B[(k + best) % RES];
    return { lat: p.lat + (q.lat - p.lat) * f, lng: p.lng + (q.lng - p.lng) * f };
  });
}

/** כמה פעמים האזור יקטן במשחק. ההצטמצמות נספרת מסוף זמן ההתחבאות. */
export function stageCount(st) {
  if (!st || st.shrinkMode === 'none' || !(st.shrinkEveryMin > 0)) return 0;
  return Math.max(0, Math.ceil(st.durationMin / st.shrinkEveryMin) - 1);
}

/** האזור אחרי k הצטמצמויות */
export function zoneAtStep(zone, st, k) {
  const pts = zone.pts;
  if (k <= 0 || st.shrinkMode === 'none') return pts;
  const K = stageCount(st);
  const step = Math.min(k, K);
  if (st.shrinkMode === 'final' && zone.final && zone.final.length >= 3) {
    return interpolate(pts, zone.final, K ? step / K : 1);
  }
  const factor = Math.max((st.minPct || 0) / 100, (1 - (st.shrinkPct || 0) / 100) ** step);
  const center = st.shrinkMode === 'point' && zone.focus ? zone.focus : centroid(pts);
  return shrink(pts, factor, center);
}

/** האם צורה אחת נמצאת כולה בתוך צורה אחרת */
export function polyInside(inner, outer) {
  if (!inner.every((p) => contains(outer, p))) return false;
  const pr = projector([...inner, ...outer]);
  const a = inner.map(pr.to), b = outer.map(pr.to);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      if (segCross(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return false;
    }
  }
  return true;
}
