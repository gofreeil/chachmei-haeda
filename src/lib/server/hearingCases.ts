// ============================================================
// hearingCases.ts — תיקי דין תורה: פתיחה ע"י תובע רשום, ואישור המועד
// ע"י שלושת הצדדים — כשכל אחד מהם יכול לאשר רק בשם עצמו.
//
// אחסון: אוסף ch-hearing-requests הקיים — אפס שינוי סכמה בבאקאנד.
// מצב התיק (מי התובע, פרטי הנתבע, האישורים) נשמר כ-JSON בעמודת
// documentsNotes (מסומן ב-_case). ה-documentId של Strapi (לא-ניתן-לניחוש)
// הוא המזהה בקישור /case/<id> שהתובע משתף.
//
// הרשאות (נאכפות כאן בלבד, בצד השרת, מול JWT מאומת ב-/api/users/me):
//   • פתיחת תיק — כל משתמש מחובר; הוא נרשם כתובע (plaintiffUserId).
//   • אישור התובע — רק המשתמש שפתח את התיק.
//   • אישור הנתבע — רק משתמש מחובר שאינו התובע, ששמו בחשבון (כינוי/שם משתמש)
//     תואם לשם הנתבע שהתובע הקליד; וכשלשניהם יש טלפון — גם הטלפון חייב להתאים.
//   • אישור בית הדין — אדמין של חכמי העדה בלבד.
//   • חדר מפגש וירטואלי (איתניום) — בית הדין פותח וסוגר; נכנסים רק בית הדין
//     והצדדים בתיק (הנתבע — אחרי שאישר, רק החשבון שאישר).
// שום דגל מהדפדפן לא נחשב.
// ============================================================

import { error } from '@sveltejs/kit';
import { strapiGet, strapiPost, strapiPut, getStrapiMe, StrapiContentTypeError } from './strapiClient';
import { roleOf, ADMIN_ROLES } from './adsAdmin';
import { clipText, normalizePhone } from '../fieldLimits';
import { resolveAdminUserIds } from './adsNotify';
import {
    createRoom,
    eitaniumConfigured,
    EitaniumError,
    type EitaniumRoom,
    hostEntryUrl,
    openSecret,
    participantEntryUrl,
    sealSecret,
} from './eitanium';

const ENDPOINT = '/api/ch-hearing-requests';

export type Party = 'plaintiff' | 'defendant' | 'beitDin';

interface Approval {
    at: string;
    userId: string;
    name: string;
}

export interface CaseMeta {
    _case: 1;
    caseRef: string;
    nickname: string;
    subject: string;
    details: string;
    proposedDate: string;
    plaintiffUserId: string;
    plaintiffName: string;
    defendantName: string;
    defendantPhone: string;
    approvals: Record<Party, Approval | null>;
    createdAt: string;
    meet?: CaseMeet | null;
}

/** חדר המפגש של התיק באיתניום */
interface CaseMeet {
    /** meet_schedule_id באיתניום */
    id: number;
    openedAt: string;
    openedBy: string;
    closedAt?: string;
    /** MeetSecret מוצפן — הקישורים כוללים סיסמה וטוקן מנחה */
    sealed: string;
}

interface MeetSecret {
    joinUrl: string;
    hostUrl: string;
}

// טוקן המנחה של איתניום תקף 30 שעות מהפתיחה — אחרי זה פותחים חדר חדש
const MEET_TTL_MS = 28 * 60 * 60 * 1000;

function meetIsOpen(meet: CaseMeet | null | undefined): meet is CaseMeet {
    return !!meet && !meet.closedAt && Date.now() - Date.parse(meet.openedAt) < MEET_TTL_MS;
}

interface StrapiRequest {
    id?: number;
    documentId?: string;
    status?: string;
    documentsNotes?: string | null;
}

export interface CaseViewer {
    id: string;
    email: string;
    phone: string;
    /** כל השמות שבחשבון — מולם נבדק שם הנתבע */
    names: string[];
    display: string;
    isAdmin: boolean;
}

/** סיבת חסימה של אישור הנתבע — הלקוח מתרגם לפי הקוד */
export type DefendantBlock = 'login' | 'plaintiff' | 'name' | 'phone' | 'done';

// ───────────────────────── זהות ─────────────────────────

function bearerOf(request: Request): string | null {
    const m = /^Bearer\s+(.+)$/i.exec((request.headers.get('authorization') ?? '').trim());
    return m ? m[1].trim() : null;
}

// username שנוצר אוטומטית בהתחברות חברתית (google_<sub> וכו') אינו שם אמיתי
const PROVIDER_USERNAME = /^(google|facebook|apple|twitter|github|line|discord)[_-]/i;

export async function viewerFromRequest(request: Request): Promise<CaseViewer | null> {
    const jwt = bearerOf(request);
    if (!jwt) return null;
    const me = await getStrapiMe(jwt);
    if (!me) return null;
    const names = [me.nickname, me.name, PROVIDER_USERNAME.test(me.username ?? '') ? '' : me.username]
        .map((s) => (s ?? '').trim())
        .filter(Boolean);
    const email = (me.email ?? '').trim();
    const isAdmin = roleOf({
        id: String(me.id),
        email,
        name: names[0] ?? '',
        appRole: typeof me.app_role === 'string' ? me.app_role : null,
    }) !== null;
    return {
        id: String(me.id ?? ''),
        email,
        phone: (me.phone ?? '').trim(),
        names,
        display: names[0] || email.split('@')[0] || '',
        isAdmin,
    };
}

// תארים שאינם חלק מהשם — "הרב יהב אנטר" = "יהב אנטר"
const TITLES = new Set(['הרב', 'רב', 'רבי', 'ר', 'מר', 'גב', 'גברת', 'הגאון', 'rabbi', 'mr', 'mrs', 'ms']);

/** השוואת שמות סלחנית לסדר/ניקוד/פיסוק/תארים — "אנטר, יהב" = "יהב אנטר" */
export function normalizeName(s: string): string {
    return (s ?? '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[֑-ׇ]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .split(' ')
        .filter((w) => w && !TITLES.has(w))
        .sort()
        .join(' ');
}

/** 9 הספרות האחרונות — 054-1234567 = +972541234567 */
export function phoneKey(s: string): string {
    const d = (s ?? '').replace(/\D/g, '');
    return d.length >= 9 ? d.slice(-9) : d;
}

function nameMatches(viewer: CaseViewer, defendantName: string): boolean {
    const target = normalizeName(defendantName);
    return !!target && viewer.names.some((n) => normalizeName(n) === target);
}

/** האם הצופה הוא התובע / הנתבע — אותו כלל שקובע מה הוא רואה בדף התיק */
function partiesOf(meta: CaseMeta, viewer: CaseViewer | null): { isPlaintiff: boolean; isDefendant: boolean } {
    if (!viewer) return { isPlaintiff: false, isDefendant: false };
    const isPlaintiff = viewer.id === meta.plaintiffUserId;
    const myPhone = phoneKey(viewer.phone);
    const isDefendant =
        meta.approvals.defendant?.userId === viewer.id ||
        (!isPlaintiff &&
            (nameMatches(viewer, meta.defendantName) ||
                (myPhone.length >= 9 && phoneKey(meta.defendantPhone) === myPhone)));
    return { isPlaintiff, isDefendant };
}

/** מי נכנס לחדר כצד: התובע, והנתבע — אחרי שאישר רק החשבון שאישר */
function isMeetParty(meta: CaseMeta, viewer: CaseViewer): boolean {
    if (viewer.id === meta.plaintiffUserId) return true;
    if (meta.approvals.defendant) return meta.approvals.defendant.userId === viewer.id;
    return partiesOf(meta, viewer).isDefendant;
}

export function defendantBlock(meta: CaseMeta, viewer: CaseViewer | null): DefendantBlock | null {
    if (meta.approvals.defendant) return 'done';
    if (!viewer) return 'login';
    if (viewer.id === meta.plaintiffUserId) return 'plaintiff';
    if (!nameMatches(viewer, meta.defendantName)) return 'name';
    const want = phoneKey(meta.defendantPhone);
    const have = phoneKey(viewer.phone);
    if (want && have && want !== have) return 'phone';
    return null;
}

// ───────────────────────── אחסון ─────────────────────────

function parseMeta(raw: string | null | undefined): CaseMeta | null {
    if (!raw) return null;
    try {
        const m = JSON.parse(raw);
        return m && m._case === 1 ? (m as CaseMeta) : null;
    } catch {
        return null;
    }
}

export async function loadCase(id: string): Promise<{ id: string; status: string; meta: CaseMeta } | null> {
    if (!/^[A-Za-z0-9]{8,64}$/.test(id)) return null;
    try {
        const res = await strapiGet<{ data: StrapiRequest }>(`${ENDPOINT}/${encodeURIComponent(id)}`);
        const meta = parseMeta(res?.data?.documentsNotes);
        if (!res?.data || !meta) return null;
        return { id: String(res.data.documentId ?? id), status: res.data.status ?? 'pending', meta };
    } catch (e) {
        // מסמך שלא קיים חוזר מ-Strapi כ-404 "Not Found" — הקליינט מסווג אותו כ-content-type חסר
        if (e instanceof StrapiContentTypeError || (e instanceof Error && /→ 404/.test(e.message))) return null;
        throw e;
    }
}

function describe(meta: CaseMeta): string {
    return [
        meta.subject,
        meta.details ? `\n\n${meta.details}` : '',
        `\n\nכינוי הדיון: ${meta.nickname}`,
        meta.defendantPhone ? `\nטלפון נתבע: ${meta.defendantPhone}` : '',
        `\nתאריך מוצע: ${meta.proposedDate}`,
        `\nמספר תיק: ${meta.caseRef}`,
    ].join('');
}

const clip = (v: unknown, max: number) => clipText(v, max);

export interface NewCaseInput {
    nickname: string;
    plaintiffName: string;
    plaintiffPhone: string;
    defendantName: string;
    defendantPhone: string;
    subject: string;
    details: string;
    proposedDate: string;
}

export async function createCase(viewer: CaseViewer, raw: Partial<NewCaseInput>, siteOrigin: string) {
    const input: NewCaseInput = {
        nickname: clip(raw.nickname, 120),
        plaintiffName: clip(raw.plaintiffName, 120),
        plaintiffPhone: normalizePhone(raw.plaintiffPhone, 30),
        defendantName: clip(raw.defendantName, 120),
        defendantPhone: normalizePhone(raw.defendantPhone, 30),
        subject: clip(raw.subject, 300),
        details: clip(raw.details, 5000),
        proposedDate: clip(raw.proposedDate, 10),
    };
    // אומרים מה חסר — לא "חסרים פרטים" סתם
    const missing = [
        !input.nickname && 'כינוי לדיון',
        !input.plaintiffName && 'שם התובע',
        !input.defendantName && 'שם הנתבע',
        !input.subject && 'נושא',
    ].filter(Boolean);
    if (missing.length) throw error(400, `חסר למלא: ${missing.join(', ')}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.proposedDate)) throw error(400, 'תאריך הדיון לא תקין — בחרו מחדש את התאריך');

    const now = new Date().toISOString();
    const meta: CaseMeta = {
        _case: 1,
        caseRef: 'C-' + Math.floor(100000 + Math.random() * 900000),
        nickname: input.nickname,
        subject: input.subject,
        details: input.details,
        proposedDate: input.proposedDate,
        plaintiffUserId: viewer.id,
        plaintiffName: input.plaintiffName,
        defendantName: input.defendantName,
        defendantPhone: input.defendantPhone,
        // מי שפותח את התיק מאשר בכך את המועד שהציע
        approvals: {
            plaintiff: { at: now, userId: viewer.id, name: viewer.display },
            defendant: null,
            beitDin: null,
        },
        createdAt: now,
    };

    let res: { data: StrapiRequest };
    try {
        res = await strapiPost<{ data: StrapiRequest }>(ENDPOINT, {
            data: {
                requesterName: input.plaintiffName,
                requesterPhone: input.plaintiffPhone || undefined,
                requesterEmail: clip(viewer.email, 255) || undefined,
                oppositeParty: input.defendantName,
                caseDescription: describe(meta),
                documentsNotes: JSON.stringify(meta),
                status: 'pending',
            },
        });
    } catch (err) {
        // הסטטוס, תשובת המאגר וסיכום מה נשלח כבר נרשמו ב-strapiClient (בלי תוכן אישי)
        console.error('[cases] create failed:', err instanceof Error ? err.message.slice(0, 200) : err);
        throw error(502, 'שמירת התיק נכשלה בגלל תקלה זמנית אצלנו. מה שהוקלד נשאר בטופס — נסו שוב בעוד רגע.');
    }
    const id = String(res?.data?.documentId ?? '');
    if (!id) throw error(502, 'שמירת התיק נכשלה בגלל תקלה זמנית אצלנו. מה שהוקלד נשאר בטופס — נסו שוב בעוד רגע.');
    const link = `${siteOrigin}/case/${id}`;
    await Promise.all([notifyAdminsNewCase(meta, link), notifyDefendant(meta, link)]);
    return publicView({ id, status: 'pending', meta }, viewer);
}

export interface UserRow {
    id: number;
    username?: string | null;
    name?: string | null;
    nickname?: string | null;
    email?: string | null;
    phone?: string | null;
}

/** השם שמוצג לחשבון: כינוי/שם/שם-משתמש אמיתי (לא google_…), ובסוף תחילת המייל */
export function userLabel(u: UserRow): string {
    const names = [u.nickname, u.name, PROVIDER_USERNAME.test(u.username ?? '') ? '' : u.username];
    return names.map((s) => (s ?? '').trim()).find(Boolean) || (u.email ?? '').split('@')[0] || `#${u.id}`;
}

/** חשבונות שנראים כמו הנתבע: הטלפון תואם, או השם תואם בלי טלפון סותר */
export async function findDefendantAccounts(meta: CaseMeta): Promise<UserRow[]> {
    const want = phoneKey(meta.defendantPhone);
    const target = normalizeName(meta.defendantName);
    const word = target.split(' ').sort((a, b) => b.length - a.length)[0] ?? '';
    const params: Record<string, string> = { 'pagination[limit]': '100' };
    let i = 0;
    if (want.length >= 9) params[`filters[$or][${i++}][phone][$contains]`] = want.slice(-4);
    // רק שדות שקיימים בסכמת user: סינון לפי שדה לא-קיים (name) נדחה ב-400
    // ("Invalid key"), וה-catch למטה היה מחזיר [] — אף נתבע לא היה מקבל הודעה
    if (word.length >= 2) {
        for (const f of ['nickname', 'username']) params[`filters[$or][${i++}][${f}][$containsi]`] = word;
    }
    if (i === 0) return [];
    const users = await strapiGet<UserRow[]>('/api/users', params).catch(() => []);
    const byPhone: UserRow[] = [];
    const byName: UserRow[] = [];
    for (const u of Array.isArray(users) ? users : []) {
        if (!u?.id || String(u.id) === meta.plaintiffUserId) continue;
        const have = phoneKey(u.phone ?? '');
        if (want.length >= 9 && have === want) { byPhone.push(u); continue; }
        if (want && have && want !== have) continue;
        const names = [u.nickname, u.name, PROVIDER_USERNAME.test(u.username ?? '') ? '' : u.username];
        if (target && names.some((n) => normalizeName(n ?? '') === target)) byName.push(u);
    }
    // שם נפוץ בלי טלפון לא מספיק כדי להציף זרים בהודעות
    return [...byPhone, ...(byName.length <= 3 ? byName : [])];
}

/**
 * הזימון לנתבע: SMS לנייד שהתובע הקליד, והודעה לתיבה של כל חשבון שנראה
 * כמו הנתבע (שם/טלפון). מי שכבר קיבל SMS לנייד שלו לא מקבל גם הודעת-תיבה —
 * ה-lifecycle של messages שולח SMS לאדמינים, וכך נמנע SMS כפול.
 * best-effort: התיק כבר נשמר.
 */
async function notifyDefendant(meta: CaseMeta, link: string): Promise<void> {
    const text =
        `⚖️ זומנת לדין תורה בבית הדין חכמי העדה\n` +
        `${meta.plaintiffName} פתח/ה נגדך תיק ${meta.caseRef}: ${meta.subject}\n` +
        `מועד מוצע: ${meta.proposedDate}\n` +
        `לצפייה ולאישור המועד: ${link}`;
    const accounts = await findDefendantAccounts(meta).catch(() => []);
    await deliverMessage(text, meta.defendantPhone, accounts);
}

/**
 * הודעה אחת לאדם: SMS לנייד, והודעה לתיבה של כל חשבון שלו. מי שכבר קיבל SMS
 * לנייד שלו לא מקבל גם הודעת-תיבה — ה-lifecycle של messages שולח SMS לאדמינים,
 * וכך נמנע SMS כפול. בלי טלפון: רק תיבה (ולאדמין — ה-lifecycle שולח SMS).
 * best-effort: כשל לא זורק, התוצאה אומרת מה בפועל יצא.
 */
export async function deliverMessage(
    text: string,
    phone: string,
    accounts: ReadonlyArray<{ id: number; phone?: string | null }>
): Promise<{ sms: boolean; inbox: number }> {
    let smsPhone = '';
    if (phoneKey(phone).length >= 9) {
        try {
            const res = await strapiPost<{ ok?: boolean; results?: Array<{ ok: boolean; error?: string }> }>(
                '/api/admin/sms/send',
                { recipients: [{ phone }], message: text }
            );
            if (res?.results?.[0]?.ok) smsPhone = phoneKey(phone);
            else console.warn('[cases] SMS not sent:', res?.results?.[0]?.error ?? 'unknown');
        } catch (err) {
            console.warn('[cases] SMS failed:', err instanceof Error ? err.message : err);
        }
    }
    const targets = accounts.filter((u) => !smsPhone || phoneKey(u.phone ?? '') !== smsPhone);
    try {
        await Promise.all(
            targets.map((u) => strapiPost('/api/messages', { data: { receiver: u.id, content: text, read: false } }))
        );
        return { sms: !!smsPhone, inbox: targets.length };
    } catch (err) {
        console.warn('[cases] inbox notification failed:', err instanceof Error ? err.message : err);
        return { sms: !!smsPhone, inbox: 0 };
    }
}

/**
 * הודעה לאדמינים על תיק חדש, עם הקישור לדף התיק (שם הם מאשרים בשם בית הדין).
 * נכתבת לאוסף messages המשותף — ה-lifecycle שלו בבאקאנד שולח SMS לנייד של
 * כל אדמין: השורה הראשונה היא כותרת ה-SMS והקישור האחרון בטקסט מצורף אליה.
 * best-effort: התיק כבר נשמר, כשל בהתראה לא מפיל אותו.
 */
async function notifyAdminsNewCase(meta: CaseMeta, link: string): Promise<void> {
    try {
        const receivers = await resolveAdminUserIds(ADMIN_ROLES);
        if (receivers.length === 0) {
            console.warn('[cases] no admin recipient resolved — skipping new-case notification');
            return;
        }
        const content =
            `⚖️ תיק ${meta.caseRef} נפתח וממתין לאישור בית הדין — חכמי העדה\n` +
            `נושא: ${meta.subject}\n` +
            `${meta.plaintiffName} נגד ${meta.defendantName}\n` +
            `מועד מוצע: ${meta.proposedDate}\n` +
            `לאישור התיק: ${link}`;
        await Promise.all(receivers.map((receiver) =>
            strapiPost('/api/messages', { data: { receiver, content, read: false } })
        ));
    } catch (err) {
        console.warn('[cases] new-case notification failed:', err instanceof Error ? err.message : err);
    }
}

export async function getCaseView(id: string, viewer: CaseViewer | null) {
    const c = await loadCase(id);
    if (!c) throw error(404, 'התיק לא נמצא');
    return publicView(c, viewer);
}

/** התיקים של הצופה — כתובע, או כנתבע (שם או טלפון תואמים) — לפרופיל */
export async function listMyCases(viewer: CaseViewer) {
    const res = await strapiGet<{ data: StrapiRequest[] }>(ENDPOINT, {
        'filters[documentsNotes][$contains]': '"_case":1',
        sort: 'createdAt:desc',
        'pagination[pageSize]': '200',
    }).catch(() => ({ data: [] as StrapiRequest[] }));
    const myPhone = phoneKey(viewer.phone);
    const out: CaseView[] = [];
    for (const r of res?.data ?? []) {
        const meta = parseMeta(r.documentsNotes);
        if (!meta || !r.documentId) continue;
        const mine =
            meta.plaintiffUserId === viewer.id ||
            meta.approvals.defendant?.userId === viewer.id ||
            nameMatches(viewer, meta.defendantName) ||
            (myPhone.length >= 9 && phoneKey(meta.defendantPhone) === myPhone);
        if (mine) out.push(publicView({ id: r.documentId, status: r.status ?? 'pending', meta }, viewer));
    }
    return out;
}

export async function approveCase(id: string, party: Party, viewer: CaseViewer) {
    const c = await loadCase(id);
    if (!c) throw error(404, 'התיק לא נמצא');
    const { meta } = c;

    if (party === 'defendant') {
        const block = defendantBlock(meta, viewer);
        if (block === 'done') return publicView(c, viewer);
        if (block === 'plaintiff') throw error(403, 'התובע לא יכול לאשר במקום הנתבע');
        if (block === 'name') throw error(403, 'רק הנתבע הרשום בתיק יכול לאשר — השם בחשבון שלך לא תואם');
        if (block === 'phone') throw error(403, 'הטלפון בחשבון שלך לא תואם לטלפון הנתבע בתיק');
    } else if (party === 'beitDin') {
        if (!viewer.isAdmin) throw error(403, 'רק בית הדין יכול לאשר בשמו');
    } else if (party === 'plaintiff') {
        if (viewer.id !== meta.plaintiffUserId) throw error(403, 'רק התובע יכול לאשר בשמו');
    } else {
        throw error(400, 'צד לא מוכר');
    }

    if (!meta.approvals[party]) {
        meta.approvals[party] = { at: new Date().toISOString(), userId: viewer.id, name: viewer.display };
    }
    const all = !!(meta.approvals.plaintiff && meta.approvals.defendant && meta.approvals.beitDin);
    const status = all ? 'scheduled' : c.status;
    await strapiPut(`${ENDPOINT}/${encodeURIComponent(c.id)}`, {
        data: { documentsNotes: JSON.stringify(meta), status },
    });
    return publicView({ ...c, status, meta }, viewer);
}

// ───────────────────────── חדר מפגש ─────────────────────────

async function saveMeta(id: string, meta: CaseMeta): Promise<void> {
    await strapiPut(`${ENDPOINT}/${encodeURIComponent(id)}`, { data: { documentsNotes: JSON.stringify(meta) } });
}

/** בית הדין פותח חדר מפגש באיתניום; חדר פתוח קיים מוחזר כמו-שהוא */
export async function openCaseMeet(id: string, viewer: CaseViewer, siteOrigin: string) {
    if (!viewer.isAdmin) throw error(403, 'רק בית הדין יכול לפתוח חדר מפגש');
    const c = await loadCase(id);
    if (!c) throw error(404, 'התיק לא נמצא');
    const { meta } = c;
    if (meetIsOpen(meta.meet) && openSecret<MeetSecret>(meta.meet.sealed)) return publicView(c, viewer);

    // הנושא גלוי באיתניום גם בלי סיסמה — רק מספר תיק ותו אקראי, בלי שמות
    let room: EitaniumRoom;
    try {
        room = await createRoom(`ChachmeiHaeda ${meta.caseRef} ${Math.random().toString(36).slice(2, 8)}`);
    } catch (e) {
        if (e instanceof EitaniumError) {
            console.warn(`[cases] eitanium room failed (${e.code}):`, e.message);
            throw error(e.code === 'config' ? 503 : 502, e.message);
        }
        throw e;
    }
    meta.meet = {
        id: room.meetId,
        openedAt: new Date().toISOString(),
        openedBy: viewer.display,
        sealed: sealSecret({ joinUrl: room.joinUrl, hostUrl: room.hostUrl } satisfies MeetSecret),
    };
    await saveMeta(c.id, meta);
    await notifyPartiesMeetOpen(meta, `${siteOrigin}${meetPagePath(c.id)}`);
    return publicView(c, viewer);
}

export async function closeCaseMeet(id: string, viewer: CaseViewer) {
    if (!viewer.isAdmin) throw error(403, 'רק בית הדין יכול לסגור את החדר');
    const c = await loadCase(id);
    if (!c) throw error(404, 'התיק לא נמצא');
    if (c.meta.meet && !c.meta.meet.closedAt) {
        c.meta.meet.closedAt = new Date().toISOString();
        await saveMeta(c.id, c.meta);
    }
    return publicView(c, viewer);
}

/** הכניסה לחדר: בית הדין כמנחה, הצדדים כמשתתפים. כל אחד מקבל את הקישור שלו בלבד. */
export async function caseMeetEntry(id: string, viewer: CaseViewer) {
    const c = await loadCase(id);
    if (!c) throw error(404, 'התיק לא נמצא');
    const { meta } = c;
    const isHost = viewer.isAdmin;
    if (!isHost && !isMeetParty(meta, viewer)) throw error(403, 'רק הצדדים בתיק ובית הדין נכנסים לחדר המפגש');
    if (!meetIsOpen(meta.meet)) throw error(409, 'חדר המפגש סגור כרגע — בית הדין יפתח אותו בזמן המפגש');
    const secret = openSecret<MeetSecret>(meta.meet.sealed);
    if (!secret) throw error(410, 'החדר פג — בית הדין צריך לפתוח חדר חדש');
    return {
        role: isHost ? ('host' as const) : ('participant' as const),
        url: isHost ? hostEntryUrl(secret.hostUrl, viewer.display) : participantEntryUrl(secret.joinUrl, viewer.display),
        caseRef: meta.caseRef,
        nickname: meta.nickname,
    };
}

/** שורה בלוח חדרי הדיון — בלי סודות, רק מה שבית הדין/הצד כבר רואים בדף התיק */
export interface RoomCase {
    id: string;
    caseRef: string;
    nickname: string;
    subject: string;
    plaintiffName: string;
    defendantName: string;
    proposedDate: string;
    /** שלושת הצדדים אישרו את המועד */
    approved: boolean;
    open: boolean;
    openedAt: string | null;
    /** הדיין שאישר את התיק בשם בית הדין — לבית הדין בלבד, כברירת מחדל בהזמנה */
    beitDinId: string | null;
}

/**
 * לוח חדרי הדיון בהיכל המשפט: לבית הדין — כל התיקים (פתיחה/כניסה/סגירה משם),
 * לצד — רק התיקים שהוא נכנס לחדר שלהם. סדר: חדרים פתוחים, מאושרים, ממתינים;
 * בתוך כל קבוצה — מועדים קרובים קודם, אחריהם מועדים שעברו מהחדש לישן.
 */
export async function roomBoard(viewer: CaseViewer) {
    const res = await strapiGet<{ data: StrapiRequest[] }>(ENDPOINT, {
        'filters[documentsNotes][$contains]': '"_case":1',
        sort: 'createdAt:desc',
        'pagination[pageSize]': '200',
    }).catch(() => ({ data: [] as StrapiRequest[] }));
    const cases: RoomCase[] = [];
    for (const r of res?.data ?? []) {
        const meta = parseMeta(r.documentsNotes);
        if (!meta || !r.documentId) continue;
        if (!viewer.isAdmin && !isMeetParty(meta, viewer)) continue;
        const a = meta.approvals;
        const meet = meetIsOpen(meta.meet) ? meta.meet : null;
        cases.push({
            id: r.documentId,
            caseRef: meta.caseRef,
            nickname: meta.nickname,
            subject: meta.subject,
            plaintiffName: meta.plaintiffName,
            defendantName: meta.defendantName,
            proposedDate: meta.proposedDate,
            approved: !!(a.plaintiff && a.defendant && a.beitDin),
            open: !!meet,
            openedAt: meet?.openedAt ?? null,
            beitDinId: viewer.isAdmin ? (a.beitDin?.userId ?? null) : null,
        });
    }
    const today = new Date().toISOString().slice(0, 10);
    const tier = (c: RoomCase) => (c.open ? 0 : c.approved ? 1 : 2);
    cases.sort((x, y) => {
        if (tier(x) !== tier(y)) return tier(x) - tier(y);
        const xPast = x.proposedDate < today;
        const yPast = y.proposedDate < today;
        if (xPast !== yPast) return xPast ? 1 : -1;
        return xPast ? y.proposedDate.localeCompare(x.proposedDate) : x.proposedDate.localeCompare(y.proposedDate);
    });
    return { host: viewer.isAdmin, configured: viewer.isAdmin ? eitaniumConfigured() : null, cases };
}

/** הכתובת של חדר הדיון באתר — האזור "חדר הדיון הוירטואלי" בהיכל המשפט */
export function meetPagePath(caseId: string): string {
    return `/heichal-hamishpat?room=${encodeURIComponent(caseId)}#virtual-room`;
}

/** הודעה לתיבה של התובע ושל הנתבע שאישר — best-effort, החדר כבר נפתח */
async function notifyPartiesMeetOpen(meta: CaseMeta, link: string): Promise<void> {
    const receivers = [meta.plaintiffUserId, meta.approvals.defendant?.userId]
        .map((v) => Number(v))
        .filter((v, i, all) => v > 0 && all.indexOf(v) === i);
    if (receivers.length === 0) return;
    const content =
        `🎥 בית הדין חכמי העדה פתח את חדר המפגש לתיק ${meta.caseRef}\n` +
        `${meta.subject}\n` +
        `להצטרפות: ${link}`;
    try {
        await Promise.all(receivers.map((receiver) =>
            strapiPost('/api/messages', { data: { receiver, content, read: false } })
        ));
    } catch (err) {
        console.warn('[cases] meet-open notification failed:', err instanceof Error ? err.message : err);
    }
}

// ───────────────────────── תצוגה ─────────────────────────

/** מה שהדפדפן מקבל: בלי טלפונים ומזהי משתמשים; הפירוט רק לצדדים ולבית הדין */
function publicView(c: { id: string; status: string; meta: CaseMeta }, viewer: CaseViewer | null) {
    const { meta } = c;
    const { isPlaintiff, isDefendant } = partiesOf(meta, viewer);
    const role: Party | 'other' | null = !viewer
        ? null
        : isPlaintiff
          ? 'plaintiff'
          : isDefendant
            ? 'defendant'
            : viewer.isAdmin
              ? 'beitDin'
              : 'other';
    const block = defendantBlock(meta, viewer);
    return {
        id: c.id,
        caseRef: meta.caseRef,
        nickname: meta.nickname,
        subject: meta.subject,
        details: isPlaintiff || isDefendant || viewer?.isAdmin ? meta.details : '',
        proposedDate: meta.proposedDate,
        createdAt: meta.createdAt,
        plaintiffName: meta.plaintiffName,
        defendantName: meta.defendantName,
        // לשיתוף מהיר בוואטסאפ/SMS — רק לתובע שהקליד אותו
        defendantPhone: isPlaintiff ? meta.defendantPhone : '',
        approvals: {
            plaintiff: !!meta.approvals.plaintiff,
            defendant: !!meta.approvals.defendant,
            beitDin: !!meta.approvals.beitDin,
        },
        status: c.status,
        viewer: viewer ? { role, name: viewer.display, isAdmin: viewer.isAdmin } : null,
        can: {
            plaintiff: isPlaintiff && !meta.approvals.plaintiff,
            defendant: block === null,
            beitDin: !!viewer?.isAdmin && !meta.approvals.beitDin,
        },
        defendantBlock: block,
        // מצב חדר המפגש — רק לבית הדין ולצדדים, בלי הקישורים עצמם (הם ב-caseMeetEntry)
        meet:
            viewer && (viewer.isAdmin || isMeetParty(meta, viewer))
                ? {
                      open: meetIsOpen(meta.meet),
                      openedAt: meetIsOpen(meta.meet) ? meta.meet.openedAt : null,
                      canManage: viewer.isAdmin,
                      configured: viewer.isAdmin ? eitaniumConfigured() : null,
                  }
                : null,
    };
}

export type CaseView = ReturnType<typeof publicView>;
