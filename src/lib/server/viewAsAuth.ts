// ============================================================
// viewAsAuth.ts — מי רשאי/ת "צפה כ…", והסשן של "גולש מחובר" (ראו viewAs.ts).
//
// בכל בקשה בודקים מחדש מול Strapi, לפי הסשן האמיתי (העוגייה לבדה לא נותנת כלום):
// ה-JWT שהדפדפן שלח (Authorization), ואם אין — העוגייה המשותפת gofreeil-auth.
// רשאים: בעל/ת האתר וכל מנהל/ת של חכמי העדה — אותם כללים כמו isChachmeiAdmin (lib/strapi.ts).
// שני המצבים רק מורידים הרשאות.
// ============================================================

import type { Cookies } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { STRAPI_URL } from './strapiClient';
import { OWNER_EMAIL } from './adsAdmin';
import { SHARED_COOKIE } from './recovery';

/** החשבון המשותף לכל אתרי הרשת: חבר/ה רגיל/ה, בלי תפקידים ובלי תוכן. אף אחד לא נכנס אליו. */
export const VIEW_AS_MEMBER_EMAIL = 'viewas-member@gofreeil.com';
export const MEMBER_LABEL = 'גולש מחובר';
export const GUEST_LABEL = 'אורח';

const TIMEOUT_MS = 12_000;

export interface RealUser {
    id: number;
    email?: string | null;
    blocked?: boolean | null;
    app_role?: string | null;
    role?: { type?: string | null; name?: string | null } | null;
}

/** ה-JWT שבכותרת Authorization: Bearer (לא טוקן השרת) — או null */
export function bearerOf(request: Request): string | null {
    const m = /^Bearer\s+(.+)$/i.exec((request.headers.get('authorization') ?? '').trim());
    const jwt = m ? m[1].trim() : '';
    return jwt && jwt !== env.STRAPI_TOKEN ? jwt : null;
}

async function meOf(jwt: string): Promise<RealUser | null> {
    try {
        const res = await fetch(`${STRAPI_URL}/api/users/me?populate=role`, {
            headers: { Authorization: `Bearer ${jwt}` },
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        return res.ok ? ((await res.json()) as RealUser) : null;
    } catch {
        return null;
    }
}

/** מי שמחובר/ת באמת בבקשה הזאת (בדיקה טרייה מול Strapi) — או null */
export async function realUser(request: Request, cookies: Cookies): Promise<RealUser | null> {
    const bearer = bearerOf(request);
    if (bearer) return meOf(bearer);
    const shared = cookies.get(SHARED_COOKIE);
    return shared ? meOf(shared) : null;
}

/** האם מי שמחובר/ת באמת רשאי/ת לצפות — מנהל/ת של חכמי העדה, סופר-אדמין או בעל/ת האתר */
export function mayViewAs(u: RealUser | null | undefined): boolean {
    if (!u?.id || u.blocked) return false;
    if ((u.email ?? '').trim().toLowerCase() === OWNER_EMAIL) return true;
    if (u.app_role === 'super_admin' || u.app_role === 'ch_admin') return true;
    const t = (u.role?.type ?? '').toLowerCase();
    const n = (u.role?.name ?? '').toLowerCase();
    return t === 'chachmei_editor' || t === 'super_admin' || n === 'chachmei editor' || n === 'chachmei admin';
}

export interface MemberSession {
    id: number;
    /** JWT אישי של "גולש לדוגמה" — בזיכרון השרת בלבד, לבקשות קריאה בלבד. לא לדפדפן, לא לעוגייה, לא ליומן */
    jwt: string;
}

const MEMBER_TTL_MS = 10 * 60 * 1000;
let memberCache: { at: number; session: MemberSession } | null = null;
let memberLoading: Promise<MemberSession | null> | null = null;

const serverHeaders = () => ({ Authorization: `Bearer ${env.STRAPI_TOKEN}`, 'Content-Type': 'application/json' });

/** מזהה "גולש לדוגמה" לפי האימייל, עם טוקן השרת (בלי id קבוע בקוד) — null אם לא נמצא / חסום */
async function findMemberId(): Promise<number | null> {
    try {
        const url = `${STRAPI_URL}/api/users?filters[email][$eqi]=${encodeURIComponent(VIEW_AS_MEMBER_EMAIL)}`;
        const res = await fetch(url, { headers: serverHeaders(), signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) {
            console.warn('[view-as] member lookup failed:', res.status);
            return null;
        }
        const list = (await res.json()) as Array<{ id: number; email?: string; blocked?: boolean }>;
        const found = (Array.isArray(list) ? list : []).find(
            (u) => (u.email ?? '').trim().toLowerCase() === VIEW_AS_MEMBER_EMAIL,
        );
        return found && !found.blocked ? found.id : null;
    } catch (e) {
        console.warn('[view-as] member lookup failed:', e instanceof Error ? e.message.slice(0, 120) : e);
        return null;
    }
}

/** JWT של החשבון, כפי שהיה מקבל בכניסה דרך הרשת (POST /api/sso/issue-jwt עם טוקן השרת). רק אם ה-userId תואם */
async function mintJwt(id: number): Promise<string | null> {
    try {
        const res = await fetch(`${STRAPI_URL}/api/sso/issue-jwt`, {
            method: 'POST',
            headers: serverHeaders(),
            body: JSON.stringify({ email: VIEW_AS_MEMBER_EMAIL }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) {
            console.warn('[view-as] member token not issued:', res.status);
            return null;
        }
        const out = (await res.json().catch(() => null)) as { jwt?: unknown; userId?: unknown } | null;
        if (typeof out?.jwt !== 'string' || !out.jwt || String(out.userId) !== String(id)) {
            console.warn('[view-as] member token rejected: account mismatch');
            return null;
        }
        return out.jwt;
    } catch (e) {
        console.warn('[view-as] member token request failed:', e instanceof Error ? e.message.slice(0, 120) : e);
        return null;
    }
}

/** "גולש לדוגמה": המזהה וה-JWT (במטמון ~10 דקות) — או null (לא נמצא / חסום / ההנפקה נכשלה) */
export async function memberSession(): Promise<MemberSession | null> {
    if (memberCache && Date.now() - memberCache.at < MEMBER_TTL_MS) return memberCache.session;
    if (!env.STRAPI_TOKEN) return null;
    memberLoading ??= (async () => {
        const id = await findMemberId();
        const jwt = id ? await mintJwt(id) : null;
        memberCache = id && jwt ? { at: Date.now(), session: { id, jwt } } : null;
        return memberCache?.session ?? null;
    })().finally(() => (memberLoading = null));
    return memberLoading;
}
