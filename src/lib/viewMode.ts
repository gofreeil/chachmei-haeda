// ─────────────────────────────────────────────────────────────
// "צפה כ…" (~/.claude/patterns/view-as.md): האם הדפדפן נמצא עכשיו בצפייה — לפי העוגייה הקריאה
// view_as_on, שרק השרת קובע ומוחק (אחרי שאימת שמי שמחובר/ת באמת הוא/היא מנהל/ת).
// משמש רק את שכבת הסשן בדפדפן (lib/strapi.ts) ואת הנתונים שנשמרים במכשיר (lib/deviceAccount.ts):
// אורח = אין סשן; בצפייה לא מעבירים נתוני מכשיר ישנים לחשבון. אין כאן בדיקות הרשאה.
// ─────────────────────────────────────────────────────────────

export type ViewMode = 'member' | 'guest';

export function viewMode(): ViewMode | null {
	if (typeof document === 'undefined') return null;
	const v = /(?:^|;\s*)view_as_on=(member|guest)(?:;|$)/.exec(document.cookie)?.[1];
	return v === 'member' || v === 'guest' ? v : null;
}
