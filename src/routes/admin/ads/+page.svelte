<script lang="ts">
    // ============================================================
    // מסך ניהול הפרסומות (חכמי העדה) — פורט מפינת האבדות:
    //   1. לוח מלאי — כמה משבצות תפוסות, עד מתי, וכמה פנויות עכשיו
    //   2. המפרסמים — הנתונים של כל מפרסם (כמו בדשבורד שלו)
    //   3. אישור / דחייה / השהיה / קציבה / סידור הלוח
    //
    // באתר הזה אין סשן-שרת ואין form actions: המסך עובד ב-fetch מול
    // /api/ads/admin עם Authorization Bearer, וכל בקשה מאומתת בשרת
    // (super_admin או ch_admin — ראו src/lib/server/adsAdmin.ts).
    // הקופסה כהה בכוונה, כמו שאר מסכי הניהול על הרקע הבהיר.
    // ============================================================
    import { onMount } from 'svelte';
    import { goto } from '$app/navigation';
    import { getJwt } from '$lib/strapi';
    import { adPlans } from '$lib/adPlans';
    import { ctr } from '$lib/adOwner';
    import { adImgFit, parseAdImageFit } from '$lib/adImageFit';
    import { AD_SLOT_COUNT } from '$lib/rightAdsData';
    import AdCardPreview from '$lib/components/AdCardPreview.svelte';
    import AdRemoveDialog from '$lib/components/AdRemoveDialog.svelte';

    let loading = $state(true);
    let accessDenied = $state('');
    let busy = $state(false);
    let message = $state('');
    let errorMsg = $state('');
    let backendUnavailable = $state(false);
    let allAds = $state<any[]>([]);
    // שורות טבלת התזמון (כמו בגמ"ח) - מחושבות בשרת מהמאושרות
    let schedules = $state<any[]>([]);
    let inventory = $state({ totalSlots: AD_SLOT_COUNT, occupied: 0, freeNow: 0, pending: 0, expired: 0 });
    // חלון הקציבה שמור לסופר-אדמין — השרת מחזיר את הדגל ב-GET
    let superAdmin = $state(false);
    // האשפה: נמחקו (שחזור) ופג תוקפן (חידוש) — מהשרת, החדשות בראש
    let trash = $state<any[]>([]);
    // תצוגה מקדימה מהאשפה: הכרטיס המלא (פגות נמצאות ב-allAds), ולמחוקות — נתוני האשפה
    let trashPreview = $state<any>(null);
    let trashOpen = $state(false);
    function openTrashPreview(t: any) {
        trashPreview = allAds.find((a) => String(a.id) === t.id) ?? t;
    }
    // "מחק" פותח חלון עם כרטיס הפרסומת שנמחקת - לראות בדיוק מה מוחקים
    let removeAsk = $state<{ id: unknown; ad: any } | null>(null);
    function askRemove(id: unknown, question?: string) {
        const ad = allAds.find((a) => String(a.id) === String(id));
        if (ad) { removeAsk = { id, ad }; return; }
        act('remove', { id }, question);
    }
    function finishRemove() {
        const id = removeAsk?.id;
        removeAsk = null;
        if (id != null) act('remove', { id });
    }
    // חלון הקציבה: פרטי התקופה והתשלום + קציבה במסלולים או תאריך שרירותי
    let durationModal = $state<any | null>(null);
    let expiryPick = $state('');
    /** תאריך ISO → ערך של <input type="date"> */
    const toDateInput = (iso?: string) => (iso ? iso.slice(0, 10) : '');
    function openDurationModal(ad: any) {
        expiryPick = toDateInput(ad.expiresAt);
        durationModal = ad;
    }

    // הבחירות שבטפסים (תקופת אישור / קציבה / מקום בלוח) — לפי מזהה מודעה
    let approveDays = $state<Record<string, number>>({});
    let durationDays = $state<Record<string, number>>({});
    let slotPick = $state<Record<string, number>>({});
    let rejectReason = $state<Record<string, string>>({});

    function authHeaders(): Record<string, string> {
        const jwt = getJwt();
        return jwt ? { Authorization: `Bearer ${jwt}` } : {};
    }

    async function loadData() {
        const jwt = getJwt();
        if (!jwt) {
            void goto(`/login?returnTo=${encodeURIComponent('/admin/ads')}`);
            return;
        }
        try {
            const res = await fetch('/api/ads/admin', { headers: authHeaders() });
            if (res.status === 401) {
                void goto(`/login?returnTo=${encodeURIComponent('/admin/ads')}`);
                return;
            }
            if (res.status === 403) {
                accessDenied = 'אין לך הרשאת גישה לניהול הפרסומות';
                return;
            }
            if (!res.ok) throw new Error(String(res.status));
            const data = await res.json();
            allAds = data.ads ?? [];
            trash = data.trash ?? [];
            schedules = data.schedules ?? [];
            inventory = data.inventory ?? inventory;
            backendUnavailable = Boolean(data.backendUnavailable);
            superAdmin = Boolean(data.superAdmin);
            // ברירות המחדל של הבוררים — לפי מה שהמפרסם ביקש / המצב הנוכחי.
            // bind:value גובר על selected, ולכן בלי זה הבורר היה נופל לאופציה הראשונה.
            for (const a of allAds) {
                approveDays[a.id] ??= a.requestedDurationDays ?? 30;
                durationDays[a.id] ??= a.totalDays ?? 30;
                slotPick[a.id] ??= a.slot ?? 1;
                rejectReason[a.id] ??= '';
            }
        } catch {
            backendUnavailable = true;
        } finally {
            loading = false;
        }
    }

    onMount(loadData);

    /** פעולה ניהולית אחת מול השרת + רענון הנתונים. ההודעות בעברית מהשרת. */
    async function act(action: string, fields: Record<string, unknown>, confirmText?: string) {
        if (busy) return;
        if (confirmText && !confirm(confirmText)) return;
        busy = true;
        message = '';
        errorMsg = '';
        try {
            const res = await fetch('/api/ads/admin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...authHeaders() },
                body: JSON.stringify({ action, ...fields }),
            });
            const body = await res.json().catch(() => null);
            if (!res.ok) {
                const msg = typeof body?.message === 'string' ? body.message : '';
                errorMsg = /[֐-׿]/.test(msg) ? msg : 'הפעולה נכשלה — נסו שוב';
                return;
            }
            message = body?.message ?? 'בוצע ✅';
            await loadData();
        } catch {
            errorMsg = 'בעיית תקשורת — בדקו את החיבור ונסו שוב';
        } finally {
            busy = false;
        }
    }

    let tab = $state<'pending' | 'approved' | 'rejected' | 'trash'>('pending');

    // תקופות שאפשר לקצוב למודעה שכבר באוויר (נספרות מיום האישור)
    const DURATION_OPTIONS = [7, 14, 30, 60, 90, 180, 365];
    // המקומות הממוספרים בלוח — בורר "⇄ העבר" שליד כל מודעה מאושרת
    const SLOT_NUMBERS = Array.from({ length: AD_SLOT_COUNT }, (_, i) => i + 1);

    let pending  = $derived(allAds.filter((a: any) => a.status === 'pending'));
    // טאב "מאושרות" בסדר הלוח — אותו סדר מספרים שהגולש רואה בטור
    let approved = $derived(
        allAds
            .filter((a: any) => a.status === 'approved')
            .sort((x: any, y: any) => (x.slot ?? 9999) - (y.slot ?? 9999))
    );
    let rejected = $derived(allAds.filter((a: any) => a.status === 'rejected'));
    let shown    = $derived(tab === 'pending' ? pending : tab === 'approved' ? approved : tab === 'rejected' ? rejected : []);

    /** המודעות שתופסות משבצת כרגע — לפי הקרוב להתפנות */
    let active = $derived(
        allAds
            .filter((a: any) => a.isActive)
            .sort((x: any, y: any) => (x.daysLeft ?? 9999) - (y.daysLeft ?? 9999))
    );

    // מי תופסת כל מקום בטור — גם מושהית/פגה שומרת את המקום שלה
    // extra = שכפל פרסומת: המקום תפוס בעותק נוסף של מודעה שמקומה הראשי אחר
    let slotOccupants = $derived.by(() => {
        const m = new Map<number, { id: string; title: string; extra?: boolean }>();
        const list = allAds.filter((a: any) => a.status === 'approved');
        for (const a of list) {
            if (typeof a.slot === 'number') m.set(a.slot, { id: String(a.id), title: String(a.title ?? '') });
        }
        for (const a of list) {
            for (const n of (a.extraSlots ?? []) as number[]) {
                if (!m.has(n)) m.set(n, { id: String(a.id), title: String(a.title ?? ''), extra: true });
            }
        }
        return m;
    });
    /** שכפל פרסומת — המקומות הפנויים: קודם אלה שבאותה רביעייה (אותה משבצת
     *  בטור — שם המודעה נשארת קבועה בסבב), אחריהם כל השאר */
    function dupOptions(ad: { slot?: number | null }): { same: number[]; rest: number[] } {
        const free = SLOT_NUMBERS.filter((n) => !slotOccupants.has(n));
        const pos = typeof ad.slot === 'number' ? (ad.slot - 1) % 4 : -1;
        const same = free.filter((n) => (n - 1) % 4 === pos);
        return { same, rest: free.filter((n) => !same.includes(n)) };
    }
    /** בורר "שכפל פרסומת": בחירה = שכפול מיידי, והבורר חוזר לכותרת שלו */
    function onDupPick(e: Event, ad: any) {
        const sel = e.currentTarget as HTMLSelectElement;
        const v = sel.value;
        sel.value = '';
        if (v) void act('addExtraSlot', { id: ad.id, slot: v === 'same' ? 'same' : Number(v) });
    }
    function shortTitle(t: string): string {
        return t.length > 22 ? t.slice(0, 21) + '…' : t;
    }
    // רביעייה = המקומות שמתחלפים באותה משבצת בטור: א׳ = 1,5,9,13 (העליונה),
    // ב׳ = 2,6,10,14, ג׳ = 3,7,11,15, ד׳ = 4,8,12,16 (התחתונה). הטור עצמו מציג
    // 1-4 יחד, אחריהם 5-8 וכו' (ראו RightAdBanner) - אחד מכל רביעייה בכל רגע.
    // צבע ואות לכל רביעייה (רקע בהיר בלבד — כהה נשבר בהדגשת המערכת)
    const GROUP_LETTERS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח'];
    const POS_NAMES = ['עליונה', 'שנייה', 'שלישית', 'תחתונה'];
    function slotGroup(n: number): number { return ((n - 1) % 4) + 1; }
    function slotGroupLetter(n: number): string {
        return GROUP_LETTERS[slotGroup(n) - 1] ?? String(slotGroup(n));
    }
    function slotPosName(n: number): string { return POS_NAMES[(n - 1) % 4]; }
    function slotOptionBg(n: number): string {
        const g = slotGroup(n) % 4;
        if (g === 1) return '#dbeafe';
        if (g === 2) return '#dcfce7';
        if (g === 3) return '#fef9c3';
        return '#f3e8ff';
    }
    /** אפשרויות הבורר מקובצות לרביעיות — כל קבוצה מקבלת כותרת optgroup משלה */
    function groupSlotOptions(options: number[]): { letter: string; nums: number[] }[] {
        const byGroup = new Map<number, number[]>();
        for (const n of options) {
            const g = slotGroup(n);
            byGroup.set(g, [...(byGroup.get(g) ?? []), n]);
        }
        return [...byGroup.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([g, nums]) => ({ letter: GROUP_LETTERS[g - 1] ?? String(g), nums }));
    }
    /** תווית אפשרות בבורר המקום — מקום תפוס מסומן עם שם הפרסומת שיושבת בו */
    function slotOptionLabel(n: number, selfId: string): string {
        const base = `${n} · ${slotPosName(n)}`;
        const occ = slotOccupants.get(n);
        if (!occ) return `${base} — פנוי`;
        if (occ.id === selfId) return occ.extra ? `${base} — שכפול שלה` : `${base} — המקום הנוכחי`;
        return `${base} ⚠ ${occ.extra ? 'שכפול: ' : ''}${shortTitle(occ.title)}`;
    }
    // אזהרה חיה ליד הבורר ברגע שנבחר מקום תפוס (לפי מזהה המודעה)
    let slotWarning = $state<Record<string, string>>({});
    function onSlotPick(ad: any) {
        const n = Number(slotPick[ad.id] ?? ad.slot);
        const occ = slotOccupants.get(n);
        slotWarning = {
            ...slotWarning,
            [ad.id]: !occ || occ.id === String(ad.id)
                ? ''
                : occ.extra
                    ? `מקום ${n} הוא שכפול של "${shortTitle(occ.title)}" — לחיצה על "העבר" תבטל את השכפול הזה`
                    : `מקום ${n} תפוס ע"י "${shortTitle(occ.title)}" — לחיצה על "העבר" תחליף ביניהן`,
        };
    }
    /** אישור אחרון לפני העברה למקום תפוס — אישור = החלפה, ביטול = כלום לא זז */
    function moveToSlot(ad: any) {
        const n = Number(slotPick[ad.id] ?? ad.slot);
        const occ = slotOccupants.get(n);
        if (occ && occ.id !== String(ad.id)) {
            const ok = confirm(occ.extra
                ? `⚠ מקום ${n} הוא שכפול של "${occ.title}".\n\n` +
                `אישור — "${ad.title}" תעבור למקום ${n}, והשכפול של "${occ.title}" שם יבוטל (המקום הראשי שלה לא זז).\n` +
                `ביטול — ההעברה מתבטלת.`
                : `⚠ מקום ${n} כבר תפוס על ידי "${occ.title}".\n\n` +
                `אישור — החלפה: "${ad.title}" תעבור למקום ${n}, ו"${occ.title}" תעבור למקום ${ad.slot ?? '-'}.\n` +
                `ביטול — ההעברה מתבטלת ושתי הפרסומות נשארות במקומן.`
            );
            if (!ok) return;
        }
        void act('setSlot', { id: ad.id, slot: n });
    }

    // תצוגה מקדימה של הכרטיס כפי שהוא באמת מוצג בטור הפרסומות באתר:
    // ריחוף על הכותרת (דסקטופ) או הקשה עליה (נייד/דסקטופ)
    let approvedById = $derived(new Map(
        allAds
            .filter((a: any) => a.status === 'approved')
            .map((a: any) => [String(a.id), a] as const)
    ));
    let hoverPreview = $state<{ id: string; x: number; y: number } | null>(null);
    let modalPreviewId = $state<string | null>(null);
    const PREVIEW_W = 144, PREVIEW_H = 490; // מידות הכרטיס האמיתי בטור (w-36 × h-[490px])
    function openHoverPreview(e: MouseEvent, id: string) {
        if (!approvedById.has(id)) return;
        // מסך מגע — אין ריחוף אמיתי; ההקשה פותחת את המודאל במקום
        if (window.matchMedia('(hover: none)').matches) return;
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        // הכרטיס צף משמאל לכותרת, מוצמד לגבולות המסך (fixed) — כדי
        // ששום overflow של מכל לא יחתוך אותו
        const y = Math.max(8, Math.min(window.innerHeight - PREVIEW_H - 8, r.top + r.height / 2 - PREVIEW_H / 2));
        const x = Math.max(8, r.left - PREVIEW_W - 16);
        hoverPreview = { id, x, y };
    }
    function openModalPreview(id: string) {
        if (!approvedById.has(id)) return;
        hoverPreview = null;
        modalPreviewId = id;
    }

    // ===== קיבוץ לפי מפרסם =====
    interface AdvGroup {
        key: string;
        name: string;
        email: string;
        ads: any[];
        activeCount: number;
        pendingCount: number;
        totals: { impressions: number; clicks: number; landing: number; leads: number };
        maxDaysLeft: number | null;
    }
    let advertisers = $derived.by((): AdvGroup[] => {
        const map = new Map<string, AdvGroup>();
        for (const a of allAds as any[]) {
            const email = (a.submittedBy?.email ?? '').trim();
            const name = (a.submittedBy?.name ?? '').trim();
            const key = (email || name || 'ללא זיהוי').toLowerCase();
            let g = map.get(key);
            if (!g) {
                g = {
                    key,
                    name: name || email || 'מפרסם ללא זיהוי',
                    email,
                    ads: [],
                    activeCount: 0,
                    pendingCount: 0,
                    totals: { impressions: 0, clicks: 0, landing: 0, leads: 0 },
                    maxDaysLeft: null,
                };
                map.set(key, g);
            }
            g.ads.push(a);
            if (a.isActive) g.activeCount++;
            if (a.status === 'pending') g.pendingCount++;
            g.totals.impressions += a.totals.impressions;
            g.totals.clicks += a.totals.clicks;
            g.totals.landing += a.totals.landing;
            g.totals.leads += a.totals.leads;
            if (a.isActive && a.daysLeft !== null) {
                g.maxDaysLeft = Math.max(g.maxDaysLeft ?? 0, a.daysLeft);
            }
        }
        // פעילים קודם, אחריהם לפי היקף החשיפות
        return [...map.values()].sort(
            (x, y) => y.activeCount - x.activeCount || y.totals.impressions - x.totals.impressions
        );
    });

    function fmtDate(iso: string): string {
        if (!iso) return '';
        const d = new Date(iso);
        if (isNaN(d.getTime())) return '';
        return d.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' });
    }

    /** תווית הזמן שנותר למודעה פעילה */
    function leftLabel(a: any): string {
        if (a.daysLeft === null) return 'ללא תוקף מוגדר';
        if (a.daysLeft <= 0) return 'פג תוקף';
        if (a.daysLeft === 1) return 'מתפנה מחר';
        return `נותרו ${a.daysLeft} ימים`;
    }

    // ===== טבלת תזמון הפרסומות - כמו בגמ"ח הארצי =====
    // מסודרת לפי תאריך הפרסום - החדשות בראש
    let schedulesByDate = $derived(
        [...schedules].sort(
            (a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0)
        )
    );
    // תאריך ושעה בשתי שורות נפרדות בטבלת התזמון - חוסך רוחב
    function fmtDay(s?: string) {
        if (!s) return '';
        return new Date(s).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: '2-digit' });
    }
    function fmtTime(s?: string) {
        if (!s) return '';
        return new Date(s).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
    }
</script>

<svelte:head>
    <title>ניהול פרסומות | ניהול</title>
</svelte:head>

<div class="ads-admin" dir="rtl">
    <a href="/admin" class="back-to-admin">→ חזרה לפאנל הניהול</a>
    <h1>📢 ניהול פרסומות</h1>

    {#if loading}
        <p class="empty">⏳ טוען…</p>
    {:else if accessDenied}
        <div class="admin-alert error">{accessDenied}</div>
    {:else}

    {#if backendUnavailable}
        <div class="admin-alert error">שרת התוכן אינו זמין כרגע — נסו לרענן בעוד רגע.</div>
    {/if}
    {#if message}
        <div class="admin-alert ok">{message}</div>
    {/if}
    {#if errorMsg}
        <div class="admin-alert error">{errorMsg}</div>
    {/if}

    <!-- ═══ 1. לוח המלאי — תפוסה ופניוּת ═══ -->
    <section class="inv">
        <div class="inv-tiles">
            <div class="inv-tile">
                <span class="inv-num">{inventory.totalSlots}</span>
                <span class="inv-label">משבצות בסבב</span>
            </div>
            <div class="inv-tile occupied">
                <span class="inv-num">{inventory.occupied}</span>
                <span class="inv-label">תפוסות עכשיו</span>
            </div>
            <div class="inv-tile free">
                <span class="inv-num">{inventory.freeNow}</span>
                <span class="inv-label">פנויות לפרסום</span>
            </div>
            <div class="inv-tile" class:warn={inventory.pending > 0}>
                <span class="inv-num">{inventory.pending}</span>
                <span class="inv-label">ממתינות לאישור</span>
            </div>
        </div>

        {#if inventory.freeNow > 0}
            <p class="inv-note free">
                🟢 יש {inventory.freeNow === 1 ? 'משבצת פנויה אחת' : `${inventory.freeNow} משבצות פנויות`}
                — אפשר לקלוט {inventory.freeNow === 1 ? 'מפרסם חדש' : 'מפרסמים חדשים'} כבר עכשיו.
            </p>
        {:else if active.length > 0}
            <p class="inv-note full">
                🔴 כל המשבצות תפוסות — המשבצת הקרובה מתפנה
                ב-{fmtDate(active[0].expiresAt)} ({leftLabel(active[0])}).
            </p>
        {/if}

        <!-- תזמון פרסומות - הקוד של הגמ"ח הארצי כמו שהוא (רק השמות שתלויים באתר הותאמו) -->
        <section class="mt-4">
            <div class="flex items-center justify-between mb-3 flex-wrap gap-2">
                <div class="flex items-center gap-2">
                    <span class="text-2xl">📅</span>
                    <h2 class="text-lg font-black text-white">תזמון פרסומות</h2>
                    <span class="text-xs font-bold bg-white/10 text-gray-300 border border-white/20 px-2 py-0.5 rounded-full">{schedules.length}</span>
                </div>
                <div class="flex items-center gap-2 text-[10px] md:text-xs">
                    <span class="inline-flex items-center gap-1 text-emerald-300"><span class="w-2 h-2 rounded-full bg-emerald-400"></span>פעילה</span>
                    <span class="inline-flex items-center gap-1 text-amber-300"><span class="w-2 h-2 rounded-full bg-amber-400"></span>≤ 7 ימים</span>
                    <span class="inline-flex items-center gap-1 text-red-300"><span class="w-2 h-2 rounded-full bg-red-400"></span>פגה</span>
                    <span class="inline-flex items-center gap-1 text-blue-300"><span class="w-2 h-2 rounded-full bg-blue-400"></span>מושהית</span>
                </div>
            </div>

            <!-- מקרא הרביעיות: רביעייה = המקומות שמתחלפים באותה משבצת בטור (1,5,9,13 וכו׳),
                 וכל רביעייה צבועה בצבע שלה. בכל רגע הטור מציג מקום אחד מכל רביעייה -->
            <div class="flex items-center gap-2 mb-3 flex-wrap text-[10px] md:text-xs font-bold text-gray-300">
                <span>כל רביעייה מתחלפת באותה משבצת בטור:</span>
                {#each groupSlotOptions(SLOT_NUMBERS) as grp (grp.letter)}
                    <span class="px-2 py-0.5 rounded-full border border-black/20" style="background:{slotOptionBg(grp.nums[0])};color:#111">{grp.letter}׳ · {grp.nums.join(", ")}</span>
                {/each}
                <span class="text-gray-500">א׳ למעלה, ד׳ למטה; בכל רגע מוצג מקום אחד מכל רביעייה</span>
            </div>

            {#if schedules.length === 0}
                <div class="text-center py-8 text-gray-500 text-sm italic border border-dashed border-white/10 rounded-2xl">
                    אין כרגע פרסומות פעילות באתר
                </div>
            {:else}
                <div class="overflow-x-auto rounded-2xl border border-white/10 bg-white/5">
                    <table class="w-full text-sm" dir="rtl">
                        <thead class="bg-white/5">
                            <!-- 4 עמודות בלבד - המידע מוערם בכמה שורות בכל תא, כדי שבדסקטופ
                                 הכל ייכנס למסך אחד בלי גלילה אופקית -->
                            <tr class="text-[11px] md:text-xs text-gray-400 uppercase tracking-wide">
                                <th class="text-right font-bold px-2 py-2.5">מקום</th>
                                <th class="text-right font-bold px-2 py-2.5">פרסומת ומפרסם</th>
                                <th class="text-right font-bold px-2 py-2.5">תקופה</th>
                                <th class="text-right font-bold px-2 py-2.5">ניהול</th>
                            </tr>
                        </thead>
                        <tbody>
                            {#each schedulesByDate as s (s.id)}
                                {@const stateColor = s.state === 'paused' ? 'bg-blue-500/15 text-blue-300 border-blue-500/40'
                                    : s.state === 'expired' ? 'bg-red-500/15 text-red-300 border-red-500/40'
                                    : s.state === 'ending' ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'}
                                {@const stateLabel = s.state === 'paused' ? 'מושהית'
                                    : s.state === 'expired' ? 'פגה'
                                    : s.state === 'ending' ? 'פגה בקרוב'
                                    : 'פעילה'}
                                {@const daysColor = s.state === 'paused' ? 'text-blue-300'
                                    : s.daysLeft < 0 ? 'text-red-300'
                                    : s.daysLeft <= 7 ? 'text-amber-300'
                                    : 'text-emerald-300'}
                                {@const progress = Math.min(100, Math.max(0, ((s.durationDays - Math.max(0, s.daysLeft)) / s.durationDays) * 100))}
                                <!-- מקום מעל 12 (גלישה) מתווסף לבורר כדי שלא ייעלם -->
                                {@const slotOptions = s.slot && !SLOT_NUMBERS.includes(s.slot)
                                    ? [...SLOT_NUMBERS, s.slot].sort((a, b) => a - b)
                                    : SLOT_NUMBERS}
                                <tr class="border-t border-white/10 hover:bg-white/5">
                                    <!-- מספר המקום בטור + העברה ישירה למקום אחר (מקום תפוס - מתחלפות).
                                         פריסה אנכית צרה - כדי שכל הטבלה תיכנס ברוחב המסך בלי גלילה -->
                                    <td class="px-2 py-2">
                                        <div class="flex flex-col items-start gap-1">
                                            <div class="flex items-center gap-1">
                                                <span class="inline-flex items-center justify-center min-w-6 h-6 px-1.5 rounded-lg border border-black/20 font-black text-xs whitespace-nowrap"
                                                      style="background:{typeof s.slot === 'number' ? slotOptionBg(s.slot) : '#fff'};color:#111"
                                                      title={typeof s.slot === 'number' ? `רביעייה ${slotGroupLetter(s.slot)}׳ · המשבצת ה${slotPosName(s.slot)} בטור` : ''}>
                                                    {typeof s.slot === 'number' ? `${s.slot} · ${slotGroupLetter(s.slot)}׳` : '-'}
                                                </span>
                                                <select aria-label="מספר מקום בלוח" bind:value={slotPick[s.id]}
                                                        onchange={() => onSlotPick(s)}
                                                        class="px-1.5 py-1 rounded-lg bg-black/40 border border-white/15 text-white text-[11px] focus:outline-none focus:border-amber-400/50">
                                                    <!-- כל רביעייה תחת כותרת משלה - הקשר מספר↔רביעייה קריא במילים,
                                                         לא רק בצבע; מקום תפוס שומר את צבע הרביעייה ומסומן באדום מודגש -->
                                                    {#each groupSlotOptions(slotOptions) as grp (grp.letter)}
                                                        <optgroup label="— רביעייה {grp.letter}׳ · המשבצת ה{slotPosName(grp.nums[0])} בטור —">
                                                            {#each grp.nums as n (n)}
                                                                {@const occ = slotOccupants.get(n)}
                                                                {@const takenByOther = !!occ && occ.id !== s.id}
                                                                <option value={n} selected={n === s.slot}
                                                                        style="background:{slotOptionBg(n)};color:{takenByOther ? '#b91c1c' : '#111'};font-weight:{takenByOther ? '700' : '400'}">
                                                                    {slotOptionLabel(n, s.id)}
                                                                </option>
                                                            {/each}
                                                        </optgroup>
                                                    {/each}
                                                </select>
                                            </div>
                                            <button type="button" disabled={busy}
                                                    onclick={() => moveToSlot(s)}
                                                    class="px-2 py-1 rounded-lg bg-purple-500/20 border border-purple-500/40 text-purple-200 text-[11px] font-black hover:bg-purple-500/30 whitespace-nowrap"
                                                    title="העבר למקום שנבחר; מקום תפוס - תתבקש לאשר החלפה בין השתיים">
                                                ⇄ העבר
                                            </button>
                                            {#if slotWarning[s.id]}
                                                <span class="text-[10px] font-bold text-amber-300 leading-snug max-w-[150px]">
                                                    ⚠ {slotWarning[s.id]}
                                                </span>
                                            {/if}
                                            <!-- שכפל פרסומת (סופר-אדמין): אותה פרסומת גם במקומות נוספים - למשל
                                                 2 ו-6, כך שהיא נשארת באותו גובה ולא מתחלפת בסבב.
                                                 תג ⧉ = שכפול קיים; לחיצה עליו מבטלת אותו -->
                                            {#if superAdmin}
                                                {@const dup = dupOptions(s)}
                                                <div class="mt-1 flex flex-wrap items-center gap-1 max-w-[200px]">
                                                    {#each s.extraSlots ?? [] as n (n)}
                                                        <button type="button" disabled={busy}
                                                                    onclick={() => act('removeExtraSlot', { id: s.id, slot: n })}
                                                                    class="inline-flex h-6 items-center gap-1 rounded-lg border border-black/20 px-1.5 text-[11px] font-black whitespace-nowrap hover:opacity-80"
                                                                    style="background:{slotOptionBg(n)};color:#111"
                                                                    title="שכפול במקום {n} (המשבצת ה{slotPosName(n)} בטור) - לחיצה מבטלת את השכפול">
                                                                ⧉ {n} · {slotGroupLetter(n)}׳ <span class="text-red-700">✕</span>
                                                            </button>
                                                    {/each}
                                                    {#if dup.same.length + dup.rest.length > 0}
                                                        <select aria-label="שכפל פרסומת" disabled={busy}
                                                                    onchange={(e) => onDupPick(e, s)}
                                                                    class="h-7 w-full rounded-lg border border-sky-500/40 bg-sky-500/15 px-1.5 text-[11px] font-black text-sky-200 focus:border-sky-400/60 focus:outline-none">
                                                                <option value="" selected disabled>⧉ שכפל פרסומת</option>
                                                                {#if dup.same.length > 1}
                                                                    <option value="same" style="background:#fff;color:#111;font-weight:700">
                                                                        ★ קבועה בכל הסבב ({dup.same.join(', ')})
                                                                    </option>
                                                                {/if}
                                                                {#if dup.same.length > 0}
                                                                    <optgroup label="★ אותו גובה בטור">
                                                                        {#each dup.same as n (n)}
                                                                            <option value={n} style="background:{slotOptionBg(n)};color:#111">{n} · {slotPosName(n)}</option>
                                                                        {/each}
                                                                    </optgroup>
                                                                {/if}
                                                                <optgroup label="מקומות פנויים אחרים">
                                                                    {#each dup.rest as n (n)}
                                                                        <option value={n} style="background:{slotOptionBg(n)};color:#111">{n} · {slotPosName(n)}</option>
                                                                    {/each}
                                                                </optgroup>
                                                            </select>
                                                    {/if}
                                                </div>
                                            {/if}
                                        </div>
                                    </td>
                                    <!-- פרסומת + מפרסם + סטטוס בתא אחד, מוערמים.
                                         ריחוף על הכותרת = תצוגה מקדימה צפה; הקשה = מודאל עם הכרטיס עצמו -->
                                    <td class="px-2 py-2">
                                        <button type="button"
                                                onmouseenter={(e) => openHoverPreview(e, s.id)}
                                                onmouseleave={() => hoverPreview = null}
                                                onclick={() => openModalPreview(s.id)}
                                                title="תצוגה מקדימה של הפרסומת כפי שהיא מוצגת באתר"
                                                class="font-bold text-white line-clamp-2 break-words max-w-[160px] leading-snug text-right cursor-pointer underline decoration-dotted decoration-white/30 underline-offset-2 hover:text-amber-300">
                                            {s.title}
                                        </button>
                                        <div class="text-xs text-gray-300 truncate max-w-[160px] mt-0.5">{s.advertiserName || '-'}</div>
                                        <div class="text-[10px] text-gray-500 truncate max-w-[160px]">{s.advertiserEmail}</div>
                                        <span class="inline-block mt-1 text-[11px] font-black border px-2 py-0.5 rounded-full whitespace-nowrap {stateColor}">{stateLabel}</span>
                                    </td>
                                    <!-- כל נתוני הזמן בתא אחד: פורסם, פג, וכמה נותר מתוך המשך -->
                                    <td class="px-2 py-2 text-xs leading-relaxed whitespace-nowrap">
                                        <div class="text-gray-300">פורסם: {fmtDay(s.publishedAt)} <span class="text-[10px] text-gray-500">{fmtTime(s.publishedAt)}</span></div>
                                        <div class="text-gray-300">פג: {fmtDay(s.expiresAt)} <span class="text-[10px] text-gray-500">{fmtTime(s.expiresAt)}</span></div>
                                        <div class="font-black {daysColor} mt-0.5">
                                            {s.daysLeft < 0 ? `${-s.daysLeft}- ימים` : `${s.daysLeft} ימים`}
                                            <span class="font-bold text-gray-500 text-[10px]">מתוך {s.durationDays}</span>
                                        </div>
                                        <div class="mt-1 h-1.5 w-24 rounded-full bg-white/10 overflow-hidden">
                                            <div class="h-full {s.state === 'expired' ? 'bg-red-400' : s.state === 'ending' ? 'bg-amber-400' : 'bg-emerald-400'}"
                                                 style="width: {progress}%"></div>
                                        </div>
                                    </td>
                                    <!-- ניהול הפרסומת ישירות מהשורה: קציבת תקופה, השהיה, הורדה, מחיקה.
                                         רוחב מוגבל - הכפתורים נערמים בשתי שורות במקום להרחיב את הטבלה -->
                                    <td class="px-2 py-2">
                                        <div class="grid grid-cols-3 gap-1 w-[210px]">
                                            <!-- פותח את חלון הקציבה: פרטי תשלום ותאריכים + שינוי תקופה/תפוגה.
                                                 שמור לסופר-אדמין (כמו המחיקה) - אדמין רגיל לא רואה את הכפתור -->
                                            {#if superAdmin && approvedById.has(s.id)}
                                                <button type="button"
                                                        onclick={() => openDurationModal(approvedById.get(s.id))}
                                                        class="h-7 w-full inline-flex items-center justify-center px-1 rounded-lg bg-blue-500/20 border border-blue-500/40 text-blue-200 text-[11px] font-black hover:bg-blue-500/30 whitespace-nowrap"
                                                        title="פרטי התקופה והתשלום + שינוי תקופה או תאריך תפוגה">
                                                    ⏱ קצוב
                                                </button>
                                            {/if}

                                            {#if s.state === 'paused'}
                                                <button type="button" disabled={busy}
                                                        class="h-7 w-full inline-flex items-center justify-center px-1 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 text-[11px] font-black hover:bg-emerald-500/30 whitespace-nowrap"
                                                        title="הימים השמורים נספרים מהיום"
                                                        onclick={() => act('resume', { id: s.id })}>
                                                    ▶ המשך
                                                </button>
                                            {:else}
                                                <button type="button" disabled={busy}
                                                        class="h-7 w-full inline-flex items-center justify-center px-1 rounded-lg bg-white/10 border border-white/20 text-gray-200 text-[11px] font-black hover:bg-white/20 whitespace-nowrap"
                                                        title="יורדת מהאתר ושומרת את הימים שנותרו"
                                                        onclick={() => act('pause', { id: s.id }, 'להשהות את הפרסומת? היא תרד מהאתר והימים שנותרו יישמרו לה.')}>
                                                    ⏸ השהה
                                                </button>
                                            {/if}

                                            <button type="button" disabled={busy}
                                                    class="h-7 w-full inline-flex items-center justify-center px-1 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-200 text-[11px] font-black hover:bg-amber-500/25 whitespace-nowrap"
                                                    title="חוזרת לתור האישורים"
                                                    onclick={() => act('unapprove', { id: s.id }, 'להוריד את הפרסומת מהאתר ולהחזיר אותה לממתינות?')}>
                                                ⤴ הורד
                                            </button>

                                            {#if superAdmin}
                                                <button type="button" disabled={busy}
                                                        class="h-7 w-full inline-flex items-center justify-center px-1 rounded-lg bg-red-600/20 border border-red-500/40 text-red-300 text-[11px] font-black hover:bg-red-600/30 whitespace-nowrap"
                                                        onclick={() => askRemove(s.id, `להעביר את "${s.title}" לאשפה? אפשר לשחזר אותה משם.`)}>
                                                    🗑 מחק
                                                </button>
                                            {/if}
                                        </div>
                                    </td>
                                </tr>
                            {/each}
                        </tbody>
                    </table>
                </div>
            {/if}
        </section>
    </section>

    <!-- ═══ 2. המפרסמים — הנתונים של כל אחד ═══ -->
    {#if advertisers.length > 0}
        <section class="advs">
            <h2 class="sec-title">המפרסמים — הנתונים של כל אחד</h2>
            {#each advertisers as g (g.key)}
                <div class="adv-card">
                    <div class="adv-head">
                        <div class="adv-id">
                            <span class="adv-name">👤 {g.name}</span>
                            {#if g.email}
                                <a class="adv-mail" href="mailto:{g.email}" dir="ltr">{g.email}</a>
                            {/if}
                        </div>
                        <div class="adv-flags">
                            {#if g.activeCount > 0}
                                <span class="status-pill approved">
                                    {g.activeCount === 1 ? 'מודעה באוויר' : `${g.activeCount} באוויר`}{#if g.maxDaysLeft !== null}&nbsp;· עוד {g.maxDaysLeft} ימים{/if}
                                </span>
                            {/if}
                            {#if g.pendingCount > 0}
                                <span class="status-pill pending">{g.pendingCount} ממתינות</span>
                            {/if}
                        </div>
                    </div>

                    <!-- המדדים המצטברים של המפרסם — כמו בדשבורד שלו -->
                    <div class="adv-stats">
                        <div class="adv-stat"><span class="n">{g.totals.impressions}</span><span class="l">צפיות</span></div>
                        <div class="adv-stat"><span class="n">{g.totals.clicks}</span><span class="l">הקלקות</span></div>
                        <div class="adv-stat"><span class="n">{ctr(g.totals.clicks, g.totals.impressions)}</span><span class="l">אחוז הקלקה</span></div>
                        <div class="adv-stat"><span class="n">{g.totals.landing}</span><span class="l">דף נחיתה</span></div>
                        <div class="adv-stat leads"><span class="n">{g.totals.leads}</span><span class="l">פניות</span></div>
                    </div>

                    <!-- המודעות של המפרסם -->
                    <div class="adv-ads">
                        {#each g.ads as a (a.id)}
                            <div class="promo-adv">
                                <span class="adv-ad-title">{a.title}</span>
                                <span class="status-pill {a.isExpired ? 'rejected' : a.status}">
                                    {a.isExpired ? 'פג תוקף' : a.status === 'pending' ? 'ממתינה' : a.status === 'approved' ? 'באוויר' : 'נדחתה'}
                                </span>
                                {#if a.isActive}
                                    <span class="adv-ad-left" class:soon={a.daysLeft !== null && a.daysLeft <= 7}>
                                        ⏳ {leftLabel(a)}{#if a.expiresAt}&nbsp;(עד {fmtDate(a.expiresAt)}){/if}
                                    </span>
                                {/if}
                                <span class="adv-ad-nums" title="צפיות · הקלקות · דף נחיתה · פניות (בסוגריים: 7 הימים האחרונים)">
                                    👁️ {a.totals.impressions} ({a.week.impressions})
                                    · 🖱️ {a.totals.clicks} ({a.week.clicks})
                                    · 📄 {a.totals.landing}
                                    · 🤝 {a.totals.leads}
                                </span>
                                {#if superAdmin}
                                    <a class="adv-ad-link" href="/about/advertise/manage/{a.id}" title="דשבורד הנכס — ומשם עריכה בבונה">✏️ ערוך</a>
                                {/if}
                                {#if a.status === 'approved'}
                                    <a class="adv-ad-link" class:adv-ad-link-next={superAdmin} href="/ads/{a.id}" target="_blank" rel="noopener">לדף הנחיתה ↗</a>
                                {/if}
                            </div>
                        {/each}
                    </div>
                </div>
            {/each}
        </section>
    {/if}

    <!-- ═══ 3. אישור / דחייה ═══ -->
    <h2 class="sec-title">אישור ודחייה</h2>
    <div class="tabs">
        <button type="button" class="tab-btn" class:active={tab === 'pending'} onclick={() => (tab = 'pending')}>
            ⏳ ממתינות ({pending.length})
        </button>
        <button type="button" class="tab-btn" class:active={tab === 'approved'} onclick={() => (tab = 'approved')}>
            ✅ מאושרות ({approved.length})
        </button>
        <button type="button" class="tab-btn" class:active={tab === 'rejected'} onclick={() => (tab = 'rejected')}>
            ❌ נדחו ({rejected.length})
        </button>
        <button type="button" class="tab-btn" class:active={tab === 'trash'} onclick={() => (tab = 'trash')}
                title="פרסומות שנמחקו או שפג תוקפן — לשחזור או לחידוש">
            🗑 אשפה ({trash.length})
        </button>
    </div>

    {#if tab === 'trash'}
        <!-- אשפה: נמחקה = שחזור למצב הקודם (המקום והתוקף נשמרו); פגה = חידוש לתקופה חדשה -->
        {#if trash.length === 0}
            <p class="empty">האשפה ריקה.</p>
        {/if}
        {@render trashRows()}
    {:else if shown.length === 0}
        <p class="empty">אין פרסומות בקטגוריה הזו.</p>
    {/if}

    <div class="promo-list">
        {#each shown as ad (ad.id)}
            <!-- id כעוגן — התראה יכולה לקשר ישירות לכרטיס: /admin/ads#ad-{id} -->
            <div class="promo-card" id="ad-{ad.id}">
                <div class="ad-card-img">
                    {#if ad.mainImage && ad.adStyle?.readyMade}
                        <!-- פרסומת מוכנה: כל התמונה נראית (contain), כמו באתר -->
                        <img src={ad.mainImage} alt={ad.title} class="rm-thumb" />
                        <span class="rm-badge" title="המפרסם העלה פרסומת גמורה משלו, והיא מוצגת כמו שהיא, בלי כותרת וסלוגן מעליה">פרסומת מוכנה</span>
                    {:else if ad.mainImage}
                        <!-- אותו מיקום/זום שהמפרסם קבע — המנהל מאשר את מה שבאמת יוצג -->
                        <img src={ad.mainImage} alt={ad.title} use:adImgFit={parseAdImageFit(ad.mainImageFit)} />
                    {:else}
                        <div class="no-img">אין תמונה</div>
                    {/if}
                </div>
                <div class="ad-card-body">
                    <div class="ad-card-head">
                        {#if ad.status === 'approved'}
                            <!-- ריחוף = הכרטיס האמיתי צף ליד הכותרת; הקשה = מודאל עם הכרטיס -->
                            <h2>
                                <button type="button" class="title-preview-btn"
                                        title="תצוגה מקדימה של הפרסומת כפי שהיא מוצגת באתר"
                                        onmouseenter={(e) => openHoverPreview(e, String(ad.id))}
                                        onmouseleave={() => hoverPreview = null}
                                        onclick={() => openModalPreview(String(ad.id))}>
                                    {ad.title}
                                </button>
                            </h2>
                        {:else}
                            <h2>{ad.title}</h2>
                        {/if}
                        <span class="status-pill {ad.isExpired ? 'rejected' : ad.status}">
                            {ad.isExpired ? 'פג תוקף' : ad.status === 'pending' ? 'ממתינה' : ad.status === 'approved' ? 'מאושרת' : 'נדחתה'}
                        </span>
                        {#if ad.isPaused}
                            <span class="status-pill pending">⏸ מושהית — {ad.pausedDaysLeft ?? 0} ימים שמורים</span>
                        {/if}
                        {#if ad.payment === 'code'}
                            <span class="status-pill approved">💳 קוד בעלים — כמו שולם</span>
                        {:else if ad.codeRequested}
                            <!-- הקוד הוא בקשה בלבד. חייב לומר במפורש שלא שולם,
                                 אחרת מאשרים פרסומת בהנחה שנכנס כסף. -->
                            <span class="status-pill pending">🎟️ ביקש חינם עם קוד — לא שולם</span>
                        {:else}
                            <span class="status-pill pending">⌛ תשלום לתיאום</span>
                        {/if}
                        <!-- המפרסם ערך את התוכן בעצמו מדשבורד הנכס שלו — כדאי לעבור עליו -->
                        {#if ad.editedAt}
                            <span class="status-pill pending">✏️ נערכה ע"י המפרסם: {fmtDate(ad.editedAt)}</span>
                        {/if}
                        <!-- מפרסם חוזר ששיפר את המודעה שלו: לא בקשה חדשה -->
                        {#if ad.replacesAdId && ad.status === 'pending'}
                            <span class="status-pill update">🔄 עדכון למודעה קיימת</span>
                        {:else if ad.supersededBy}
                            <span class="status-pill rejected">🔄 גרסה ישנה — הוחלפה בגרסה מעודכנת</span>
                        {/if}
                    </div>
                    {#if ad.replacesAdId && ad.status === 'pending'}
                        {@const prevLive = shown.some((o: any) => o.id === ad.replacesAdId && o.status === 'approved' && !o.isExpired)}
                        <p class="ad-update-note">
                            גרסה מעודכנת של{ad.replacesTitle ? ` "${ad.replacesTitle}"` : ' מודעה קודמת של אותו מפרסם'}.
                            {prevLive
                                ? 'עם האישור היא נכנסת במקום הישנה — אותה משבצת, אותו תאריך סיום, והישנה יורדת מהאתר.'
                                : 'למפרסם אין כרגע מודעה פעילה על האתר — האישור פשוט יפרסם את הגרסה הזו.'}
                        </p>
                    {/if}
                    <p class="ad-sub">{ad.subtitle}</p>
                    {#if ad.hoverText}<p class="ad-hover">ריחוף: {ad.hoverText}</p>{/if}
                    <p class="ad-meta">
                        {#if ad.submittedBy?.email}👤 {ad.submittedBy.email} · {/if}
                        📅 נשלחה: {fmtDate(ad.submittedAt)}
                        {#if ad.status === 'approved' && ad.expiresAt} · ⏳ {ad.isExpired ? `פגה ב-${fmtDate(ad.expiresAt)}` : `${leftLabel(ad)} (עד ${fmtDate(ad.expiresAt)})`}{/if}
                    </p>
                    {#if ad.status === 'approved'}
                        <!-- המדדים — אותם מספרים שהמפרסם רואה בדשבורד שלו -->
                        <p class="ad-meta">
                            📊 👁️ {ad.totals.impressions} צפיות · 🖱️ {ad.totals.clicks} הקלקות ({ctr(ad.totals.clicks, ad.totals.impressions)})
                            · 📄 {ad.totals.landing} דף נחיתה · 🤝 {ad.totals.leads} פניות
                        </p>
                    {/if}
                    {#if ad.landing?.phone || ad.landing?.website}
                        <p class="ad-meta">
                            {#if ad.landing.phone}📞 {ad.landing.phone}{/if}
                            {#if ad.landing.website}
                                · 🌐 <a href={ad.landing.website} target="_blank" rel="noopener noreferrer">{ad.landing.website}</a>
                            {/if}
                        </p>
                    {/if}
                    {#if ad.rejectionReason}
                        <p class="ad-reject-reason">סיבת דחייה: {ad.rejectionReason}</p>
                    {/if}

                    {#if ad.isActive && ad.slotIndex >= 0}
                        <!-- מקום מעבר ללוח (גלישה) מתווסף לבורר כדי שלא ייעלם -->
                        {@const slotOptions = ad.slot && !SLOT_NUMBERS.includes(ad.slot)
                            ? [...SLOT_NUMBERS, ad.slot].sort((a: number, b: number) => a - b)
                            : SLOT_NUMBERS}
                        <!-- מספר המקום הקבוע של המודעה בלוח + החלפת מקום: החצים
                             מחליפים מספרים עם השכנה שבאוויר, והבורר מעביר ישירות
                             למקום שנבחר (מקום תפוס — השתיים מתחלפות). -->
                        <div class="slot-row">
                            <span class="slot-badge" style="background:{slotOptionBg(ad.slot ?? ad.slotIndex + 1)};border-color:rgba(0,0,0,0.2);color:#111">{ad.slot ?? ad.slotIndex + 1} · {slotGroupLetter(ad.slot ?? ad.slotIndex + 1)}׳</span>
                            <span class="slot-label">משבצת {ad.slot ?? ad.slotIndex + 1} מתוך {AD_SLOT_COUNT} בטור</span>
                            <button type="button" class="a-btn ghost" disabled={busy || ad.slotIndex === 0} title="העלה משבצת אחת"
                                    onclick={() => act('move', { id: ad.id, dir: 'up' })}>▲ למעלה</button>
                            <button type="button" class="a-btn ghost" disabled={busy || ad.slotIndex === ad.slotTotal - 1} title="הורד משבצת אחת"
                                    onclick={() => act('move', { id: ad.id, dir: 'down' })}>▼ למטה</button>
                            <div class="slot-jump-form">
                                <select class="duration-select" aria-label="מספר מקום בלוח" bind:value={slotPick[ad.id]}
                                        onchange={() => onSlotPick(ad)}>
                                    <!-- כל רביעייה תחת כותרת משלה — הקשר מספר↔רביעייה קריא במילים, לא רק
                                         בצבע; מקום תפוס שומר את צבע הרביעייה ומסומן באדום מודגש -->
                                    {#each groupSlotOptions(slotOptions) as grp (grp.letter)}
                                        <optgroup label="— רביעייה {grp.letter}׳ · המשבצת ה{slotPosName(grp.nums[0])} בטור —">
                                            {#each grp.nums as n (n)}
                                                {@const occ = slotOccupants.get(n)}
                                                {@const takenByOther = !!occ && occ.id !== String(ad.id)}
                                                <option value={n} selected={n === ad.slot}
                                                        style="background:{slotOptionBg(n)};color:{takenByOther ? '#b91c1c' : '#111'};font-weight:{takenByOther ? '700' : '400'}">
                                                    {slotOptionLabel(n, String(ad.id))}
                                                </option>
                                            {/each}
                                        </optgroup>
                                    {/each}
                                </select>
                                <button type="button" class="a-btn ghost" disabled={busy}
                                        title="העבר למקום שנבחר; מקום תפוס — תתבקשו לאשר החלפה בין השתיים"
                                        onclick={() => moveToSlot(ad)}>
                                    ⇄ העבר
                                </button>
                            </div>
                            {#if slotWarning[ad.id]}
                                <span class="slot-warning">⚠ {slotWarning[ad.id]}</span>
                            {/if}
                        </div>
                    {/if}

                    <div class="ad-actions">
                        <!-- עריכה (סופר-אדמין) = אותו מסלול של המפרסם: דשבורד הנכס → הבונה
                             עם התוכן הקיים → שמירה במקום. הבעלות, הסטטוס והתוקף נשארים -->
                        {#if superAdmin}
                            <a href="/about/advertise/manage/{ad.id}" class="a-btn ghost" title="פתיחת דשבורד הנכס ומשם עריכה בבונה">✏️ ערוך</a>
                        {/if}
                        {#if ad.status === 'approved'}
                            <a href="/ads/{ad.id}" target="_blank" class="a-btn ghost">פתח את דף הנחיתה ↗</a>
                        {/if}
                        {#if (ad.isActive || ad.isPaused) && superAdmin}
                            <!-- חלון הקציבה: פרטי תשלום ותאריכים + שינוי תקופה/תפוגה.
                                 שמור לסופר-אדמין — אדמין רגיל לא רואה את הכפתור -->
                            <button type="button" class="a-btn ghost" disabled={busy}
                                    title="פרטי התקופה והתשלום + שינוי תקופה או תאריך תפוגה"
                                    onclick={() => openDurationModal(ad)}>⏱ קצוב</button>
                        {/if}
                        {#if ad.isPaused}
                            <button type="button" class="a-btn approve" disabled={busy} title="הימים השמורים נספרים מהיום"
                                    onclick={() => act('resume', { id: ad.id })}>▶ המשך</button>
                        {:else if ad.isActive}
                            <!-- השהיה: יורדת מהאתר, הימים שנותרו נשמרים לה -->
                            <button type="button" class="a-btn ghost" disabled={busy}
                                    onclick={() => act('pause', { id: ad.id }, 'להשהות את הפרסומת? היא תרד מהאתר והימים שנותרו יישמרו לה.')}>
                                ⏸ השהה
                            </button>
                        {/if}
                        {#if ad.isActive}
                            <!-- הורדה מהאתר בלי מחיקה: הפרסומת חוזרת לממתינות ואפשר
                                 להחזיר אותה לאוויר באישור מחדש -->
                            <button type="button" class="a-btn ghost" disabled={busy}
                                    onclick={() => act('unapprove', { id: ad.id }, 'להוריד את הפרסומת מהאתר ולהחזיר אותה לממתינות?')}>
                                ⏸ הורד מהאתר
                            </button>
                        {/if}
                        {#if ad.status !== 'approved' || ad.isExpired}
                            <div class="approve-form">
                                <label class="duration-label">
                                    שולם עבור:
                                    <!-- ברירת המחדל = התקופה שהמפרסם בחר בשליחה -->
                                    <select class="duration-select" bind:value={approveDays[ad.id]}>
                                        {#each adPlans as plan (plan.days)}
                                            <option value={plan.days} selected={ad.requestedDurationDays === plan.days}>
                                                {plan.label} — {plan.price} ₪
                                            </option>
                                        {/each}
                                    </select>
                                </label>
                                <button type="button" class="a-btn approve" disabled={busy}
                                        onclick={() => act('approve', { id: ad.id, durationDays: approveDays[ad.id] ?? ad.requestedDurationDays })}>
                                    {ad.isExpired
                                        ? '🔄 חדש את הפרסום'
                                        : ad.replacesAdId && shown.some((o: any) => o.id === ad.replacesAdId && o.status === 'approved' && !o.isExpired)
                                          ? '✅ אשר והחלף את הישנה'
                                          : '✅ אשר ופרסם'}
                                </button>
                            </div>
                            <!-- מפרסם שבאמת רוצה שתי מודעות במקביל, ולא שדרג את הקיימת -->
                            {#if ad.replacesAdId && shown.some((o: any) => o.id === ad.replacesAdId && o.status === 'approved' && !o.isExpired)}
                                <button type="button" class="a-btn" disabled={busy} title="הישנה תישאר על האתר וזו תתווסף לידה"
                                        onclick={() => act('approve', { id: ad.id, durationDays: ad.requestedDurationDays, keepPrevious: true })}>
                                    ➕ אשר כמודעה נוספת
                                </button>
                            {/if}
                        {/if}
                        {#if ad.status !== 'rejected'}
                            <div class="reject-form">
                                <input type="text" bind:value={rejectReason[ad.id]} placeholder="סיבת דחייה (לא חובה)" class="reject-input" />
                                <button type="button" class="a-btn reject" disabled={busy}
                                        onclick={() => act('reject', { id: ad.id, reason: rejectReason[ad.id] ?? '' })}>❌ דחה</button>
                            </div>
                        {/if}
                        <!-- שכפל פרסומת (סופר-אדמין): אותה פרסומת גם במקומות נוספים — למשל
                             2 ו-6 (אותה רביעייה), כך שהיא נשארת באותה משבצת ולא מתחלפת בסבב.
                             תג ⧉ = שכפול קיים; לחיצה עליו מבטלת אותו -->
                        {#if superAdmin && ad.status === 'approved' && typeof ad.slot === 'number'}
                            {@const dup = dupOptions(ad)}
                            {#if (ad.extraSlots ?? []).length + dup.same.length + dup.rest.length > 0}
                                <div style="display: contents">
                                    {#each ad.extraSlots ?? [] as n (n)}
                                        <button type="button" class="slot-badge" disabled={busy}
                                                style="background:{slotOptionBg(n)};border-color:rgba(0,0,0,0.2);color:#111;cursor:pointer"
                                                title="שכפול במקום {n} (רביעייה {slotGroupLetter(n)}׳ · המשבצת ה{slotPosName(n)} בטור) — לחיצה מבטלת את השכפול"
                                                onclick={() => act('removeExtraSlot', { id: ad.id, slot: n })}>
                                            ⧉ {n} · {slotGroupLetter(n)}׳ <span style="color:#b91c1c">✕</span>
                                        </button>
                                    {/each}
                                    {#if dup.same.length + dup.rest.length > 0}
                                        <select class="duration-select" aria-label="שכפל פרסומת" disabled={busy}
                                                onchange={(e) => onDupPick(e, ad)}>
                                            <option value="" selected disabled>⧉ שכפל פרסומת</option>
                                            {#if dup.same.length > 1}
                                                <option value="same" style="background:#fff;color:#111;font-weight:700">
                                                    ★ קבועה בכל הרביעייה ({dup.same.join(', ')})
                                                </option>
                                            {/if}
                                            {#if dup.same.length > 0}
                                                <optgroup label="★ אותה רביעייה (אותה משבצת)">
                                                    {#each dup.same as n (n)}
                                                        <option value={n} style="background:{slotOptionBg(n)};color:#111">
                                                            {n} · {slotPosName(n)}
                                                        </option>
                                                    {/each}
                                                </optgroup>
                                            {/if}
                                            {#each groupSlotOptions(dup.rest) as grp (grp.letter)}
                                                <optgroup label="— רביעייה {grp.letter}׳ —">
                                                    {#each grp.nums as n (n)}
                                                        <option value={n} style="background:{slotOptionBg(n)};color:#111">
                                                            {n} · {slotPosName(n)}
                                                        </option>
                                                    {/each}
                                                </optgroup>
                                            {/each}
                                        </select>
                                    {/if}
                                </div>
                            {/if}
                        {/if}
                    </div>
                </div>
            </div>
        {/each}
    </div>

    <!-- תצוגה מקדימה צפה בריחוף על כותרת (דסקטופ בלבד) -->
    {#if hoverPreview}
        {@const pAd = approvedById.get(hoverPreview.id)}
        {#if pAd}
            <div class="fixed z-40 pointer-events-none drop-shadow-2xl hidden md:block"
                 style="left:{hoverPreview.x}px; top:{hoverPreview.y}px">
                <AdCardPreview ad={pAd} />
            </div>
        {/if}
    {/if}

    <!-- מודאל תצוגה מקדימה בהקשה על הכותרת (נייד ודסקטופ) -->
    {#if modalPreviewId}
        {@const mAd = approvedById.get(modalPreviewId)}
        {#if mAd}
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <div class="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
                 role="presentation"
                 onclick={() => modalPreviewId = null}>
                <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                <div class="flex flex-col items-center gap-3 my-auto"
                     role="dialog" aria-modal="true" aria-label="תצוגה מקדימה של הפרסומת" tabindex="-1"
                     onclick={(e) => e.stopPropagation()}>
                    <AdCardPreview ad={mAd} />
                    <div class="flex items-center gap-2">
                        <a href={`/ads/${mAd.id}`} target="_blank" rel="noopener"
                           class="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-200 text-xs font-black hover:bg-amber-500/30">
                            פתח דף נחיתה
                        </a>
                        <button type="button" onclick={() => modalPreviewId = null}
                                class="px-3 py-1.5 rounded-lg bg-white/10 border border-white/20 text-gray-200 text-xs font-black hover:bg-white/20">
                            ✕ סגור
                        </button>
                    </div>
                </div>
            </div>
        {/if}
    {/if}

    <!-- אשפה - קומה מתקפלת: כל המחוקים + שחזור -->
    <section class="trash-floor">
        <button type="button" class="trash-floor-head" onclick={() => (trashOpen = !trashOpen)} aria-expanded={trashOpen}>
            <span>🗑 אשפה</span>
            <span class="trash-floor-count">{trash.length}</span>
            <span class="trash-floor-arrow">{trashOpen ? '▲' : '▼'}</span>
        </button>
        {#if trashOpen}
            {#if trash.length === 0}
                <p class="empty">האשפה ריקה</p>
            {:else}
                {@render trashRows()}
            {/if}
        {/if}
    </section>

        {#if trashPreview}
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <div class="trash-preview-backdrop" role="presentation" onclick={() => (trashPreview = null)}>
                <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                <div class="trash-preview-dialog" role="dialog" aria-modal="true" aria-label="תצוגה מקדימה של הפרסומת"
                     tabindex="-1" onclick={(e) => e.stopPropagation()}>
                    <AdCardPreview ad={trashPreview} />
                    <button type="button" class="a-btn ghost" onclick={() => (trashPreview = null)}>✕ סגור</button>
                </div>
            </div>
        {/if}

    {/if}
</div>

<!-- חלון הקציבה: כל מה שצריך לדעת על התקופה והתשלום של הפרסומת,
     ושתי דרכי שינוי — מסלול ימים (נספר מיום האישור) או תאריך תפוגה שרירותי -->
{#if durationModal}
    {@const m = durationModal}
    {@const mPlan = adPlans.find((p) => p.days === m.requestedDurationDays)}
    {@const mDurOptions = m.totalDays && !DURATION_OPTIONS.includes(m.totalDays)
        ? [...DURATION_OPTIONS, m.totalDays].sort((a, b) => a - b)
        : DURATION_OPTIONS}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="qm-overlay" role="presentation" onclick={() => durationModal = null}>
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div class="qm-dialog" role="dialog" aria-modal="true" aria-label="קציבת תקופת פרסום" tabindex="-1"
             onclick={(e) => e.stopPropagation()}>
            <div class="qm-head">
                <h3>⏱ קציבת תקופה — {m.title}</h3>
                <button type="button" class="a-btn ghost" onclick={() => durationModal = null}>✕</button>
            </div>
            <!-- מה המפרסם שילם ומתי — כל הנתונים במקום אחד -->
            <dl class="qm-facts">
                <dt>מפרסם</dt>
                <dd>{m.submittedBy?.name || '-'}
                    {#if m.submittedBy?.email}<span class="qm-dim">· {m.submittedBy.email}</span>{/if}
                </dd>
                <dt>מסלול שנרכש</dt>
                <dd>{mPlan ? `${mPlan.label} — ${mPlan.price} ₪` : `${m.requestedDurationDays || '-'} ימים`}</dd>
                <dt>סטטוס תשלום</dt>
                <dd class={m.payment === 'code' ? 'qm-paid' : 'qm-unpaid'}>
                    {m.payment === 'code' ? '✓ שולם (אושר בקוד)' : '⏳ לתיאום מול המפרסם'}
                </dd>
                <dt>הוגש</dt><dd>{fmtDate(m.submittedAt) || '-'}</dd>
                <dt>פורסם</dt><dd>{fmtDate(m.decidedAt) || '-'}</dd>
                <dt>פג בתאריך</dt><dd>{fmtDate(m.expiresAt) || '-'}</dd>
                <dt>נותרו</dt>
                <dd>{m.daysLeft === null ? '-' : `${m.daysLeft} ימים`}
                    {#if m.totalDays}<span class="qm-dim">מתוך {m.totalDays}</span>{/if}
                    {#if m.isPaused}<span class="qm-dim">(מושהית)</span>{/if}
                </dd>
            </dl>
            <!-- דרך 1: קציבה במסלול ימים, נספרת מיום האישור -->
            <div class="qm-row">
                <label class="duration-label">
                    תקופה מיום האישור:
                    <select class="duration-select" bind:value={durationDays[m.id]}>
                        {#each mDurOptions as d (d)}
                            <option value={d} selected={d === m.totalDays}>{d} ימים</option>
                        {/each}
                    </select>
                </label>
                <button type="button" class="a-btn approve" disabled={busy}
                        onclick={() => { const id = m.id; durationModal = null; void act('setDuration', { id, days: durationDays[id] ?? m.totalDays ?? 30 }); }}>
                    קצוב
                </button>
            </div>
            <!-- דרך 2: תאריך תפוגה שרירותי — הפרסומת יורדת בסוף היום שנבחר -->
            <div class="qm-row">
                <label class="duration-label">
                    או תאריך תפוגה:
                    <input type="date" class="duration-select" bind:value={expiryPick} />
                </label>
                <button type="button" class="a-btn approve" disabled={busy || !expiryPick}
                        onclick={() => { const id = m.id; const expires = expiryPick; durationModal = null; void act('setExpiry', { id, expires }); }}>
                    קבע תאריך
                </button>
            </div>
            <p class="qm-note">
                קציבה במסלול נספרת מיום האישור, ולכן מסלול קצר מהזמן שכבר עבר מוריד את הפרסומת מיד.
                תאריך ידני קובע את התפוגה לסוף היום שנבחר — גם אחורה (הורדה מיידית) וגם קדימה.
            </p>
        </div>
    </div>
{/if}

<!-- "מחק": חלון אישור עם כרטיס הפרסומת שנמחקת -->
{#if removeAsk}
    <AdRemoveDialog ad={removeAsk.ad} onremove={finishRemove} onclose={() => (removeAsk = null)} />
{/if}

{#snippet trashRows()}
    <div class="trash-list">
        {#each trash as t (t.id)}
            <div class="trash-row">
                <span class="trash-body">
                    <button type="button" class="ad-title-btn trash-title" onclick={() => openTrashPreview(t)}
                            title="תצוגה מקדימה של הפרסומת">{t.title}</button>
                    <span class="trash-meta">
                        <span class="status-pill {t.kind === 'deleted' ? 'rejected' : 'pending'}">{t.kind === 'deleted' ? 'נמחקה' : 'פג התוקף'}</span>
                        {fmtDate(t.at)} · {t.advertiserName}
                    </span>
                </span>
                <span class="trash-actions">
                    {#if t.kind === 'deleted'}
                        {#if superAdmin}
                            <button type="button" class="a-btn approve" disabled={busy} title="חזרה למצב שלפני המחיקה"
                                    onclick={() => act('restore', { id: t.id })}>♻ שחזר</button>
                            <button type="button" class="a-btn reject" disabled={busy}
                                    onclick={() => act('purge', { id: t.id }, `למחוק לצמיתות את "${t.title}"? אין דרך חזרה.`)}>✕ מחק לצמיתות</button>
                        {/if}
                    {:else}
                        <button type="button" class="a-btn approve" disabled={busy} title="פרסום מחדש לתקופה חדשה מהיום, באותו מקום בלוח"
                                    onclick={() => act('approve', { id: t.id, durationDays: t.requestedDurationDays })}>♻ חדש</button>
                        {#if superAdmin}
                            <button type="button" class="a-btn ghost" disabled={busy} title="העברה לאשפה — אפשר לשחזר"
                                    onclick={() => askRemove(t.id)}>🗑 מחק</button>
                        {/if}
                    {/if}
                </span>
            </div>
        {/each}
    </div>
{/snippet}

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') { durationModal = null; modalPreviewId = null; hoverPreview = null; } }} />

<style>
    /* קופסה כהה על הרקע הבהיר — כמו שאר כרטיסי הניהול ברשת */
    .ads-admin {
        max-width: 56rem;
        margin: 0 auto;
        padding: 1.25rem 1rem 2rem;
        background: #0f1626;
        border: 1px solid #2c3a55;
        border-radius: 1rem;
    }
    .ads-admin h1 {
        font-size: 1.75rem;
        font-weight: 900;
        color: #fff;
        margin: 0 0 1.25rem;
        text-align: center;
    }
    .back-to-admin {
        display: inline-block;
        font-size: 0.85rem;
        font-weight: 700;
        color: #93c5fd;
        text-decoration: none;
        margin-bottom: 0.25rem;
    }
    .back-to-admin:hover {
        color: #bfdbfe;
        text-decoration: underline;
    }

    .admin-alert {
        border-radius: 0.75rem;
        padding: 0.75rem 1rem;
        font-size: 0.9rem;
        font-weight: 700;
        margin-bottom: 1rem;
        text-align: center;
    }
    .admin-alert.ok {
        background: rgba(34, 197, 94, 0.12);
        border: 1px solid rgba(34, 197, 94, 0.35);
        color: #86efac;
    }
    .admin-alert.error {
        background: rgba(239, 68, 68, 0.12);
        border: 1px solid rgba(239, 68, 68, 0.35);
        color: #fca5a5;
    }

    .sec-title {
        font-size: 1.05rem;
        font-weight: 900;
        color: #fff;
        margin: 1.5rem 0 0.75rem;
    }

    /* ═══ לוח המלאי ═══ */
    .inv-tiles {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 0.6rem;
    }
    @media (max-width: 560px) {
        .inv-tiles { grid-template-columns: repeat(2, 1fr); }
    }
    .inv-tile {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 0.15rem;
        padding: 0.75rem 0.5rem;
        border-radius: 0.75rem;
        background: rgba(255, 255, 255, 0.03);
        border: 1px solid rgba(255, 255, 255, 0.1);
        text-align: center;
    }
    .inv-tile.occupied { border-color: rgba(96, 165, 250, 0.4); }
    .inv-tile.occupied .inv-num { color: #93c5fd; }
    .inv-tile.free { border-color: rgba(34, 197, 94, 0.4); }
    .inv-tile.free .inv-num { color: #86efac; }
    .inv-tile.warn { border-color: rgba(245, 158, 11, 0.5); }
    .inv-tile.warn .inv-num { color: #fcd34d; }
    .inv-num {
        font-size: 1.6rem;
        font-weight: 900;
        color: #fff;
        font-variant-numeric: tabular-nums;
        line-height: 1;
    }
    .inv-label { font-size: 0.7rem; font-weight: 700; color: #9ca3af; }

    .inv-note {
        margin: 0.75rem 0 0;
        border-radius: 0.75rem;
        padding: 0.6rem 0.9rem;
        font-size: 0.85rem;
        font-weight: 700;
    }
    .inv-note.free {
        background: rgba(34, 197, 94, 0.1);
        border: 1px solid rgba(34, 197, 94, 0.3);
        color: #86efac;
    }
    .inv-note.full {
        background: rgba(239, 68, 68, 0.1);
        border: 1px solid rgba(239, 68, 68, 0.3);
        color: #fca5a5;
    }

    /* כותרת שפותחת תצוגה מקדימה — נראית כמו הטקסט המקורי + רמז קו מקווקו */
    .title-preview-btn {
        background: none;
        border: none;
        padding: 0;
        margin: 0;
        font: inherit;
        color: inherit;
        text-align: right;
        cursor: pointer;
        text-decoration: underline dotted rgba(255, 255, 255, 0.35);
        text-underline-offset: 3px;
    }
    .title-preview-btn:hover { color: #fcd34d; }
    /* אזהרה חיה כשנבחר בבורר מקום שכבר תפוס ע"י פרסומת אחרת */
    .slot-warning {
        flex-basis: 100%;
        color: #fcd34d;
        font-size: 0.7rem;
        font-weight: 700;
        line-height: 1.35;
    }

    /* ═══ המפרסמים ═══ */
    .advs { margin-bottom: 0.5rem; }
    .adv-card {
        border: 1px solid rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.03);
        border-radius: 0.9rem;
        padding: 0.85rem 1rem;
        margin-bottom: 0.75rem;
    }
    .adv-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 0.75rem;
        flex-wrap: wrap;
    }
    .adv-id { display: flex; align-items: baseline; gap: 0.6rem; flex-wrap: wrap; }
    .adv-name { font-weight: 900; color: #fff; font-size: 0.95rem; }
    .adv-mail { font-size: 0.75rem; color: #93c5fd; text-decoration: none; }
    .adv-mail:hover { text-decoration: underline; }
    .adv-flags { display: flex; gap: 0.4rem; flex-wrap: wrap; }

    .adv-stats {
        display: grid;
        grid-template-columns: repeat(5, 1fr);
        gap: 0.5rem;
        margin-top: 0.7rem;
    }
    @media (max-width: 560px) {
        .adv-stats { grid-template-columns: repeat(3, 1fr); }
    }
    .adv-stat {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 0.1rem;
        border-radius: 0.6rem;
        background: rgba(0, 0, 0, 0.25);
        border: 1px solid rgba(255, 255, 255, 0.07);
        padding: 0.45rem 0.3rem;
        text-align: center;
    }
    .adv-stat .n {
        font-size: 1.05rem;
        font-weight: 900;
        color: #fff;
        font-variant-numeric: tabular-nums;
        line-height: 1.1;
    }
    .adv-stat .l { font-size: 0.62rem; font-weight: 700; color: #9ca3af; }
    .adv-stat.leads .n { color: #86efac; }

    .adv-ads { margin-top: 0.7rem; display: flex; flex-direction: column; gap: 0.4rem; }
    .promo-adv {
        display: flex;
        align-items: center;
        gap: 0.6rem;
        flex-wrap: wrap;
        font-size: 0.75rem;
        color: #d1d5db;
        border-top: 1px dashed rgba(255, 255, 255, 0.08);
        padding-top: 0.45rem;
    }
    .adv-ad-title { font-weight: 800; color: #fff; }
    .adv-ad-left { font-weight: 700; color: #9ca3af; }
    .adv-ad-left.soon { color: #fcd34d; }
    .adv-ad-nums { color: #9ca3af; font-variant-numeric: tabular-nums; }
    .adv-ad-link { color: #93c5fd; text-decoration: none; margin-inline-start: auto; }
    .adv-ad-link:hover { text-decoration: underline; }
    .adv-ad-link-next { margin-inline-start: 0.75rem; }

    .tabs {
        display: flex;
        gap: 0.5rem;
        margin-bottom: 1.25rem;
        flex-wrap: wrap;
        justify-content: center;
    }
    .tab-btn {
        padding: 0.5rem 1.1rem;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.15);
        background: rgba(255, 255, 255, 0.05);
        color: #d1d5db;
        font-weight: 700;
        font-size: 0.9rem;
        cursor: pointer;
        font-family: inherit;
        transition: all 0.15s;
    }
    .tab-btn:hover { color: #fff; }
    .tab-btn.active {
        background: #f59e0b;
        border-color: #f59e0b;
        color: #000;
    }

    .empty {
        text-align: center;
        color: #9ca3af;
        padding: 2rem 0;
    }

    .promo-list {
        display: flex;
        flex-direction: column;
        gap: 1rem;
    }
    .promo-card {
        display: flex;
        gap: 1rem;
        background: rgba(255, 255, 255, 0.03);
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 1rem;
        padding: 1rem;
    }
    /* נחיתה מעוגן בכתובת — הכרטיס המבוקש מודגש */
    .promo-card:target {
        border-color: rgba(244, 63, 94, 0.6);
        box-shadow: 0 0 0 2px rgba(244, 63, 94, 0.25);
    }
    @media (max-width: 640px) {
        .promo-card { flex-direction: column; }
    }
    .ad-card-img {
        width: 120px;
        flex-shrink: 0;
        border-radius: 0.6rem;
        overflow: hidden;
        background: rgba(0, 0, 0, 0.3);
        /* עוגן לתמונה הממוקמת אבסולוטית ע"י adImgFit + גובה שלא יקרוס */
        position: relative;
        min-height: 160px;
    }
    @media (max-width: 640px) {
        .ad-card-img { width: 100%; height: 180px; max-height: 180px; }
    }
    .ad-card-img img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
    }
    /* פרסומת מוכנה: התמונה כולה, בלי חיתוך — ממלאת את המשבצת אבסולוטית */
    .ad-card-img img.rm-thumb {
        position: absolute;
        inset: 0;
        object-fit: contain;
        background: #111827;
    }
    .rm-badge {
        position: absolute;
        right: 0.25rem;
        bottom: 0.25rem;
        padding: 0.1rem 0.4rem;
        border-radius: 0.25rem;
        background: rgba(0, 0, 0, 0.7);
        color: #fcd34d;
        font-size: 10px;
        font-weight: 700;
    }
    .no-img {
        display: flex;
        align-items: center;
        justify-content: center;
        height: 100%;
        min-height: 100px;
        color: #9ca3af;
        font-size: 0.75rem;
    }
    .ad-card-body {
        flex: 1;
        min-width: 0;
    }
    .ad-card-head {
        display: flex;
        align-items: center;
        gap: 0.75rem;
        margin-bottom: 0.25rem;
        flex-wrap: wrap;
    }
    .ad-card-head h2 {
        font-size: 1.1rem;
        font-weight: 900;
        color: #fff;
        margin: 0;
    }
    .status-pill {
        font-size: 0.7rem;
        font-weight: 900;
        padding: 0.15rem 0.6rem;
        border-radius: 999px;
    }
    .status-pill.pending {
        background: rgba(245, 158, 11, 0.15);
        border: 1px solid rgba(245, 158, 11, 0.4);
        color: #fcd34d;
    }
    .status-pill.approved {
        background: rgba(34, 197, 94, 0.15);
        border: 1px solid rgba(34, 197, 94, 0.4);
        color: #86efac;
    }
    .status-pill.rejected {
        background: rgba(239, 68, 68, 0.15);
        border: 1px solid rgba(239, 68, 68, 0.4);
        color: #fca5a5;
    }
    /* עדכון למודעה קיימת — נבדל מ"ממתינה" רגילה כדי שהמנהל יראה מיד
       שזו אותה מודעה בגרסה חדשה ולא בקשה שנייה של אותו מפרסם */
    .status-pill.update {
        background: rgba(59, 130, 246, 0.15);
        border: 1px solid rgba(59, 130, 246, 0.45);
        color: #bfdbfe;
    }
    .ad-update-note {
        margin: 0 0 0.5rem;
        font-size: 0.78rem;
        line-height: 1.4;
        color: #bfdbfe;
        background: rgba(59, 130, 246, 0.08);
        border: 1px solid rgba(59, 130, 246, 0.25);
        border-radius: 0.6rem;
        padding: 0.4rem 0.6rem;
    }
    .ad-sub {
        color: #d1d5db;
        font-size: 0.9rem;
        margin: 0 0 0.35rem;
    }
    .ad-hover {
        color: #9ca3af;
        font-size: 0.8rem;
        margin: 0 0 0.35rem;
    }
    .ad-meta {
        color: #9ca3af;
        font-size: 0.75rem;
        margin: 0 0 0.25rem;
    }
    .ad-meta a { color: #93c5fd; }
    .ad-reject-reason {
        color: #fca5a5;
        font-size: 0.8rem;
        font-weight: 700;
        margin: 0.25rem 0;
    }

    .ad-actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.5rem;
        margin-top: 0.75rem;
    }
    /* שורת המשבצת בטור + חצי החלפת מקום */
    .slot-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.5rem;
        margin-top: 0.75rem;
        padding-top: 0.6rem;
        border-top: 1px solid #2c3a55;
    }
    .slot-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 1.6rem;
        height: 1.6rem;
        border-radius: 0.5rem;
        background: #1e3a8a;
        border: 1px solid #60a5fa;
        color: #dbeafe;
        font-weight: 900;
        font-size: 0.8rem;
    }
    .slot-label {
        color: #b6c6ea;
        font-size: 0.75rem;
        font-weight: 700;
        margin-inline-end: auto;
    }
    /* בורר "⇄ העבר" — מקום מספרי ישיר בלוח, ליד חצי ההחלפה */
    .slot-jump-form {
        display: flex;
        gap: 0.4rem;
        align-items: center;
    }
    .a-btn:disabled {
        opacity: 0.35;
        cursor: not-allowed;
    }
    .a-btn {
        padding: 0.45rem 1rem;
        border-radius: 0.6rem;
        border: none;
        font-weight: 800;
        font-size: 0.8rem;
        cursor: pointer;
        font-family: inherit;
        text-decoration: none;
        transition: all 0.15s;
        display: inline-flex;
        align-items: center;
    }
    .a-btn.approve { background: #16a34a; color: #fff; }
    .a-btn.approve:hover { background: #22c55e; }

    /* האשפה — שורה קומפקטית לכל פרסומת */
    .trash-floor { margin-top: 1.5rem; }
    .trash-floor-head { display: flex; width: 100%; align-items: center; gap: 0.5rem; padding: 0.5rem 0.75rem; border-radius: 0.75rem; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.05); color: #fff; font-weight: 900; font-size: 0.95rem; cursor: pointer; text-align: right; }
    .trash-floor-head:hover { background: rgba(255,255,255,0.1); }
    .trash-floor-count { font-size: 0.75rem; padding: 0.1rem 0.5rem; border-radius: 999px; background: rgba(255,255,255,0.1); color: #d1d5db; }
    .trash-floor-arrow { margin-right: auto; color: #9ca3af; font-size: 0.75rem; }
    .trash-list { display: flex; flex-direction: column; gap: 0.4rem; margin-bottom: 1.5rem; }
    .trash-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        flex-wrap: wrap;
        padding: 0.5rem 0.75rem;
        border-radius: 0.75rem;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .trash-body { display: flex; flex-direction: column; gap: 0.2rem; min-width: 0; }
    .trash-title { font-size: 0.95rem; text-align: right; }
    .trash-meta { display: flex; align-items: center; gap: 0.4rem; font-size: 0.75rem; color: #9ca3af; }
    .trash-actions { display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap; }
    .trash-actions form { margin: 0; }
    .trash-preview-backdrop {
        position: fixed;
        inset: 0;
        z-index: 50;
        background: rgba(0, 0, 0, 0.7);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1rem;
        overflow-y: auto;
    }
    .trash-preview-dialog { display: flex; flex-direction: column; align-items: center; gap: 0.75rem; margin: auto 0; }
    .a-btn.reject { background: rgba(239, 68, 68, 0.85); color: #fff; }
    .a-btn.reject:hover { background: #ef4444; }
    .a-btn.ghost {
        background: rgba(255, 255, 255, 0.08);
        color: #d1d5db;
        border: 1px solid rgba(255, 255, 255, 0.15);
    }
    .a-btn.ghost:hover { color: #fff; }
    .approve-form,
    .reject-form {
        display: flex;
        gap: 0.4rem;
        align-items: center;
        flex-wrap: wrap;
    }
    .duration-label {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        font-size: 0.75rem;
        color: #9ca3af;
        font-weight: 700;
    }
    .duration-select {
        padding: 0.4rem 0.5rem;
        border-radius: 0.5rem;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.15);
        color: #fff;
        font-size: 0.75rem;
        font-weight: 700;
        font-family: inherit;
        cursor: pointer;
    }
    .reject-input {
        padding: 0.4rem 0.7rem;
        border-radius: 0.5rem;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #fff;
        font-size: 0.75rem;
        outline: none;
        font-family: inherit;
        width: 170px;
    }
    .reject-input:focus { border-color: rgba(239, 68, 68, 0.5); }

    /* --- חלון הקציבה (סופר-אדמין) --- */
    .qm-overlay {
        position: fixed; inset: 0; z-index: 60; background: rgba(0, 0, 0, 0.7);
        display: flex; align-items: center; justify-content: center;
        padding: 16px; overflow-y: auto;
    }
    .qm-dialog {
        width: 100%; max-width: 430px; margin: auto 0;
        background: #0f172a; border: 1px solid rgba(255, 255, 255, 0.15);
        border-radius: 16px; padding: 20px; color: #e5e7eb;
        box-shadow: 0 25px 50px rgba(0, 0, 0, 0.5);
    }
    .qm-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
    .qm-head h3 { margin: 0; font-size: 1rem; color: #fff; }
    .qm-facts {
        display: grid; grid-template-columns: auto 1fr; gap: 6px 12px;
        margin: 0 0 16px; font-size: 0.8rem;
    }
    .qm-facts dt { color: #94a3b8; font-weight: 700; }
    .qm-facts dd { margin: 0; }
    .qm-dim { color: #64748b; }
    .qm-paid { color: #6ee7b7; font-weight: 800; }
    .qm-unpaid { color: #fcd34d; font-weight: 800; }
    .qm-row { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; }
    .qm-note { margin: 12px 0 0; font-size: 0.7rem; color: #64748b; line-height: 1.5; }
</style>
