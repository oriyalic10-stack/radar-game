// זמני המשחק. כל הטלפונים מחשבים מאותה שעת התחלה (שעון השרת), אז כולם רואים אותו טיימר.
import { stageCount } from './zone.js';

const MIN = 60000;

export function timeline(startedAt, st) {
  const hideEnd = startedAt + st.hideMin * MIN;
  const endAt = hideEnd + st.durationMin * MIN;
  return {
    start: startedAt,
    hideEnd,
    endAt,
    // סוף דרמטי: מהרגע הזה כולם רואים את כולם בזמן אמת. null = בלי סוף דרמטי.
    finaleAt: st.finaleMin > 0 ? Math.max(hideEnd, endAt - st.finaleMin * MIN) : null,
    revealMs: st.revealEveryMin * MIN,
    shrinkMs: st.shrinkEveryMin * MIN,
    K: stageCount(st),
  };
}

/**
 * מה המצב ברגע now:
 * phase: hiding (התחבאות) / playing (משחק) / over (הזמן נגמר)
 * revealIdx: כמה חשיפות כבר היו. החשיפה הראשונה אחרי ההתחבאות ועוד "חשיפה כל".
 * step: כמה פעמים האזור כבר קטן.
 * finale: האם אנחנו בסוף הדרמטי. בזמן הזה אין חשיפות רגילות, כי כולם גלויים.
 */
export function phaseAt(now, tl) {
  const revealEnd = tl.finaleAt ?? tl.endAt; // אחרי תחילת הסוף הדרמטי אין חשיפות
  const nextFinale = tl.finaleAt !== null && tl.finaleAt !== undefined && now < tl.finaleAt ? tl.finaleAt : null;
  if (now < tl.hideEnd) {
    return {
      phase: 'hiding', revealIdx: 0, step: 0, finale: false, nextFinale,
      nextReveal: tl.hideEnd + tl.revealMs < revealEnd ? tl.hideEnd + tl.revealMs : null,
      nextShrink: tl.K ? tl.hideEnd + tl.shrinkMs : null,
      left: tl.endAt - now,
    };
  }
  if (now >= tl.endAt) {
    return { phase: 'over', revealIdx: Math.floor((tl.endAt - tl.hideEnd) / tl.revealMs), step: tl.K, finale: false, nextFinale: null, nextReveal: null, nextShrink: null, left: 0 };
  }
  const e = now - tl.hideEnd;
  const revealIdx = Math.floor(e / tl.revealMs);
  let nextReveal = tl.hideEnd + (revealIdx + 1) * tl.revealMs;
  if (nextReveal >= revealEnd) nextReveal = null;
  const step = tl.K ? Math.min(tl.K, Math.floor(e / tl.shrinkMs)) : 0;
  const nextShrink = step < tl.K ? tl.hideEnd + (step + 1) * tl.shrinkMs : null;
  const finale = tl.finaleAt !== null && tl.finaleAt !== undefined && now >= tl.finaleAt;
  return { phase: 'playing', revealIdx, step, finale, nextFinale, nextReveal, nextShrink, left: tl.endAt - now };
}

/** מי ניצח, או null אם המשחק עוד רץ. stopped = מי שיצר את המשחק סיים אותו לפני הזמן. */
export function outcome(players, now, tl, endedAt = null) {
  if (typeof endedAt === 'number') return 'stopped';
  const list = Object.values(players || {});
  if (!list.some((p) => p.role)) return null;
  if (!list.some((p) => p.role === 'hider')) return 'seekers';
  if (now >= tl.endAt) return 'hiders';
  return null;
}

/** 4:05 */
export function fmt(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** "לפני 3 דק'" */
export function ago(ms) {
  const m = Math.floor(ms / MIN);
  if (m < 1) return 'עכשיו';
  return m === 1 ? 'לפני דקה' : `לפני ${m} דק'`;
}
