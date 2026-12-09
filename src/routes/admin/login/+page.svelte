<script lang="ts">
	import PasswordInput from '$lib/components/PasswordInput.svelte';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { strapiLogin, getCurrentUser, isChachmeiAdmin, isNetworkError, StrapiError } from '$lib/strapi';
	import GoogleSignInButton from '$lib/components/GoogleSignInButton.svelte';
	import FormFeedback from '$lib/components/FormFeedback.svelte';
	import { formProblems, problemSummary, reportProblems, showFeedback } from '$lib/formFeedback';
	import { t } from 'svelte-i18n';
	import { get } from 'svelte/store';

	const tr = (k: string) => get(t)(k) as string;

	let identifier = $state('');
	let password = $state('');
	let submitting = $state(false);
	let errorMsg = $state('');
	let fbTitle = $state('');
	let fbLines = $state<string[]>([]);

	/** למה ההתחברות נכשלה — לפי הסיבה בפועל, בעברית, ולא טקסט טכני של הדפדפן */
	function loginErrorMessage(err: unknown): string {
		if (isNetworkError(err)) return tr('ff_net');
		if (err instanceof StrapiError) {
			if (err.status === 429) return 'יותר מדי ניסיונות התחברות — המתינו כמה דקות ונסו שוב';
			if (err.status >= 500) return tr('ff_server');
			if (err.status === 400 || err.status === 401) return 'שם משתמש או סיסמה לא תקפים — בדקו את האיות, או התחברו עם Google';
		}
		const msg = (err as { message?: string } | null)?.message ?? '';
		return msg.includes('Invalid') ? 'שם משתמש או סיסמה לא תקפים' : msg || 'שגיאת התחברות';
	}

	onMount(async () => {
		const user = await getCurrentUser();
		if (user && isChachmeiAdmin(user)) {
			goto('/admin');
		}
	});

	async function handleLogin(e: SubmitEvent) {
		e.preventDefault();
		if (submitting) return;
		errorMsg = '';
		fbTitle = '';
		fbLines = [];
		// novalidate: הבדיקה והמשוב שלנו, כי בועת ה-required של הדפדפן לא מוצגת בדפדפני-פנים
		const problems = formProblems(e.currentTarget as HTMLFormElement);
		if (problems.length) {
			const s = problemSummary(problems, tr);
			fbTitle = s.title;
			fbLines = s.lines;
			await reportProblems(problems, 'al-feedback');
			return;
		}
		submitting = true;
		try {
			const { user } = await strapiLogin(identifier.trim(), password);
			if (!isChachmeiAdmin(user)) {
				// אם ה-/users/me לא מחזיר role בלי populate - ננסה לטעון מחדש עם populate
				const me = await getCurrentUser();
				if (!isChachmeiAdmin(me)) {
					errorMsg = 'אין לך הרשאת ניהול לאתר. פנה למנהל המערכת.';
					submitting = false;
					await showFeedback('al-feedback');
					return;
				}
			}
			goto('/admin');
		} catch (err) {
			// מה שהוקלד נשאר בטופס
			errorMsg = loginErrorMessage(err);
			submitting = false;
			await showFeedback('al-feedback');
		}
	}
</script>

<svelte:head>
	<title>כניסת מנהל - חכמי העדה</title>
</svelte:head>

<section class="py-16 max-w-md mx-auto px-4">
	<div class="rounded-2xl border-2 border-purple-500/40 bg-gradient-to-br from-purple-900/30 to-blue-900/30 p-8 shadow-[0_0_40px_rgba(168,85,247,0.15)]">
		<header class="text-center mb-6">
			<div class="text-5xl mb-3">🔐</div>
			<h1 class="bg-gradient-to-r from-purple-300 to-blue-300 bg-clip-text text-2xl md:text-3xl font-black text-transparent">
				כניסה לפאנל הניהול
			</h1>
			<p class="mt-2 text-gray-300 text-sm">למורשים בלבד · אתר חכמי העדה</p>
		</header>

		<div class="mb-5">
			<GoogleSignInButton returnTo="/admin" />
		</div>

		<div class="relative mb-5">
			<div class="absolute inset-0 flex items-center">
				<div class="w-full border-t border-white/15"></div>
			</div>
			<div class="relative flex justify-center text-xs">
				<span class="px-3 bg-purple-900/30 text-gray-400 font-bold">או עם דוא"ל וסיסמה</span>
			</div>
		</div>

		<form onsubmit={handleLogin} novalidate class="space-y-4">
			<div>
				<label class="block text-sm font-bold text-purple-200 mb-1.5" for="ident">דוא"ל / שם משתמש</label>
				<input
					id="ident"
					type="text"
					bind:value={identifier}
					required
					maxlength="254"
					autocomplete="username"
					placeholder="admin@example.com"
					class="w-full px-3 py-2.5 rounded-lg bg-black/40 border border-white/15 text-white placeholder-gray-500 focus:border-purple-400 focus:outline-none focus:ring-1 focus:ring-purple-400"
					dir="ltr"
				/>
			</div>

			<div>
				<label class="block text-sm font-bold text-purple-200 mb-1.5" for="pw">סיסמה</label>
				<PasswordInput
					id="pw"
					bind:value={password}
					required
					autocomplete="current-password"
					placeholder="••••••••"
					class="w-full px-3 py-2.5 rounded-lg bg-black/40 border border-white/15 text-white placeholder-gray-500 focus:border-purple-400 focus:outline-none focus:ring-1 focus:ring-purple-400"
				/>
			</div>

			<FormFeedback id="al-feedback" title={fbTitle} lines={fbLines} message={errorMsg} />

			<button
				type="submit"
				disabled={submitting}
				class="w-full py-3 rounded-xl bg-gradient-to-r from-purple-500 to-blue-500 text-white font-black text-lg hover:opacity-90 transition-opacity disabled:opacity-60 disabled:cursor-not-allowed"
			>
				{submitting ? 'מתחבר...' : 'כניסה'}
			</button>
		</form>

		<p class="mt-6 text-center text-xs text-gray-500">
			אין לך חשבון? <a href="/signup" class="text-blue-300 hover:text-blue-200 underline font-bold">הירשם כאן</a>
			<br />הרשאות ניהול מוקצות על ידי מנהל המערכת.
			<br />אם איבדת גישה - <a href="/" class="text-blue-300 underline">חזרה לדף הבית</a>
		</p>
	</div>
</section>
