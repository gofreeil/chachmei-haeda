import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { setViewAs } from '$lib/server/viewAs';
import { GUEST_LABEL, MEMBER_LABEL, mayViewAs, memberSession, realUser } from '$lib/server/viewAsAuth';

// "צפה כ…" — תפריט הפרופיל והפס הצף ViewAsUser.svelte מדברים רק עם הנתיב הזה
// (החוזה: ~/.claude/patterns/view-as.md). כאן תמיד לפי הסשן האמיתי, גם בזמן צפייה: hooks.server.js
// לא מחליף את הסשן בנתיב הזה. הסשן: ה-JWT בכותרת Authorization, ואם אין — העוגייה המשותפת.

const NO_STORE = { 'cache-control': 'private, no-store' };

/** המצב: האם מותר לצפות (לפי הסשן האמיתי), ומה מוצג עכשיו */
export const GET: RequestHandler = async ({ locals, request, cookies }) => {
    const admin = mayViewAs(await realUser(request, cookies).catch(() => null));
    const v = locals.viewAs;
    return json(
        { success: true, admin, viewAs: v ? { mode: v.mode, name: v.mode === 'member' ? MEMBER_LABEL : GUEST_LABEL } : null },
        { headers: NO_STORE },
    );
};

/** { mode: 'member' | 'guest' } — צפייה (למנהלים, נבדק שוב בכל בקשה ב-hooks.server.js) · { mode: 'real' } — חזרה */
export const POST: RequestHandler = async ({ request, cookies, url }) => {
    let body: { mode?: unknown } = {};
    try {
        body = await request.json();
    } catch {
        /* גוף ריק */
    }
    const mode = String(body?.mode ?? '');

    if (mode === 'real') {
        setViewAs(cookies, null);
        return json({ success: true }, { headers: NO_STORE });
    }
    if (mode !== 'member' && mode !== 'guest') {
        return json({ success: false, message: 'בחירה לא מוכרת — רעננו את הדף ונסו שוב' }, { status: 400, headers: NO_STORE });
    }
    const real = await realUser(request, cookies).catch(() => null);
    if (!real) {
        return json(
            { success: false, message: 'צריך להתחבר לחשבון הניהול שלך כדי לצפות — התחברו, רעננו את הדף ונסו שוב' },
            { status: 401, headers: NO_STORE },
        );
    }
    if (!mayViewAs(real)) {
        return json(
            { success: false, message: 'הצפייה כגולש מחובר או כאורח פתוחה למנהלי האתר בלבד' },
            { status: 403, headers: NO_STORE },
        );
    }
    if (mode === 'member' && !(await memberSession())) {
        setViewAs(cookies, null);
        return json(
            {
                success: false,
                message: 'החשבון "גולש לדוגמה" לא נמצא במאגר או שלא הצלחנו להיכנס אליו, ולכן אי אפשר לצפות כגולש מחובר כרגע. אפשר לצפות כאורח, או לנסות שוב בעוד כמה דקות',
            },
            { status: 503, headers: NO_STORE },
        );
    }
    setViewAs(cookies, mode, url.protocol === 'https:');
    return json({ success: true }, { headers: NO_STORE });
};
