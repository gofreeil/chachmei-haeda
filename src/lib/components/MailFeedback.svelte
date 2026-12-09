<script lang="ts">
	// משוב לטופס ששולח בדוא"ל דרך mailto:. אחרי הלחיצה אי אפשר לדעת אם תוכנת המייל נפתחה
	// (אין תוכנת מייל, דפדפן-פנים של וואטסאפ/טלגרם, הודעה ארוכה מדי ל-mailto), ולכן התיבה
	// תמיד מופיעה ליד הכפתור עם דרך חלופית: העתקת ההודעה, פתיחה ב-Gmail, או הכתובת עצמה.
	// בלי mail ובלי בעיות — לא מוצגת.
	import FormFeedback from './FormFeedback.svelte';

	let {
		id,
		title = '',
		lines = [],
		mail = null,
		to,
		tooLong = false,
		tr
	}: {
		id: string;
		/** בעיות בטופס (חסר למלא): כותרת + שורות */
		title?: string;
		lines?: string[];
		/** ההודעה שנשלחה לפתיחה בתוכנת המייל */
		mail?: { subject: string; body: string } | null;
		to: string;
		/** ההודעה ארוכה מכדי ש-mailto ייפתח בוודאות — לא ניסינו לפתוח */
		tooLong?: boolean;
		tr: (key: string) => string;
	} = $props();

	let copied = $state(false);
	let copyFailed = $state(false);

	const fullText = $derived(mail ? `${mail.subject}\n\n${mail.body}` : '');
	const gmailHref = $derived(
		mail
			? `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body)}`
			: ''
	);

	// הודעה חדשה — מתחילים מחדש את מצב ההעתקה
	$effect(() => {
		void mail;
		copied = false;
		copyFailed = false;
	});

	async function copy() {
		copyFailed = false;
		try {
			// בחלק מדפדפני-הפנים ההבטחה לא נפתרת ולא נדחית — בלי תקרת זמן הלחיצה "לא עושה כלום"
			await Promise.race([
				navigator.clipboard.writeText(fullText),
				new Promise<never>((_, reject) => setTimeout(() => reject(new Error('clipboard timeout')), 1500))
			]);
		} catch {
			// דפדפני-פנים בלי הרשאת לוח: ניסיון ישן, ואם גם הוא נכשל — תיבת טקסט להעתקה ידנית
			const ta = document.createElement('textarea');
			ta.value = fullText;
			ta.style.cssText = 'position:fixed;opacity:0;';
			document.body.appendChild(ta);
			ta.select();
			let ok = false;
			try {
				ok = document.execCommand('copy');
			} catch {
				ok = false;
			}
			ta.remove();
			if (!ok) {
				copyFailed = true;
				return;
			}
		}
		copied = true;
		setTimeout(() => (copied = false), 2500);
	}
</script>

<FormFeedback
	{id}
	kind={mail ? 'info' : 'error'}
	{title}
	{lines}
	message={mail ? (tooLong ? tr('activity_mail_too_long') : tr('activity_mail_opened')) : ''}
>
	{#if mail}
		<button type="button" class="ff-link" onclick={copy}>{copied ? tr('activity_mail_copied') : tr('activity_mail_copy')}</button>
		<a href={gmailHref} target="_blank" rel="noopener noreferrer">{tr('activity_mail_gmail')}</a>
		<span dir="ltr" class="select-all">{to}</span>
		{#if copyFailed}
			<span class="basis-full">{tr('activity_mail_copy_manual')}</span>
			<textarea
				readonly
				dir="auto"
				rows="5"
				value={fullText}
				onfocus={(e) => e.currentTarget.select()}
				class="basis-full w-full rounded-lg border border-amber-400 bg-white px-2 py-1.5 text-xs font-normal text-gray-900"
			></textarea>
		{/if}
	{/if}
</FormFeedback>
