import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getAd, isAdOwner, updateAdContent, normalizeLanding } from '$lib/server/adsStore';
import { ownerCandidateKeys } from '$lib/server/ownership';
import { notifyAdminsAdEdited } from '$lib/server/adsNotify';
import { adPayloadIssue } from '$lib/server/adBudget';
import { requireUser, roleOf } from '$lib/server/adsAdmin';

// עריכה מחדש של מודעה קיימת בידי המפרסם שהעלה אותה (דשבורד הנכס →
// הבונה → שלב השליחה), או בידי סופר-אדמין (מסך ניהול הפרסומות → "ערוך").
// תוכן בלבד: הסטטוס, התוקף, המסלול, התשלום והבעלות נשארים כפי שהיו,
// ורק edited_at מתעדכן.
// הזיהוי: Authorization Bearer, מאומת בשרת מול /users/me.
export const PUT: RequestHandler = async ({ params, request }) => {
    const user = await requireUser(request).catch(() => null);
    if (!user) throw error(401, 'צריך להתחבר כדי לערוך פרסומת');

    const ad = await getAd(params.id);
    if (!ad) throw error(404, 'הפרסומת לא נמצאה');
    const isOwner = isAdOwner(ownerCandidateKeys(user), ad);
    if (!isOwner && roleOf(user) !== 'super_admin') {
        throw error(403, 'אין לך הרשאה לערוך את הפרסומת הזו');
    }

    let payload: any;
    try {
        payload = await request.json();
    } catch {
        throw error(400, 'גוף הבקשה חייב להיות JSON תקין');
    }
    // פרסומת מוכנה (תמונה גמורה מהמפרסם): הטקסט בתוך התמונה, אין סלוגן לדרוש
    const readyMade = payload?.adStyle?.readyMade === true;
    const required = readyMade
        ? ['title', 'mainImage', 'gradient']
        : ['title', 'subtitle', 'mainImage', 'gradient'];
    for (const k of required) {
        if (!payload?.[k] || typeof payload[k] !== 'string') {
            throw error(400, `חסר שדה: ${k}`);
        }
    }
    if (!payload.landing || typeof payload.landing !== 'object') {
        throw error(400, 'חסר אובייקט landing');
    }

    // אכיפת התקרות גם בשרת — הבילדר אוכף בצד הלקוח, אבל בקשה ישירה עוקפת אותו
    const weightIssue = adPayloadIssue(payload);
    if (weightIssue) throw error(413, weightIssue);

    try {
        await updateAdContent(params.id, {
            title: payload.title,
            subtitle: payload.subtitle,
            hoverText: payload.hoverText ?? '',
            cta: payload.cta ?? '',
            gradient: payload.gradient,
            logo: payload.logo ?? '',
            mainImage: payload.mainImage,
            mainImageFit: payload.mainImageFit,
            // תמונה ייעודית לכרטיס הנייד: ריק = הוסרה; לא נשלחה = נשארת כמו שהיא
            mobileImage: typeof payload.mobileImage === 'string' ? payload.mobileImage : undefined,
            mobileImageFit: payload.mobileImageFit,
            // העיצוב שנקבע בבילדר נשמר גם בעריכה — בלעדיו עריכת טקסט
            // הייתה מאפסת את מיקום הלוגו, גובה הרצועה וצבע הכותרת
            adStyle: payload.adStyle,
            landing: normalizeLanding(payload.landing),
        });
    } catch (err) {
        console.error('ads PUT failed:', err);
        if (err instanceof Error && err.message.includes('→ 413')) {
            throw error(413, 'התמונות כבדות מדי — הקטינו תמונה ונסו שוב');
        }
        throw error(502, 'העדכון נכשל — נסו שוב בעוד רגע');
    }

    // העריכה לא עוברת אישור (מודעה מאושרת מתעדכנת באתר מיד) — הצוות חייב
    // לדעת עליה. best-effort: כשל בהתראה לא מפיל את העריכה.
    // עריכה של סופר-אדמין לא מתריעה - הוא עצמו הצוות
    if (isOwner) {
        await notifyAdminsAdEdited({
            adTitle: payload.title,
            previousTitle: ad.title,
            status: ad.status,
            editorName: user.name,
            editorEmail: user.email,
        });
    }

    return json({ ok: true, id: params.id, status: ad.status });
};
