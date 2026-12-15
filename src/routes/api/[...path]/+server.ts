// ─────────────────────────────────────────────────────────────
// Proxy שקוף ל-Strapi (api.gofreeil.com).
//
// למה: הדפדפן קורא כאן ל-same-origin (`/api/...` על הדומיין של האתר), ו-Vercel/השרת
// מעביר את הבקשה אל שרת ה-API מאחורי הקלעים. כך הדפדפן לעולם לא פונה ישירות
// ל-api.gofreeil.com — ומשתמשים שאצלם הדומיין הזה חסום (חוסם-פרסומות / DNS מסנן /
// רשת/VPN) כבר לא מקבלים "failed to fetch" בהרשמה / התחברות / חתימה.
//
// הערות:
//  • קריאות צד-שרת (SSR) פונות ישירות ל-Strapi ולא עוברות דרך כאן (ראה BASE_URL ב-strapi.ts).
//  • אין CORS כאן — הבקשה היא same-origin, אז אין preflight כלל.
//  • ה-JWT עובר בכותרת Authorization (לא בעוגיות), לכן די להעביר אותה כמו-שהיא.
//  • OAuth (ניווט-דף-מלא) לא עובר כאן — הוא פונה ישירות לדומיין ה-API.
//  • כל כתיבה (POST/PUT/PATCH/DELETE) שנכשלת נרשמת ליומן עם סיכום מה נשלח
//    (מפתחות ואורכים, בלי תוכן אישי) — אחרת 500 גנרי של המאגר לא ניתן לשחזור.
//  • 5xx של כתיבה: ניסיון חוזר אחד אחרי 1.5 שניות (ראו writeRetryable).
//  • "צפה כ…" (lib/server/viewAs.ts): hooks.server.js כבר החליף את ה-JWT בבקשה (גולש מחובר / אורח),
//    הסיר את העוגיות וחסם כתיבות. כאן רק רשת ביטחון לכתיבה, ו"מי אני" של אורח = לא מחובר.
// ─────────────────────────────────────────────────────────────
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { summarizeForLog } from '$lib/fieldLimits';
import { readOnlyMessage } from '$lib/server/viewAs';

const BACKEND = 'https://api.gofreeil.com';

// כותרות שאסור להעביר הלאה (hop-by-hop / כאלה שיסביבו בעיה).
const SKIP_REQUEST_HEADERS = new Set(['host', 'connection', 'content-length', 'accept-encoding']);

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const RETRY_DELAY_MS = 1500;

/**
 * האם כדאי לנסות שוב אחרי 5xx. הרשמה/התחברות לעולם לא (אסור ליצור משתמש פעמיים,
 * ולא רוצים להכפיל ניסיונות סיסמה), ולא העלאת קבצים. POST: רק 500/503 — השרת
 * נכשל לפני שכתב; 502/504 הם שער שנתקע וייתכן שהכתיבה כן הצליחה (כפילות).
 * PUT/PATCH/DELETE אידמפוטנטיים, ולכן חוזרים על כל 5xx.
 */
function writeRetryable(method: string, path: string, status: number): boolean {
	if (status < 500 || path.startsWith('auth/') || path.startsWith('upload')) return false;
	return method === 'POST' ? status === 500 || status === 503 : true;
}

/** סיכום גוף בקשה ליומן — בלי תוכן אישי (מפתחות ואורכים בלבד) */
function summarizeBody(buf: ArrayBuffer | undefined, contentType: string): string {
	if (!buf || buf.byteLength === 0) return 'empty';
	if (!/json/i.test(contentType) || buf.byteLength > 2_000_000) return `${contentType || 'unknown'} ${buf.byteLength}B`;
	try {
		return `${buf.byteLength}B ${JSON.stringify(summarizeForLog(JSON.parse(new TextDecoder().decode(buf))))}`;
	} catch {
		return `${buf.byteLength}B (not json)`;
	}
}

const handle: RequestHandler = async ({ params, request, url, locals }) => {
	const path = params.path ?? '';
	const target = `${BACKEND}/api/${path}${url.search}`;

	const view = locals.viewAs?.swapped ? locals.viewAs.mode : null;
	if (view && WRITE_METHODS.has(request.method)) {
		const message = readOnlyMessage(view);
		console.info(`[view-as] read-only: skipped ${request.method} /api/${path}`);
		return json({ data: null, error: { status: 403, name: 'ViewAsReadOnly', message }, message }, { status: 403 });
	}
	// אורח = אין סשן: "מי אני" עונה "לא מחובר" (200 ריק), כך שהדפדפן לא מוחק את ה-JWT השמור של המנהל/ת
	if (view === 'guest' && /^users\/me\/?$/.test(path)) {
		return json(null, { headers: { 'cache-control': 'private, no-store' } });
	}

	const headers = new Headers();
	for (const [key, value] of request.headers) {
		if (!SKIP_REQUEST_HEADERS.has(key.toLowerCase())) headers.set(key, value);
	}

	const isWrite = WRITE_METHODS.has(request.method);
	const body = request.method !== 'GET' && request.method !== 'HEAD' ? await request.arrayBuffer() : undefined;
	const send = () => fetch(target, { method: request.method, headers, ...(body ? { body } : {}) });

	let upstream: Response;
	try {
		upstream = await send();
		if (isWrite && writeRetryable(request.method, path, upstream.status)) {
			console.warn(`[proxy] ${upstream.status} on ${request.method} /api/${path}, retrying once`);
			await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
			upstream = await send();
		}
	} catch (err) {
		if (isWrite) {
			console.error(
				`[proxy] ${request.method} /api/${path} unreachable: ${err instanceof Error ? err.message : err} | sent: ${summarizeBody(body, headers.get('content-type') ?? '')}`
			);
		}
		return new Response(JSON.stringify({ error: { message: 'Upstream unreachable' } }), {
			status: 502,
			headers: { 'content-type': 'application/json' }
		});
	}

	// מעבירים רק כותרות תוכן רלוונטיות (בלי CORS/hop-by-hop — הבקשה same-origin).
	const outHeaders = new Headers();
	const ct = upstream.headers.get('content-type');
	if (ct) outHeaders.set('content-type', ct);
	const cd = upstream.headers.get('content-disposition');
	if (cd) outHeaders.set('content-disposition', cd);

	// 204/205/304 חייבים גוף null — אחרת new Response זורק, וכל מחיקה (Strapi מחזיר
	// 204) הגיעה לדפדפן כ-500 למרות שבוצעה בשרת.
	const nullBody = upstream.status === 204 || upstream.status === 205 || upstream.status === 304;
	const out = nullBody ? null : await upstream.arrayBuffer();

	// כשל כתיבה: הסטטוס, מה שהמאגר ענה, ומה נשלח (בלי תוכן אישי). הרשמה/התחברות
	// שנכשלות נרשמות כאן גם הן — כך אפשר לבדוק "לא הצלחתי להירשם" בלי לנחש.
	if (isWrite && upstream.status >= 400) {
		const reply = out ? new TextDecoder().decode(out).slice(0, 300) : '';
		const log = upstream.status >= 500 ? console.error : console.warn;
		log(
			`[proxy] write failed: ${request.method} /api/${path} → ${upstream.status}: ${reply} | sent: ${summarizeBody(body, headers.get('content-type') ?? '')}`
		);
	}
	return new Response(out, { status: upstream.status, headers: outHeaders });
};

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
