// ============================================================
// viewAs.ts — "צפה כ…" למנהלים: רואים את האתר *בדיוק* כמו גולש מחובר רגיל או כמו אורח.
// החוזה המשותף לכל אתרי הרשת: ~/.claude/patterns/view-as.md
//
// הסשן באתר הזה הוא ה-JWT שהדפדפן שומר (localStorage) ושולח בכותרת Authorization דרך ה-proxy
// (src/routes/api/[...path]) ולנתיבי השרת. אין כאן מסכת תפקיד ואין קוד צפייה בדפים —
// hooks.server.js מחליף את הסשן עצמו בבקשה:
//   'member' — בבקשות קריאה ה-JWT של המנהל/ת מוחלף ב-JWT של החשבון המשותף "גולש לדוגמה"
//              (viewas-member@gofreeil.com, חבר רגיל בלי תפקידים ובלי תוכן), שהונפק בשרת ונשמר
//              בזיכרון השרת בלבד. לכן /api/users/me, "שלי", התיקים ובדיקות ההרשאה רואים חבר/ה רגיל/ה.
//   'guest'  — אין סשן בכלל: ה-JWT לא נשלח (lib/strapi.ts) ולא עובר הלאה, ו-/api/users/me עונה "לא מחובר".
// הצפייה לקריאה בלבד: כל בקשת שינוי נחסמת ב-hook עם הסבר, וכל כתיבה ל-Strapi באותה בקשה
// נעצרת ב-strapiClient וב-proxy (רשת ביטחון). הבחירה: תפריט הפרופיל והפס הצף ViewAsUser.svelte
// → /api/view-as; האימות: viewAsAuth.ts.
// ============================================================

import type { Cookies } from '@sveltejs/kit';
import { getRequestEvent } from '$app/server';

export const VIEW_AS_COOKIE = 'view_as';
/** עוגייה קריאה בדפדפן (לא httpOnly): צפייה פעילה — 'member' או 'guest' */
export const VIEW_AS_ON_COOKIE = 'view_as_on';
/** עוגיות הגרסאות הקודמות (מסכת "משתמש רגיל" / "אדמין" / "אורח", הדמיית תפקיד) — נמחקות כשנראות */
export const LEGACY_VIEW_COOKIES = ['view_as_user', 'view_as_mm', 'super_view_role', 'role_sim_active'] as const;
export const VIEW_AS_MAX_AGE = 60 * 60 * 12;

export type ViewAsMode = 'member' | 'guest';

/** ערך העוגייה → המצב (null = התצוגה האמיתית / ערך לא מוכר, למשל 'u:<id>' של הגרסה הקודמת) */
export function parseViewAs(value: string | undefined | null): ViewAsMode | null {
    return value === 'member' || value === 'guest' ? value : null;
}

/** קובע/מוחק את שתי העוגיות יחד (null = חזרה לתצוגה האמיתית) */
export function setViewAs(cookies: Cookies, mode: ViewAsMode | null, secure = true): void {
    if (!mode) {
        cookies.delete(VIEW_AS_COOKIE, { path: '/' });
        cookies.delete(VIEW_AS_ON_COOKIE, { path: '/' });
        return;
    }
    const base = { path: '/', sameSite: 'lax' as const, secure, maxAge: VIEW_AS_MAX_AGE };
    cookies.set(VIEW_AS_COOKIE, mode, { ...base, httpOnly: true });
    cookies.set(VIEW_AS_ON_COOKIE, mode, { ...base, httpOnly: false });
}

/** האם הבקשה הנוכחית רצה בזהות המוחלפת (גולש מחובר או אורח) — לקריאה בלבד */
export function isViewing(): boolean {
    try {
        return !!getRequestEvent().locals.viewAs?.swapped;
    } catch {
        return false; // מחוץ לבקשה (cron / build)
    }
}

/** ההסבר שמוצג על כל בקשת שינוי בזמן צפייה */
export function readOnlyMessage(mode: ViewAsMode): string {
    const as = mode === 'guest' ? 'כאורח' : 'כגולש מחובר';
    return `👁️ זו צפייה ${as}, לקריאה בלבד: שום שינוי לא נשמר. כדי לפעול בחשבון שלך — "חזרה" בפס שבפינת המסך.`;
}

/** "צפה כ…" — לקריאה בלבד: שום כתיבה לא יוצאת למאגר */
export class ViewAsReadOnlyError extends Error {
    constructor(method: string, path: string) {
        super(`[view-as] read-only: ${method} ${path} not sent`);
        this.name = 'ViewAsReadOnlyError';
    }
}

/** רשת הביטחון של לקוח Strapi בשרת: כתיבה בזמן צפייה נעצרת כאן */
export function assertWritable(method: string, path: string): void {
    if (!isViewing()) return;
    console.info(`[view-as] read-only: skipped ${method} ${path}`);
    throw new ViewAsReadOnlyError(method, path);
}
