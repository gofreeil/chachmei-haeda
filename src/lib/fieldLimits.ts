// ============================================================
// מגבלות עמודות המאגר, והתאמת קלט לאורך המותר — במקום לחסום משתמש.
//
// למה: עמודת `string` ב-Strapi היא varchar(255). ערך ארוך יותר לא נדחה בצורה
// מסודרת: מסד הנתונים נכשל, Strapi מחזיר 500 גנרי, והרשומה כולה (חתימה,
// בקשה, מודעה) לא נשמרת בגלל שדה אחד. עמודות `text` ו-`json` ללא הגבלה.
// (נתפס באינדקס: קישור וואטסאפ עם טקסט מודבק של 480 תווים הפיל הגשה שלמה.)
//
// הכלל: שדה אופציונלי לא מפיל שמירה. מתאימים את הערך ושומרים, ומודיעים מה
// הותאם. קוד נקי מ-DOM — משמש גם את הדפדפן וגם את השרת.
// ============================================================

/** אורך עמודת `string` של Strapi */
export const STRING_MAX = 255;

/** חיתוך בטוח: בלי לחצות זוג-חלופה (אימוג'י) באמצע */
export function clipText(v: unknown, max = STRING_MAX): string {
	const s = String(v ?? '').trim();
	if (s.length <= max) return s;
	let out = s.slice(0, max);
	const last = out.charCodeAt(out.length - 1);
	if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
	return out.trimEnd();
}

export type UrlNote =
	/** הקישור נשמר כמו שהוא */
	| ''
	/** הוצא מתוך טקסט מודבק, או נוסף לו https:// */
	| 'fixed'
	/** היה ארוך מדי — נשמר בלי פרמטרי השאילתה */
	| 'cut'
	/** לא ניתן להתאים (אינו קישור, או ארוך מדי גם בלי פרמטרים) — לא נשמר */
	| 'dropped';

/**
 * קישור: מחלץ את ה-URL מתוך טקסט מודבק (מי שהדביק הודעה שלמה), מוסיף https://
 * לכתובת חשופה, ואם הוא עדיין ארוך מדי — מוריד את פרמטרי השאילתה. אם גם זה לא
 * מספיק, הקישור לא נשמר (והקורא מודיע על כך).
 */
export function fitUrl(raw: unknown, max = STRING_MAX): { value: string; note: UrlNote } {
	const v = String(raw ?? '').trim();
	if (!v) return { value: '', note: '' };

	let url = v.match(/https?:\/\/\S+/i)?.[0] ?? '';
	if (!url) {
		// כתובת חשופה (my-site.co.il/page) — מוסיפים סכמה. כל דבר אחר אינו קישור.
		if (/^[^\s/@]+\.[^\s/@]{2,}(?:[/?#]\S*)?$/.test(v)) url = `https://${v}`;
		else return { value: '', note: 'dropped' };
	}
	let note: UrlNote = url === v ? '' : 'fixed';
	if (url.length > max) {
		url = url.split(/[?#]/)[0];
		note = 'cut';
	}
	if (url.length > max) return { value: '', note: 'dropped' };
	return { value: url, note };
}

/**
 * שדה קישור בטופס ניהול: ערך שנכנס לעמודה נשמר בדיוק כפי שהוקלד (גם טקסט חופשי — כך
 * זה עבד עד היום). רק ערך ארוך מדי, שהיה מפיל את השמירה כולה ב-500, מותאם: הקישור
 * מוצא מתוך הטקסט, או נשמר בלי פרמטרי השאילתה; ואם גם זה לא מספיק — לא נשמר.
 * `notice` ריק כשלא הותאם דבר; אחרת משפט קצר להצגה למנהל ליד כפתור השמירה.
 */
export function fitLongUrl(raw: unknown, max = STRING_MAX, label = 'הקישור'): { value: string; notice: string } {
	const v = String(raw ?? '').trim();
	if (v.length <= max) return { value: v, notice: '' };
	const f = fitUrl(v, max);
	if (f.value) {
		return {
			value: f.value,
			notice:
				f.note === 'cut'
					? `${label} היה ארוך מדי — נשמר בלי הפרמטרים שאחרי הסימן ?`
					: `${label} חולץ מתוך הטקסט שהודבק`
		};
	}
	return { value: '', notice: `${label} ארוך מדי (מעל ${max} תווים) ולא נשמר — הדביקו קישור קצר יותר` };
}

/**
 * טלפון: מוריד רווחי-שוליים ותווים שאינם חלק ממספר, וממיר קידומת בינלאומית
 * ישראלית (+972 / 972 / 00972) לאפס. מספר זר נשאר כפי שהוקלד (רק מנוקה).
 */
export function normalizePhone(raw: unknown, max = 40): string {
	let s = String(raw ?? '')
		.replace(/[\u200e\u200f\u202a-\u202e]/g, '') // סימוני כיווניות מודבקים
		.replace(/[^\d+\-\s]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	const il = s.replace(/[\s\-]/g, '').match(/^(?:\+|00)?972(\d{8,9})$/);
	if (il) s = '0' + il[1];
	return clipText(s, max);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** האם המחרוזת נראית כמו כתובת אימייל (אחרי trim) */
export function looksLikeEmail(v: unknown): boolean {
	return EMAIL_RE.test(String(v ?? '').trim());
}

// תו שיכול להופיע בכתובת אימייל: לא רווח, לא @, לא פיסוק/סוגריים עוטפים, לא סימוני כיווניות
const EM = '[^\\s@<>()\\[\\]"\',;:\\u200e\\u200f\\u202a-\\u202e]';
const EMAIL_IN_TEXT = new RegExp(`${EM}+@${EM}+\\.${EM}{2,}`);

/**
 * כתובת אימייל מתוך טקסט מודבק ("שלום, המייל שלי הוא a@b.co.il."): הראשונה שנמצאה,
 * בלי נקודה/מקף בסוף. ריק אם אין. מי שהדביק משפט שלם לא נחסם על "כתובת לא תקינה".
 */
export function extractEmail(raw: unknown): string {
	const m = String(raw ?? '').match(EMAIL_IN_TEXT);
	return m ? m[0].replace(/[.\-_]+$/, '') : '';
}

/**
 * מתאים כמה שדות-טקסט לאורך המותר, ומחזיר את התוויות של מה שנחתך — כדי
 * שמי שמאשר (או המגיש) יידע. משנה את `values` במקום.
 * @param labels מפתח → שם קצר בעברית להודעה
 */
export function fitLengths(
	values: Record<string, unknown>,
	labels: Record<string, string>,
	max = STRING_MAX
): string[] {
	const changed: string[] = [];
	for (const [k, label] of Object.entries(labels)) {
		const v = String(values[k] ?? '');
		if (v.length <= max) continue;
		values[k] = clipText(v, max);
		changed.push(`${label} (נחתך)`);
	}
	return changed;
}

/**
 * סיכום של גוף בקשה ליומן — בלי תוכן אישי: מפתחות, אורכי מחרוזות וגודל כולל.
 * כך אפשר לשחזר 500 של המאגר (למשל "name=300") בלי לרשום שם, טלפון או מייל.
 */
export function summarizeForLog(body: unknown, depth = 0): unknown {
	if (body == null) return null;
	if (typeof body === 'string') return `str(${body.length})`;
	if (typeof body === 'number' || typeof body === 'boolean') return typeof body;
	if (Array.isArray(body)) return depth > 2 ? `arr(${body.length})` : body.slice(0, 20).map((x) => summarizeForLog(x, depth + 1));
	if (typeof body === 'object') {
		if (depth > 2) return `obj(${Object.keys(body as object).length})`;
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(body as Record<string, unknown>)) out[k] = summarizeForLog(v, depth + 1);
		return out;
	}
	return typeof body;
}
