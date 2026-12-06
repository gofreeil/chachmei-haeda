import type { PageServerLoad } from './$types';
import { getStrapiMe } from '$lib/server/strapiClient';

// זיהוי מראש דרך העוגייה המשותפת gofreeil-auth (.gofreeil.com): מי שכבר מחובר
// באתר אחר של יוצאים לחירות רואה "המשך כ-<שם>" בלחיצה אחת. עוגייה מתה או
// חסרה → null, וכפתור ה-SSO מוצג כאפשרות משנית בלבד (לא כהבטחה שתיכשל).
const SHARED_COOKIE = 'gofreeil-auth';

// username שנוצר אוטומטית בהתחברות חברתית (google_1164…, facebook_123…) הוא מזהה, לא שם.
const MACHINE_USERNAME = /^[a-z][a-z0-9]*[_-]\d{5,}$/i;

function friendlyName(me: { nickname?: string | null; name?: string | null; username?: string | null; email: string }): string {
	for (const raw of [me.nickname, me.name, me.username]) {
		const s = (raw ?? '').trim();
		if (s && !s.includes('@') && !MACHINE_USERNAME.test(s)) return s;
	}
	return (me.email.split('@')[0] ?? '').trim();
}

// מספר הוואטסאפ של אדמין הרשת (כפתור "נתקלת בבעיה?"): מקור אחד באתר הקהילה, עם גיבוי קבוע
let supportWaCache: { at: number; wa: string } | null = null;
async function fetchSupportWa(): Promise<string> {
	if (supportWaCache && Date.now() - supportWaCache.at < 5 * 60_000) return supportWaCache.wa;
	let wa = '972508750632';
	try {
		const r = await fetch('https://community.gofreeil.com/api/support-wa', { signal: AbortSignal.timeout(1500) });
		const j = (await r.json()) as { wa?: string };
		if (j?.wa && /^\d{11,13}$/.test(j.wa)) wa = j.wa;
	} catch { /* נשאר הגיבוי */ }
	supportWaCache = { at: Date.now(), wa };
	return wa;
}

export const load: PageServerLoad = async ({ cookies }) => {
	let ssoName: string | null = null;
	const sharedJwt = cookies.get(SHARED_COOKIE);
	if (sharedJwt) {
		try {
			const me = await getStrapiMe(sharedJwt);
			if (me?.email) {
				ssoName = friendlyName(me) || 'חבר הקהילה';
			}
		} catch {
			/* Strapi לא זמין - מציגים את הדף הרגיל */
		}
	}
	return { supportWa: await fetchSupportWa(), ssoName };
};
