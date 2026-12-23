// מוחק משחקים שפג תוקפם. רץ כל שעה ב-GitHub Actions.
// קורא רק שעות (מתי נוצר, התחיל, נגמר) והאם נשארו שחקנים. לא קורא שמות, תמונות או מיקומים.
// הלוג ציבורי, אז הוא מדפיס רק מספרים, בלי קודים של משחקים.
import { GoogleAuth } from 'google-auth-library';

const DB = 'https://radar-game-12523-default-rtdb.europe-west1.firebasedatabase.app';
const MIN = 60000;

const auth = new GoogleAuth({
  credentials: JSON.parse(process.env.SA_KEY),
  scopes: ['https://www.googleapis.com/auth/firebase.database', 'https://www.googleapis.com/auth/userinfo.email'],
});
const client = await auth.getClient();
const { token } = await client.getAccessToken();
const H = { Authorization: `Bearer ${token}` };

async function get(path, shallow = false) {
  const r = await fetch(`${DB}/${path}.json${shallow ? '?shallow=true' : ''}`, { headers: H });
  if (!r.ok) throw new Error(`read failed: ${r.status}`);
  return r.json();
}

const now = Date.now();
const codes = Object.keys((await get('games', true)) || {});
let deleted = 0;
for (const code of codes) {
  const base = `games/${code}`;
  const [createdAt, startedAt, endedAt, hideMin, durationMin, players] = await Promise.all([
    get(`${base}/createdAt`), get(`${base}/startedAt`), get(`${base}/endedAt`),
    get(`${base}/settings/hideMin`), get(`${base}/settings/durationMin`), get(`${base}/players`, true),
  ]);
  const old = typeof createdAt !== 'number' || createdAt < now - 6 * 60 * MIN;
  const empty = !players && typeof createdAt === 'number' && createdAt < now - 10 * MIN;
  const timeUp = typeof startedAt === 'number' && startedAt + ((hideMin || 0) + (durationMin || 0)) * MIN < now - 10 * MIN;
  const stopped = typeof endedAt === 'number' && endedAt < now - 10 * MIN;
  if (old || empty || timeUp || stopped) {
    const r = await fetch(`${DB}/${base}.json`, { method: 'DELETE', headers: H });
    if (!r.ok) throw new Error(`delete failed: ${r.status}`);
    deleted++;
  }
}
console.log(`games: ${codes.length}, deleted: ${deleted}, kept: ${codes.length - deleted}`);
