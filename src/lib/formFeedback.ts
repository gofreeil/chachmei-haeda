// ============================================================
// עזרי משוב לטפסים סלחניים (דפדפן בלבד).
//
// הכלל: המשתמש חייב לראות מה קרה, ליד הכפתור שלחץ עליו. בועת האימות של
// הדפדפן (`required`, `type=email`) לא מוצגת בדפדפני-פנים של וואטסאפ וטלגרם —
// שם נפתחים רוב הקישורים שלנו — והלחיצה נראית כאילו לא עשתה כלום. לכן:
//   • `novalidate` על הטופס, והבדיקה שלנו (formProblems) במקום הבועה;
//   • המשוב נכתב ליד הכפתור, והעמוד גולל אליו (showFeedback);
//   • חסר רק אישור תנאים — גוללים אליו ומהבהבים אותו (flashConsent).
// ============================================================

import { tick } from 'svelte';

export type ProblemKind = 'missing' | 'format' | 'short' | 'other';

export interface FormProblem {
	el: HTMLElement;
	/** שם קצר לשדה, להודעה ("שם מלא", "אימייל") */
	label: string;
	kind: ProblemKind;
}

/** שם קצר לשדה: data-label → aria-label → <label for> → label עוטף → placeholder → name */
export function fieldLabel(el: HTMLElement): string {
	const clean = (s: string | null | undefined) =>
		(s ?? '')
			.replace(/\s+/g, ' ')
			.replace(/[\s*:：]+$/g, '')
			.replace(/^[\s*]+/g, '')
			.trim()
			.slice(0, 40);

	const direct = clean(el.dataset.label) || clean(el.getAttribute('aria-label'));
	if (direct) return direct;

	const id = el.getAttribute('id');
	if (id) {
		const forLabel = document.querySelector(`label[for="${CSS.escape(id)}"]`);
		if (forLabel) {
			const t = labelText(forLabel);
			if (t) return t;
		}
	}
	const wrap = el.closest('label');
	if (wrap) {
		const t = labelText(wrap);
		if (t) return t;
	}
	return clean((el as HTMLInputElement).placeholder) || clean(el.getAttribute('name')) || 'שדה חובה';

	function labelText(label: Element): string {
		const copy = label.cloneNode(true) as HTMLElement;
		copy.querySelectorAll('input, select, textarea, button, svg, [role="dialog"]').forEach((n) => n.remove());
		return clean(copy.textContent);
	}
}

function kindOf(el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): ProblemKind {
	const v = el.validity;
	if (v.valueMissing) return 'missing';
	if (v.typeMismatch || v.patternMismatch) return 'format';
	if (v.tooShort || v.rangeUnderflow) return 'short';
	return 'other';
}

const TEXTISH =
	'input:not([type]), input[type="text"], input[type="email"], input[type="tel"], input[type="url"], input[type="password"], input[type="search"], textarea';

/** מתחת ל-minlength — גם כשהדפדפן לא מסמן: ערך ממילוי אוטומטי / שנקבע בקוד לא נחשב לו "עריכת משתמש" */
function tooShortNow(el: HTMLElement): boolean {
	const f = el as HTMLInputElement | HTMLTextAreaElement;
	return !f.disabled && !f.readOnly && f.minLength > 0 && f.value.length > 0 && f.value.length < f.minLength;
}

/**
 * השדות שלא עוברים את בדיקת הדפדפן (required / type / minlength), לפי סדר המסמך.
 * נבדקים רק שדות (`:invalid` לבד תופס גם form ו-fieldset).
 */
export function formProblems(form: HTMLFormElement | null | undefined): FormProblem[] {
	if (!form) return [];
	const out: FormProblem[] = [];
	for (const el of form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
		'input, select, textarea'
	)) {
		const short = el.matches(TEXTISH) && tooShortNow(el);
		if (!short && !el.matches(':invalid')) continue;
		out.push({ el, label: fieldLabel(el), kind: short ? 'short' : kindOf(el) });
	}
	return out;
}

/**
 * שורות להצגה: "חסר" = שם השדה בלבד; בעיה אחרת = שם השדה + הסיבה.
 * @param reason סיבה מתורגמת לכל סוג בעיה (format / short / other)
 */
export function problemLines(ps: FormProblem[], reason: (k: Exclude<ProblemKind, 'missing'>) => string): string[] {
	const out: string[] = [];
	for (const p of ps) {
		const line = p.kind === 'missing' ? p.label : `${p.label} — ${reason(p.kind)}`;
		if (!out.includes(line)) out.push(line);
	}
	return out;
}

/**
 * כותרת + שורות לתיבת המשוב. המפתחות (ff_missing, ff_fix, ff_reason_*) מגיעים
 * מ-i18n — `tr` הוא פונקציית התרגום של הדף.
 */
export function problemSummary(ps: FormProblem[], tr: (key: string) => string): { title: string; lines: string[] } {
	return {
		title: ps.every((p) => p.kind === 'missing') ? tr('ff_missing') : tr('ff_fix'),
		lines: problemLines(ps, (k) => tr(`ff_reason_${k}`))
	};
}

/**
 * מפתח i18n להודעה כשתוצאת use:enhance היא `error` (השרת קרס, או שאין רשת). במצב כזה
 * לא קוראים ל-update(): הוא מציג עמוד שגיאה במקום הטופס, והמשתמש מאבד מה שהקליד.
 */
export function enhanceErrorKey(error: unknown): 'ff_net' | 'ff_server' {
	const raw = error instanceof Error ? error.message : ((error as { message?: unknown } | null)?.message ?? error);
	const msg = String(raw ?? '').toLowerCase();
	return /failed to fetch|networkerror|load failed|network request failed/.test(msg) ? 'ff_net' : 'ff_server';
}

/** מתמקד בשדה הראשון הגלוי עם בעיה, בלי לגלול (הגלילה היא למשוב) */
export function focusFirst(ps: FormProblem[]): void {
	for (const p of ps) {
		// שדה נסתר (למשל ה-required הנסתר של בורר התאריך) — מתמקדים בכפתור הסמוך
		const target =
			p.el.offsetParent === null || p.el.tabIndex < 0 || p.el.getAttribute('aria-hidden') === 'true'
				? (p.el.closest('label, div')?.querySelector<HTMLElement>('button, input:not([aria-hidden])') ?? null)
				: p.el;
		if (target) {
			target.focus({ preventScroll: true });
			return;
		}
	}
}

/** גולל לתיבת המשוב שליד הכפתור (אחרי שהיא נכנסה ל-DOM) */
export async function showFeedback(id: string): Promise<void> {
	await tick();
	document.getElementById(id)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

/** הבהוב כתום סביב אלמנט — כמה פעמים, ואז חוזר לרגיל */
export function flashEl(el: Element | null | undefined, ms = 3200): void {
	if (!el) return;
	el.classList.remove('forgiving-flash');
	void (el as HTMLElement).offsetWidth; // מאפס את האנימציה אם כבר רצה
	el.classList.add('forgiving-flash');
	setTimeout(() => el.classList.remove('forgiving-flash'), ms);
}

/** חסר רק אישור תנאים: גוללים אליו ומהבהבים, כדי שהמשתמש יסמן */
export async function flashConsent(el: HTMLElement | null | undefined): Promise<void> {
	if (!el) return;
	const row = el.closest('label') ?? el;
	await tick();
	row.scrollIntoView({ block: 'center', behavior: 'smooth' });
	flashEl(row);
}

/** כל הבעיות הן תיבות סימון בלבד (אישור תנאים/הסכמה) */
export function onlyCheckboxes(ps: FormProblem[]): boolean {
	return ps.length > 0 && ps.every((p) => p.el instanceof HTMLInputElement && p.el.type === 'checkbox');
}

/**
 * הצגת תוצאת בדיקה אחידה: מתמקדים, ואם חסר רק אישור — מהבהבים אותו; אחרת
 * גוללים למשוב. מחזיר true כשיש בעיות (הקורא עוצר את השליחה).
 */
export async function reportProblems(ps: FormProblem[], feedbackId: string): Promise<boolean> {
	if (!ps.length) return false;
	if (onlyCheckboxes(ps)) {
		await showFeedback(feedbackId);
		await flashConsent(ps[0].el);
		return true;
	}
	await showFeedback(feedbackId);
	focusFirst(ps.filter((p) => !(p.el instanceof HTMLInputElement && p.el.type === 'checkbox')));
	return true;
}
