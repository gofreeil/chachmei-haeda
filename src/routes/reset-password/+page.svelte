<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { t, locale } from 'svelte-i18n';
	import { get } from 'svelte/store';
	import FormFeedback from '$lib/components/FormFeedback.svelte';
	import { enhanceErrorKey, formProblems, problemSummary, reportProblems, showFeedback } from '$lib/formFeedback';

	let _loc = $state(get(locale));
	$effect(() => locale.subscribe((l) => (_loc = l)));
	const tFn = (k: string) => { void _loc; return get(t)(k) as string; };

	let { data, form } = $props();

	let password = $state('');
	let confirm = $state('');
	let show = $state(false);
	let loading = $state(false);
	// משוב ליד הכפתור: שדה חסר/קצר/לא זהה (הבדיקה שלנו), או תקלת רשת/שרת. תשובת השרת עצמה ב-form.error
	let fbTitle = $state('');
	let fbLines = $state<string[]>([]);
	let clientMsg = $state('');

	// מד חוזק פשוט: אורך + גיוון. לא חוסם דבר (המינימום היחיד הוא 6 תווים) - רק מכוון לסיסמה טובה יותר.
	const strength = $derived.by(() => {
		if (!password) return 0;
		let s = 0;
		if (password.length >= 6) s++;
		if (password.length >= 10) s++;
		if (/[a-zא-ת]/i.test(password) && /\d/.test(password)) s++;
		if (/[^a-zA-Z0-9א-ת]/.test(password) || (/[A-Z]/.test(password) && /[a-z]/.test(password))) s++;
		return Math.min(s, 4);
	});
	const LABELS = ['', 'חלשה', 'סבירה', 'טובה', 'חזקה'];
	const BAR = ['bg-white/10', 'bg-red-500', 'bg-amber-500', 'bg-lime-500', 'bg-green-500'];
	const mismatch = $derived(confirm.length > 0 && password !== confirm);
	const invalidLink = $derived(!data.code || !!form?.expired);

	/**
	 * שליחה סלחנית: הכפתור תמיד פעיל — כפתור כבוי נראה כמו "לחצתי ולא קרה כלום". לחיצה על
	 * טופס חסר מסבירה מה חסר, ליד הכפתור (ובלי בועת הדפדפן, שלא מוצגת בדפדפן-פנים של
	 * וואטסאפ/טלגרם). הכפתור לעולם לא נתקע, ותקלה לא מוחקת מה שהוקלד.
	 */
	const submitHandler: SubmitFunction = async ({ formElement, cancel }) => {
		fbTitle = '';
		fbLines = [];
		clientMsg = '';
		const problems = formProblems(formElement);
		if (problems.length) {
			cancel();
			({ title: fbTitle, lines: fbLines } = problemSummary(problems, tFn));
			await reportProblems(problems, 'rp-feedback');
			return;
		}
		if (password !== confirm) {
			cancel();
			clientMsg = 'שתי הסיסמאות לא זהות. הקלידו אותה סיסמה בשני השדות.';
			await showFeedback('rp-feedback');
			(formElement.elements.namedItem('confirm') as HTMLInputElement | null)?.focus({ preventScroll: true });
			return;
		}
		loading = true;
		return async ({ result, update }) => {
			try {
				if (result.type === 'error') {
					clientMsg = tFn(enhanceErrorKey(result.error));
					await showFeedback('rp-feedback');
					return;
				}
				await update({ reset: false });
				if (result.type === 'failure') await showFeedback('rp-feedback');
			} finally {
				loading = false;
			}
		};
	};
</script>

<svelte:head>
	<title>בחירת סיסמה חדשה | חכמי העדה</title>
	<meta name="robots" content="noindex, follow" />
</svelte:head>

<div class="flex min-h-[70vh] items-center justify-center px-4 py-12" dir="rtl">
	<div class="w-full max-w-md rounded-3xl border border-white/10 bg-[#0f172a] p-8 text-right shadow-2xl">
		{#if invalidLink}
			<div class="mb-5 text-center">
				<div class="mb-3 text-5xl">⏳</div>
				<h1 class="text-2xl font-black text-white">הקישור כבר לא תקף</h1>
			</div>
			<p class="mb-6 text-center text-sm leading-relaxed text-gray-300">
				{form?.error || 'הקישור חסר או לא תקין.'}
				זה קורה כשנשלח מייל חדש אחריו, או שכבר השתמשתם בו. בקשת קישור חדש לוקחת חצי דקה.
			</p>
			<a href="/forgot-password" class="block w-full rounded-2xl bg-gradient-to-r from-blue-500 to-purple-500 hover:opacity-90 px-4 py-3.5 text-center font-bold text-white transition">
				שלחו לי קישור חדש
			</a>
			<p class="mt-5 text-center text-sm"><a href="/login" class="text-blue-300 hover:text-blue-200">← חזרה להתחברות</a></p>
		{:else}
			<div class="mb-6 text-center">
				<div class="mb-3 text-5xl">🔒</div>
				<h1 class="text-2xl font-black text-white">בחירת סיסמה חדשה</h1>
				<p class="mt-2 text-sm leading-relaxed text-gray-400">נשאר רק לבחור סיסמה — ומיד אחרי זה תהיו מחוברים.</p>
			</div>

			<form method="POST" novalidate class="space-y-4" use:enhance={submitHandler}>
				<input type="hidden" name="code" value={data.code} />

				<label class="block">
					<span class="mb-1.5 block text-sm text-gray-300">סיסמה חדשה</span>
					<span class="relative block">
						<!-- svelte-ignore a11y_autofocus -->
						<input
							type={show ? 'text' : 'password'}
							name="password"
							bind:value={password}
							autocomplete="new-password"
							minlength="6"
							placeholder="לפחות 6 תווים"
							autofocus
							required
							class="w-full rounded-xl border border-white/10 bg-[#1e293b] py-3 pr-4 pl-16 text-white placeholder-gray-500 focus:outline-none focus:border-blue-400"
						/>
						<button
							type="button"
							onclick={() => (show = !show)}
							aria-pressed={show}
							class="absolute top-1/2 left-2 -translate-y-1/2 rounded-lg bg-white/10 px-2.5 py-1 text-xs text-gray-200 hover:bg-white/20"
						>
							{show ? 'הסתר' : 'הצג'}
						</button>
					</span>
				</label>

				{#if password}
					<div class="-mt-1 flex items-center gap-3" aria-live="polite">
						<div class="flex flex-1 gap-1">
							{#each [1, 2, 3, 4] as n}
								<i class="h-1.5 flex-1 rounded-full transition-colors {strength >= n ? BAR[strength] : 'bg-white/10'}"></i>
							{/each}
						</div>
						<span class="min-w-12 text-xs text-gray-400">{LABELS[strength]}</span>
					</div>
				{/if}

				<label class="block">
					<span class="mb-1.5 block text-sm text-gray-300">הקלידו שוב לאימות</span>
					<input
						type={show ? 'text' : 'password'}
						name="confirm"
						bind:value={confirm}
						autocomplete="new-password"
						placeholder="אותה סיסמה"
						required
						class="w-full rounded-xl border border-white/10 bg-[#1e293b] px-4 py-3 text-white placeholder-gray-500 focus:outline-none focus:border-blue-400"
					/>
				</label>
				{#if mismatch}<p role="alert" class="-mt-2 text-sm text-red-400">הסיסמאות עדיין לא זהות</p>{/if}

				<FormFeedback id="rp-feedback" title={fbTitle} lines={fbLines} message={clientMsg || form?.error || ''} />

				<button
					type="submit"
					disabled={loading}
					class="w-full rounded-2xl bg-gradient-to-r from-blue-500 to-purple-500 hover:opacity-90 px-4 py-3.5 font-bold text-white transition disabled:cursor-wait disabled:opacity-60"
				>
					{loading ? 'שומר…' : 'שמירת הסיסמה והתחברות'}
				</button>
			</form>
		{/if}
	</div>
</div>
