import { json } from '@sveltejs/kit';
import {
	LEGACY_VIEW_COOKIES,
	VIEW_AS_COOKIE,
	VIEW_AS_ON_COOKIE,
	parseViewAs,
	readOnlyMessage,
	setViewAs
} from '$lib/server/viewAs';
import { mayViewAs, memberSession, realUser } from '$lib/server/viewAsAuth';

// נתיבי סריקה של בוטים (וורדפרס/PHP/קבצי סודות) — לאתר הזה אין אף אחד מהם. בלי הקיצור כל
// ניסיון כזה מרנדר את דף ה-404 המלא (כולל ה-layout) ועולה זמן CPU; עונים בשורה אחת, ו-s-maxage
// נותן ל-CDN של Vercel לזכור את התשובה כך שחזרה על אותו נתיב לא מגיעה לפונקציה.
const JUNK_PATH =
	/\.(?:php\d*|aspx?|jsp|cgi)$|^\/(?:wp-[^/]*|wordpress|phpmyadmin|cgi-bin|\.env[^/]*|\.git|\.aws|\.ssh)(?:\/|$)/i;

// ============================================================
// "צפה כ…" (lib/server/viewAs.ts) — מחליפים את הסשן עצמו, לא מסכים תפקיד.
// הסשן באתר הזה הוא ה-JWT שהדפדפן שולח בכותרת Authorization (ל-proxy ולנתיבי השרת), והעוגייה
// המשותפת gofreeil-auth. בצפייה הבקשה ממשיכה כאילו "גולש לדוגמה" שלח אותה (ה-JWT שלו, רק בקריאה),
// או בלי סשן בכלל (אורח). העוגייה לבדה לא נותנת כלום: בכל בקשה בודקים מחדש מול Strapi
// שמי שמחובר/ת באמת רשאי/ת (viewAsAuth.ts).
// ============================================================

/** תמיד בזהות האמיתית: הבחירה/החזרה, השיתוף/ההתנתקות ברשת, וההתחברות (Strapi auth, callbacks) */
const VIEW_AS_REAL_PATH = /^\/(?:api\/view-as|api\/shared-session|api\/auth|auth)(?:\/|$)/;
/** דפי ההתחברות: טופס בהם מותר גם בצפייה (כניסה לחשבון אחר) */
const AUTH_PAGE = /^\/(?:login|signup|forgot-password|reset-password|admin\/login)(?:\/|$)/;
/** כניסה לדפי ההתחברות מבטלת מצב אורח (אחרת הכניסה הייתה משאירה את המסך מנותק) */
const GUEST_ENDS = /^\/(?:login|signup|auth|admin\/login)(?:\/|$)/;
/** ציבורי ולא תלוי-משתמש — בלי בדיקת זהות */
const PUBLIC_PATH = /^\/api\/ad-image\//;
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * תשובה לבקשת שינוי בזמן צפייה: הסבר ברור, בפורמט שהמסך ששלח אותה יודע להציג
 * (form action / דף HTML / JSON בצורת שגיאת Strapi, שהלקוח ב-lib/strapi.ts קורא את error.message שלה)
 * @param {Request} request
 * @param {'member' | 'guest'} mode
 */
function readOnlyResponse(request, mode) {
	const message = readOnlyMessage(mode);
	if (request.headers.get('x-sveltekit-action') === 'true') {
		return json({ type: 'failure', status: 403, data: JSON.stringify([{ error: 1, message: 1 }, message]) });
	}
	const accept = request.headers.get('accept') ?? '';
	if (accept.includes('text/html') && !accept.includes('application/json')) {
		const safe = message.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
		return new Response(
			`<!doctype html><meta charset="utf-8"><body dir="rtl" style="font-family:sans-serif;padding:2em"><p>${safe}</p><p><a href="javascript:history.back()">← חזרה</a></p>`,
			{ status: 403, headers: { 'content-type': 'text/html; charset=utf-8' } }
		);
	}
	return json(
		{
			data: null,
			error: { status: 403, name: 'ViewAsReadOnly', message },
			message,
			code: 'view_as_read_only'
		},
		{ status: 403 }
	);
}

/**
 * @param {import('@sveltejs/kit').RequestEvent} event
 * @returns {Promise<Response | null>} תשובה מוכנה (חסימה) או null להמשך
 */
async function viewAsStep(event) {
	const { cookies, url, request, locals } = event;
	for (const old of LEGACY_VIEW_COOKIES) if (cookies.get(old) !== undefined) cookies.delete(old, { path: '/' });
	const mode = parseViewAs(cookies.get(VIEW_AS_COOKIE));
	if (!mode) {
		// ערך לא מוכר (למשל 'u:<id>' הישן), או סימון צפייה בלי צפייה — מנקים, אחרת הפס הצף היה חושב שצופים
		if (cookies.get(VIEW_AS_COOKIE) !== undefined || cookies.get(VIEW_AS_ON_COOKIE) !== undefined) setViewAs(cookies, null);
		return null;
	}
	const path = url.pathname;
	if (mode === 'guest' && GUEST_ENDS.test(path)) {
		setViewAs(cookies, null);
		return null;
	}

	// ההרשאה נבדקת בכל בקשה מול הסשן האמיתי, בבדיקה טרייה מול Strapi
	const real = await realUser(request, cookies).catch(() => null);
	if (!mayViewAs(real)) {
		setViewAs(cookies, null);
		return null;
	}
	locals.viewAs = { mode, swapped: false };
	if (VIEW_AS_REAL_PATH.test(path)) return null;

	/** @type {string | null} */
	let memberJwt = null;
	if (mode === 'member') {
		const member = await memberSession().catch(() => null);
		if (!member) {
			// בלי החשבון המשותף אין צפייה כגולש מחובר — לעולם לא בזהות של המנהל/ת
			console.warn('[view-as] member session unavailable — view ended');
			setViewAs(cookies, null);
			locals.viewAs = null;
			return null;
		}
		memberJwt = member.jwt;
	}
	if (!READ_METHODS.has(request.method)) {
		if (AUTH_PAGE.test(path)) return null; // טופס התחברות / איפוס סיסמה — לא כתיבה בשם הנצפה
		console.info(`[view-as] read-only: blocked ${request.method} ${path}`);
		return readOnlyResponse(request, mode);
	}

	// מכאן הבקשה ממשיכה בסשן המוחלף: מי שפנה עם JWT מקבל את של "גולש לדוגמה" (אורח — בלי JWT),
	// ועוגיות הדפדפן (כולל gofreeil-auth של המנהל/ת) לא עוברות הלאה ל-Strapi דרך ה-proxy
	locals.viewAs.swapped = true;
	const headers = new Headers(request.headers);
	headers.delete('cookie');
	if (headers.has('authorization')) {
		if (memberJwt) headers.set('authorization', `Bearer ${memberJwt}`);
		else headers.delete('authorization');
	}
	event.request = new Request(request, { headers });
	// זיהוי פסיבי מהעוגייה המשותפת כבוי בצפייה (היא של המנהל/ת)
	const get = cookies.get;
	const getAll = cookies.getAll;
	cookies.get = (name, opts) => (name === 'gofreeil-auth' ? undefined : get(name, opts));
	cookies.getAll = (opts) => getAll(opts).filter((c) => c.name !== 'gofreeil-auth');
	return null;
}

/** @type {import('@sveltejs/kit').Handle} */
export async function handle({ event, resolve }) {
	if (event.request.method === 'GET' && JUNK_PATH.test(event.url.pathname)) {
		return new Response('Not found', {
			status: 404,
			headers: {
				'content-type': 'text/plain; charset=utf-8',
				'cache-control': 'public, s-maxage=86400'
			}
		});
	}
	if (PUBLIC_PATH.test(event.url.pathname)) return resolve(event);

	// "צפה כ…": מכאן והלאה הסשן הוא של "גולש לדוגמה" (או אין — אורח)
	const blocked = await viewAsStep(event);
	if (blocked) return blocked;
	return resolve(event);
}
