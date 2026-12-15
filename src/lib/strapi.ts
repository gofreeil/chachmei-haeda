// ─────────────────────────────────────────────────────────────
// קליינט פשוט ל-Strapi (api.gofreeil.com).
// כל ה-content-types של חכמי העדה מאוכסנים בקידומת `ch-`.
// אם הסטראפי לא זמין/ריק → הקריאות מחזירות [] / null והדפים נופלים על הנתונים הסטטיים.
//
// Auth:
//   strapiLogin → JWT
//   ה-JWT נשמר ב-localStorage → נשאר גם אחרי סגירת הדפדפן (Strapi JWT תוקף 30 ימים)
//   כל קריאה עם needAuth=true שולחת אוטומטית Authorization: Bearer <jwt>
// ─────────────────────────────────────────────────────────────

import { viewMode } from './viewMode';

const DEFAULT_URL = 'https://api.gofreeil.com';
const JWT_STORAGE_KEY = 'chachmei-strapi-jwt';
const LEGACY_SESSION_KEY = 'chachmei-strapi-jwt'; // היה ב-sessionStorage לפני

function resolveExplicitUrl(): string | null {
	// גישה סטטית ל-import.meta.env, לא דרך (import.meta as any)?.env: ה-module runner
	// של Vite חוסם גישה דינמית ל-import.meta.env ב-SSR ("Dynamic access of
	// import.meta.env is not supported"), וכל דף שנטען בשרת החזיר 500 ב-dev.
	const fromVite = import.meta.env.PUBLIC_STRAPI_URL as string | undefined;
	if (fromVite && fromVite.trim()) return fromVite.replace(/\/$/, '');
	return null;
}
const EXPLICIT_URL = resolveExplicitUrl();

// כתובת ה-API לקריאות fetch:
//  • בדפדפן (ברירת-מחדל): same-origin ('') → הקריאות יוצאות כ-`/api/...` ועוברות דרך
//    ה-proxy של האתר (src/routes/api/[...path]) אל Strapi. כך הדפדפן לא פונה ישירות
//    ל-api.gofreeil.com ואינו נחסם ע"י חוסמי-פרסומות / DNS מסנן / רשת של המשתמש
//    (הסיבה ל-"failed to fetch" בהרשמה/התחברות/חתימה).
//  • בשרת (SSR) או כשהוגדר PUBLIC_STRAPI_URL מפורש: כתובת מוחלטת → קריאה ישירה.
const BASE_URL = EXPLICIT_URL ?? (typeof window !== 'undefined' ? '' : DEFAULT_URL);

// כתובת מוחלטת קבועה — לזרימות שהן ניווט-דף-מלא (OAuth) שאינן fetch וחייבות דומיין אמיתי.
const ABSOLUTE_URL = EXPLICIT_URL ?? DEFAULT_URL;

/** האם זו שגיאת-רשת — ה-fetch נכשל ברמת הרשת (אין חיבור / CORS / חוסם-פרסומות /
 *  השרת לא זמין) ולא תשובת-שגיאה מהשרת. אלו מופיעים כ-"Failed to fetch" (Chrome),
 *  "NetworkError…" (Firefox) או "Load failed" (Safari). */
export function isNetworkError(e: unknown): boolean {
	const msg = (e instanceof Error ? e.message : String(e ?? '')).toLowerCase();
	return /failed to fetch|networkerror|load failed|network request failed/.test(msg);
}

/** הודעה ידידותית בעברית לכשל-רשת — מכסה גם ניתוק זמני וגם חסימה בצד הלקוח. */
export const NETWORK_ERROR_MESSAGE_HE =
	'לא הצלחנו להתחבר לשרת. בדקו את חיבור האינטרנט ונסו שוב. אם מותקן חוסם פרסומות או הרחבת פרטיות — כבו אותו עבור אתר זה, או נסו דפדפן/רשת אחרת.';

export interface StrapiUser {
	id: number;
	documentId?: string;
	username: string;
	email: string;
	confirmed?: boolean;
	blocked?: boolean;
	role?: { id: number; name: string; type: string };
	app_role?: string;
	// שדות פרופיל מהרשימה המאוחדת (users/me מחזיר אותם) - לשימוש במילוי-אוטומטי
	nickname?: string;
	business?: string;
	city?: string;
	phone?: string;
	birth_date?: string;
	avatar_url?: string;
}

/**
 * שם לתצוגה: כינוי → שם → username → החלק שלפני ה-@ במייל.
 * username שנוצר בהתחברות חברתית (google_1164…, facebook_123…) הוא מזהה ולא שם — מדלגים עליו.
 */
export function friendlyUserName(
	u?: { nickname?: string | null; name?: string | null; username?: string | null; email?: string | null } | null
): string {
	for (const raw of [u?.nickname, u?.name, u?.username]) {
		const s = (raw ?? '').trim();
		if (s && !s.includes('@') && !/^[a-z][a-z0-9]*[_-]\d{5,}$/i.test(s)) return s;
	}
	return (u?.email ?? '').split('@')[0].trim();
}

export function getJwt(): string | null {
	if (typeof localStorage === 'undefined') return null;
	// "צפה כאורח" (viewMode.ts): אורח = אין סשן בכלל. ה-JWT של המנהל/ת נשאר שמור כדי לחזור אליו
	// ב"חזרה", אבל לא נשלח ולא נחשב. ב"צפה כגולש מחובר" הוא נשלח, והשרת מחליף אותו בזה של "גולש לדוגמה".
	if (viewMode() === 'guest') return null;
	try {
		// קוראים קודם מ-localStorage, ואם אין - מנסים sessionStorage (מיגרציה ממשתמשים ישנים)
		const fromLocal = localStorage.getItem(JWT_STORAGE_KEY);
		if (fromLocal) return fromLocal;
		if (typeof sessionStorage !== 'undefined') {
			const fromSession = sessionStorage.getItem(LEGACY_SESSION_KEY);
			if (fromSession) {
				// מעבירים ל-localStorage כדי שזה יהיה persistent מהפעם הבאה
				localStorage.setItem(JWT_STORAGE_KEY, fromSession);
				sessionStorage.removeItem(LEGACY_SESSION_KEY);
				return fromSession;
			}
		}
		return null;
	} catch { return null; }
}

export function setJwt(jwt: string | null): void {
	if (typeof localStorage === 'undefined') return;
	try {
		if (jwt) {
			localStorage.setItem(JWT_STORAGE_KEY, jwt);
			void shareJwt(jwt);
		} else {
			localStorage.removeItem(JWT_STORAGE_KEY);
			localStorage.removeItem(SHARED_MARK_KEY);
		}
		// מנקים גם את sessionStorage למקרה שיש שאריות
		if (typeof sessionStorage !== 'undefined') {
			try { sessionStorage.removeItem(LEGACY_SESSION_KEY); } catch {}
		}
	} catch {}
}

// ── זיהוי משותף ברשת: נרשם/התחבר פעם אחת → מזוהה בכל *.gofreeil.com ──
// כל JWT שנשמר כאן נכתב גם לעוגייה המשותפת gofreeil-auth (דרך השרת, היא httpOnly).
// הסימון זוכר "החיבור הזה כבר שותף": אם העוגייה המשותפת נעלמה והסימון קיים,
// מתנתקים רק אם מישהו לחץ "התנתקות" אחרי הסימון; אחרת משתפים מחדש.
const SHARED_MARK_KEY = 'chachmei-shared';
const ADOPT_TRIED_KEY = 'chachmei-adopt-tried';

async function shareJwt(jwt: string): Promise<void> {
	try {
		const res = await fetch('/api/shared-session', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ jwt })
		});
		if (res.ok) localStorage.setItem(SHARED_MARK_KEY, String(Date.now()));
	} catch {}
}

/** נקרא בטעינת האתר: משתף חיבור מקומי עם הרשת, או מתנתק אם התנתקו באתר אחר. */
export async function syncSharedSession(): Promise<void> {
	if (typeof localStorage === 'undefined') return;
	const jwt = getJwt();
	try {
		if (!jwt) {
			localStorage.removeItem(SHARED_MARK_KEY);
			// מי שהתחבר באתר אחר ברשת מזוהה כאן אוטומטית. פעם אחת לכל לשונית — לא
			// קוראים לשרת בכל טעינה של מבקר אנונימי.
			let tried = false;
			try {
				tried = sessionStorage.getItem(ADOPT_TRIED_KEY) === '1';
				sessionStorage.setItem(ADOPT_TRIED_KEY, '1');
			} catch {}
			if (tried) return;
			const adopt = await fetch('/api/shared-session?adopt=1');
			if (!adopt.ok) return;
			const body = (await adopt.json()) as { jwt?: string };
			if (body.jwt) {
				localStorage.setItem(JWT_STORAGE_KEY, body.jwt);
				localStorage.setItem(SHARED_MARK_KEY, String(Date.now()));
			}
			return;
		}
		const res = await fetch('/api/shared-session');
		if (!res.ok) return;
		const { shared, signedOutAt } = (await res.json()) as { shared?: boolean; signedOutAt?: number };
		const mark = localStorage.getItem(SHARED_MARK_KEY);
		if (shared) localStorage.setItem(SHARED_MARK_KEY, String(Date.now()));
		else if (mark && (signedOutAt ?? 0) > Number(mark)) setJwt(null);
		else await shareJwt(jwt);
	} catch {}
}

function buildHeaders(needAuth: boolean): Record<string, string> {
	const headers: Record<string, string> = { 'Content-Type': 'application/json' };
	if (needAuth) {
		const jwt = getJwt();
		if (jwt) headers['Authorization'] = `Bearer ${jwt}`;
	}
	return headers;
}

function toQueryString(params: Record<string, string | number | boolean | undefined | null>): string {
	const search = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) {
		if (v === undefined || v === null) continue;
		search.set(k, String(v));
	}
	const s = search.toString();
	return s ? `?${s}` : '';
}

export async function strapiGet<T = any>(
	path: string,
	params: Record<string, any> = {},
	opts: { needAuth?: boolean } = {}
): Promise<T> {
	const url = `${BASE_URL}/api/${path}${toQueryString(params)}`;
	const res = await fetch(url, { headers: buildHeaders(opts.needAuth ?? false) });
	if (!res.ok) throw new Error(`Strapi GET ${path} failed: ${res.status}`);
	return res.json();
}

/** תשובת-שגיאה מהשרת (לא כשל-רשת) — נושאת את קוד ה-HTTP ואת הודעת Strapi, כדי
 *  שהממשק יבחין בין "אין הרשאה" / "נתון לא תקין" לבין בעיית חיבור אמיתית. */
export class StrapiError extends Error {
	status: number;
	serverMessage: string;
	constructor(message: string, status: number, serverMessage: string) {
		super(message);
		this.status = status;
		this.serverMessage = serverMessage;
	}
}

async function responseError(label: string, res: Response): Promise<StrapiError> {
	const txt = await res.text().catch(() => '');
	let serverMessage = '';
	try {
		serverMessage = JSON.parse(txt)?.error?.message ?? '';
	} catch {}
	return new StrapiError(`Strapi ${label} failed: ${res.status} ${txt.slice(0, 200)}`, res.status, serverMessage);
}

/** ערך לשדה מסוג json בסטראפי. מחרוזת חשופה נדחית ב-Postgres כ-JSON לא תקין (500),
 *  לכן עוטפים אותה כטקסט רב-לשוני — הקוראים כבר מוציאים ממנו את .he */
export function jsonText(s: string): { he: string; en: string; ru: string } {
	return { he: s, en: s, ru: s };
}

/** הודעה בעברית לכשל שמירה/פרסום — לפי הסיבה בפועל, ולא תמיד "בדקו את החיבור". */
export function saveErrorMessageHe(e: unknown): string {
	if (isNetworkError(e)) return NETWORK_ERROR_MESSAGE_HE;
	if (e instanceof StrapiError) {
		if (e.status === 401) return 'פג תוקף ההתחברות — התנתקו, התחברו מחדש ונסו שוב';
		// הסבר בעברית מהשרת (למשל "צפה כ…" — לקריאה בלבד) עדיף על הנוסח הכללי
		if (e.status === 403) return /[\u0590-\u05FF]/.test(e.serverMessage) ? e.serverMessage : 'לחשבון הזה אין הרשאת פרסום בשרת — פנו לסופר-אדמין';
		if (e.status === 413) return 'התוכן או התמונה גדולים מדי — נסו תמונה קטנה יותר';
		if (e.status >= 502) return 'שרת התוכן לא זמין כרגע — נסו שוב בעוד כמה דקות';
		return `השרת דחה את השמירה (${e.status})${e.serverMessage ? ': ' + e.serverMessage : ''}`;
	}
	return e instanceof Error ? e.message : String(e);
}

export async function strapiPost<T = any>(
	path: string,
	data: any,
	opts: { needAuth?: boolean; raw?: boolean } = {}
): Promise<T> {
	const url = `${BASE_URL}/api/${path}`;
	const body = opts.raw ? JSON.stringify(data) : JSON.stringify({ data });
	const res = await fetch(url, {
		method: 'POST',
		headers: buildHeaders(opts.needAuth ?? false),
		body
	});
	if (!res.ok) throw await responseError(`POST ${path}`, res);
	return res.json();
}

export async function strapiPut<T = any>(
	path: string,
	id: string | number,
	data: any
): Promise<T> {
	const url = `${BASE_URL}/api/${path}/${id}`;
	const res = await fetch(url, {
		method: 'PUT',
		headers: buildHeaders(true),
		body: JSON.stringify({ data })
	});
	if (!res.ok) throw await responseError(`PUT ${path}/${id}`, res);
	return res.json();
}

export async function strapiDelete<T = any>(path: string, id: string | number): Promise<T> {
	const url = `${BASE_URL}/api/${path}/${id}`;
	const res = await fetch(url, { method: 'DELETE', headers: buildHeaders(true) });
	if (!res.ok) throw await responseError(`DELETE ${path}/${id}`, res);
	// מחיקה מוצלחת עשויה לחזור כ-204 בלי גוף — אסור שזה ייחשב כישלון
	return res.json().catch(() => undefined as T);
}

/** Strapi 5 משטח attributes לתוך השורש של ה-object. גישה אחידה מחזירה תמיד object אחיד. */
export function flatten<T>(item: any): T & { id: number; documentId?: string } {
	if (!item) return item;
	const { attributes, ...rest } = item;
	return { ...rest, ...(attributes ?? {}) } as T & { id: number; documentId?: string };
}

export function flattenList<T>(resp: any): Array<T & { id: number; documentId?: string }> {
	const arr = resp?.data ?? [];
	return arr.map((x: any) => flatten<T>(x));
}

export async function safeStrapiList<T>(
	path: string,
	params: Record<string, any> = {},
	opts: { needAuth?: boolean } = {}
): Promise<Array<T & { id: number; documentId?: string }>> {
	try {
		const resp = await strapiGet(path, params, opts);
		return flattenList<T>(resp);
	} catch (e) {
		console.warn(`[strapi] ${path} fallback:`, e instanceof Error ? e.message : e);
		return [];
	}
}

export async function safeStrapiSingle<T>(
	path: string,
	params: Record<string, any> = {},
	opts: { needAuth?: boolean } = {}
): Promise<(T & { id: number }) | null> {
	try {
		const resp = await strapiGet(path, params, opts);
		if (!resp?.data) return null;
		return flatten<T>(resp.data);
	} catch (e) {
		console.warn(`[strapi] ${path} (single) fallback:`, e instanceof Error ? e.message : e);
		return null;
	}
}

// ───────────────────────── Auth ─────────────────────────

export interface StrapiLoginResult {
	jwt: string;
	user: StrapiUser;
}

export async function strapiLogin(identifier: string, password: string): Promise<StrapiLoginResult> {
	const res = await fetch(`${BASE_URL}/api/auth/local`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ identifier, password })
	});
	if (!res.ok) {
		const json = await res.json().catch(() => ({}));
		const msg = json?.error?.message || `Login failed: ${res.status}`;
		// StrapiError (יורש מ-Error): ההודעה זהה, ובנוסף הסטטוס — כדי שהדף יבדיל בין
		// "פרטים שגויים" (400) לתקלת שרת (5xx) ויציג לכל אחד הודעה ופעולה משלו
		throw new StrapiError(msg, res.status, json?.error?.message ?? '');
	}
	const data: StrapiLoginResult = await res.json();
	setJwt(data.jwt);
	return data;
}

export async function strapiRegister(input: {
	username: string;
	email: string;
	password: string;
}): Promise<StrapiLoginResult> {
	const res = await fetch(`${BASE_URL}/api/auth/local/register`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(input)
	});
	if (!res.ok) {
		const json = await res.json().catch(() => ({}));
		const msg = json?.error?.message || `Register failed: ${res.status}`;
		throw new StrapiError(msg, res.status, json?.error?.message ?? '');
	}
	const data: StrapiLoginResult = await res.json();
	setJwt(data.jwt);
	return data;
}

/** מפתח האתר לתיוג אתר-ההרשמה בבקאנד (registered_site). */
export const SITE_KEY = 'chachmei';

/** מסמן בבקאנד שהמשתמש הנוכחי נרשם דרך אתר זה. best-effort — לא חוסם את זרימת ההרשמה.
 *  הבקאנד מתייג רק חשבון חדש וללא ערך קיים, כך שבטוח לקרוא לזה גם אחרי התחברות. */
export async function claimRegistrationOrigin(): Promise<void> {
	try {
		await strapiPost('ch-users/claim-origin', { site: SITE_KEY }, { needAuth: true, raw: true });
	} catch {
		/* מתעלמים — התיוג הוא נחמד-שיהיה, לא קריטי */
	}
}

/** מחזיר את ה-URL להתחלת OAuth של Google דרך Strapi.
 *  שומר את returnTo ב-sessionStorage (Strapi v5 דורש callback מדויק בלי query params). */
export function googleOAuthStartUrl(returnTo: string = '/profile'): string {
	if (typeof sessionStorage !== 'undefined') {
		try { sessionStorage.setItem('chachmei-oauth-returnTo', returnTo); } catch {}
	}
	const callback = typeof window !== 'undefined'
		? `${window.location.origin}/auth/google-callback`
		: `/auth/google-callback`;
	// ניווט-דף-מלא ל-OAuth — חייב כתובת מוחלטת (לא עובר דרך ה-proxy, שהוא ל-fetch בלבד).
	return `${ABSOLUTE_URL}/api/connect/google?callback=${encodeURIComponent(callback)}`;
}

/** ה-callback של Strapi מחזיר ?access_token=<Google_token>. צריך להחליפו ב-JWT של Strapi דרך /auth/{provider}/callback. */
export async function strapiGoogleExchange(allQueryParams: URLSearchParams): Promise<StrapiLoginResult> {
	const qs = allQueryParams.toString();
	const res = await fetch(`${BASE_URL}/api/auth/google/callback?${qs}`, {
		headers: { 'Content-Type': 'application/json' }
	});
	if (!res.ok) {
		const json = await res.json().catch(() => ({}));
		const msg = json?.error?.message || `Google exchange failed: ${res.status}`;
		throw new Error(msg);
	}
	const data: StrapiLoginResult = await res.json();
	setJwt(data.jwt);
	return data;
}

// החשבון שהשרת זיהה בסשן הנוכחי (users/me) — למפתחות של נתונים שנשמרים במכשיר (deviceAccount.ts).
// הסשן = ה-JWT + מצב הצפייה: ב"צפה כגולש מחובר" אותו JWT של המנהל/ת מזוהה בשרת כ"גולש לדוגמה".
const sessionKey = (jwt: string) => `${viewMode() ?? ''}|${jwt.slice(-32)}`;
let account: { session: string; id: string | null } | null = null;
let meInFlight: { session: string; promise: Promise<StrapiUser | null> } | null = null;

export async function getCurrentUser(): Promise<StrapiUser | null> {
	const jwt = getJwt();
	if (!jwt) {
		account = null;
		return null;
	}
	const session = sessionKey(jwt);
	// קריאות מקבילות (לייאאוט + עמוד + טופס) חולקות בקשה אחת
	if (meInFlight?.session === session) return meInFlight.promise;
	const promise = (async () => {
		try {
			const data = await strapiGet<StrapiUser>('users/me?populate=role', {}, { needAuth: true });
			account = { session, id: data?.id != null ? String(data.id) : null };
			return data ?? null;
		} catch (e) {
			// מוחקים את הטוקן רק אם הוא באמת נדחה (401/403). תקלת רשת/CORS/5xx זמנית
			// לא אמורה למחוק טוקן תקף ולנעל את המשתמש בחוץ.
			const msg = e instanceof Error ? e.message : '';
			if (/\b40[13]\b/.test(msg)) setJwt(null);
			return null;
		} finally {
			meInFlight = null;
		}
	})();
	meInFlight = { session, promise };
	return promise;
}

/** מזהה החשבון של הסשן הנוכחי אם כבר ידוע (בלי בקשה לשרת) — null אם לא ידוע / לא מחובר */
export function knownAccountId(): string | null {
	const jwt = getJwt();
	return jwt && account?.session === sessionKey(jwt) ? account.id : null;
}

/** מזהה החשבון של הסשן הנוכחי (שואל את השרת רק אם עוד לא ידוע) — null = לא מחובר */
export async function currentAccountId(): Promise<string | null> {
	const jwt = getJwt();
	if (!jwt) return null;
	if (account?.session === sessionKey(jwt)) return account.id;
	const user = await getCurrentUser();
	return user?.id != null ? String(user.id) : null;
}

/** בעלי האתר — תמיד סופר-אדמין עם כל ההרשאות, ללא תלות בהגדרת role/app_role בבאקאנד.
 *  רשת ביטחון: גם אם רשומת המשתמש ב-Strapi לא תוייגה, הבעלים לא ננעל בחוץ. */
export const SUPER_ADMIN_EMAILS = new Set<string>([
	'yahavanter@gmail.com'
]);

export function isSuperAdminEmail(email: string | null | undefined): boolean {
	if (!email) return false;
	return SUPER_ADMIN_EMAILS.has(email.trim().toLowerCase());
}

/** האם המשתמש רשאי לערוך תוכן בחכמי העדה.
 *  "צפה כ…": השרת מחליף את הסשן עצמו (hooks.server.js), ולכן user כאן הוא "גולש לדוגמה" או אין — בלי מסכות. */
export function isChachmeiAdmin(user: StrapiUser | null | undefined): boolean {
	if (!user) return false;
	if (isSuperAdminEmail(user.email)) return true;
	if (user.app_role === 'super_admin' || user.app_role === 'ch_admin') return true;
	const roleType = user.role?.type?.toLowerCase();
	if (roleType === 'chachmei_editor') return true;
	if (roleType === 'super_admin') return true;
	const roleName = user.role?.name?.toLowerCase();
	if (roleName === 'chachmei editor' || roleName === 'chachmei admin') return true;
	return false;
}

/** סופר-אדמין — בעלי האתר. בנוסף לתוכן: מנהל אדמינים ואת חתימות האמנה. */
export function isSuperAdmin(user: StrapiUser | null | undefined): boolean {
	if (!user) return false;
	if (isSuperAdminEmail(user.email)) return true;
	if (user.app_role === 'super_admin') return true;
	return user.role?.type?.toLowerCase() === 'super_admin';
}

/** אדמין תוכן — מעלה תוכן בכל ההיכלות ומאשר תאריכי דיונים ישירות;
 *  בלי ניהול אדמינים ובלי ניהול חתימות האמנה (סופר-אדמין בלבד). */
export function isLimitedChachmeiAdmin(user: StrapiUser | null | undefined): boolean {
	return isChachmeiAdmin(user) && !isSuperAdmin(user);
}

/** רכז חכמי העדה — מוגדר ע"י סימון app_role='ch_coordinator' על המשתמש ב-Strapi */
export function isChachmeiCoordinator(user: StrapiUser | null | undefined): boolean {
	return user?.app_role === 'ch_coordinator';
}

/** מי רשאי לערוך כל חתימה באינדקס האמנה (אדמין/רכז). חותם רגיל עורך רק את שלו — לפי mine */
export function canEditAnyCharterEntry(user: StrapiUser | null | undefined): boolean {
	return isChachmeiAdmin(user) || isChachmeiCoordinator(user);
}

export function strapiLogout(): void {
	setJwt(null);
	// גם העוגייה המשותפת: בלעדיה הזיהוי האוטומטי היה מחבר את המשתמש מחדש מיד,
	// וגם שאר אתרי הרשת היו נשארים מחוברים אחרי "התנתקות"
	try {
		void fetch('/api/shared-session', { method: 'DELETE', keepalive: true });
	} catch {}
}
