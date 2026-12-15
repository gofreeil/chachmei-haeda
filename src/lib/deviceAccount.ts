// ─────────────────────────────────────────────────────────────
// נתונים שנשמרים במכשיר (localStorage) ומייצגים את המשתמש — פרטים, תיקים, הודעות, חדר בית הדין —
// נשמרים במפתח לכל חשבון: `<מפתח>@<מזהה החשבון>`. כך ב"צפה כגולש מחובר" (~/.claude/patterns/view-as.md)
// לא מוצגים הנתונים של המנהל/ת: השרת מזהה את הסשן כ"גולש לדוגמה", והמפתח הוא שלו.
//
// מזהה החשבון = מה שהשרת החזיר ב-users/me (lib/strapi.ts), לא ה-JWT שבדפדפן.
// מבקר/ת שלא התחבר/ה: המפתח הישן בלי חשבון (נתונים שנשמרו לפני ההתחברות).
// מעבר חד-פעמי: ערך ישן בלי חשבון עובר לחשבון האמיתי של מי שמחובר/ת — אף פעם לא בזמן צפייה.
// בצפייה כאורח אין חשבון ואין נתונים.
// ─────────────────────────────────────────────────────────────

import { currentAccountId, type StrapiUser } from './strapi';
import { viewMode } from './viewMode';

function migrate(base: string, key: string): void {
	try {
		const legacy = localStorage.getItem(base);
		if (legacy === null) return;
		if (localStorage.getItem(key) === null) localStorage.setItem(key, legacy);
		localStorage.removeItem(base);
	} catch {
		/* אחסון חסום */
	}
}

/** המפתח של הנתון בסשן הנוכחי — null כשאין איפה לקרוא/לשמור (צפייה בלי חשבון) */
export async function deviceKey(base: string): Promise<string | null> {
	if (typeof localStorage === 'undefined') return null;
	const id = await currentAccountId();
	if (!id) return viewMode() ? null : base;
	const key = `${base}@${id}`;
	if (!viewMode()) migrate(base, key);
	return key;
}

export async function deviceGet(base: string): Promise<string | null> {
	const key = await deviceKey(base);
	try {
		return key ? localStorage.getItem(key) : null;
	} catch {
		return null;
	}
}

export async function deviceSet(base: string, value: string): Promise<void> {
	const key = await deviceKey(base);
	try {
		if (key) localStorage.setItem(key, value);
	} catch {
		/* מצב פרטי / אחסון מלא */
	}
}

export async function deviceRemove(base: string): Promise<void> {
	const key = await deviceKey(base);
	try {
		if (key) localStorage.removeItem(key);
	} catch {
		/* אחסון חסום */
	}
}

/** JSON מהמכשיר, עם ברירת מחדל כשאין / פגום */
export async function deviceJson<T>(base: string, fallback: T): Promise<T> {
	try {
		const raw = await deviceGet(base);
		return raw ? (JSON.parse(raw) as T) : fallback;
	} catch {
		return fallback;
	}
}

// ── המשתמש האחרון שהוצג (שם/אווטאר מיד בטעינה, לפני שהשרת עונה) ──
// נקרא לפני שהחשבון ידוע, ולכן נשמר לפי מצב הצפייה: בצפייה לא מוצג לרגע המשתמש של המנהל/ת.
const USER_CACHE_KEY = 'chachmei-user-cache';
const cacheSlot = () => `${USER_CACHE_KEY}@${viewMode() ?? 'self'}`;

export function cachedUser(): StrapiUser | null {
	try {
		localStorage.removeItem(USER_CACHE_KEY); // הגרסה הקודמת — בלי מצב צפייה
		const raw = localStorage.getItem(cacheSlot());
		return raw ? (JSON.parse(raw) as StrapiUser) : null;
	} catch {
		return null;
	}
}

export function cacheUser(u: StrapiUser | null): void {
	try {
		if (u) localStorage.setItem(cacheSlot(), JSON.stringify(u));
		else localStorage.removeItem(cacheSlot());
	} catch {
		/* אחסון חסום */
	}
}
