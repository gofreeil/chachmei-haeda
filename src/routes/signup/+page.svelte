<script lang="ts">
	import PasswordInput from '$lib/components/PasswordInput.svelte';
	import FormFeedback from '$lib/components/FormFeedback.svelte';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { strapiRegister, getCurrentUser, claimRegistrationOrigin, isNetworkError, StrapiError } from '$lib/strapi';
	import { formProblems, problemSummary, reportProblems, showFeedback } from '$lib/formFeedback';
	import GoogleSignInButton from '$lib/components/GoogleSignInButton.svelte';
	import { t, locale } from 'svelte-i18n';
	import { get } from 'svelte/store';

	let _loc = $state(get(locale));
	$effect(() => locale.subscribe((l) => (_loc = l)));
	const tFn = (k: string) => { void _loc; return get(t)(k) as string; };

	let username = $state('');
	let email = $state('');
	let password = $state('');
	let confirmPassword = $state('');
	let submitting = $state(false);
	// נרשמו בהצלחה והדף בדרך החוצה — הכפתור נשאר נעול כדי שלא יישלח פעמיים
	let done = $state(false);
	// המשוב ליד הכפתור: כותרת + שדות עם בעיה (הבדיקה שלנו), או הודעה (שרת/רשת/סיסמה)
	let fbTitle = $state('');
	let fbLines = $state<string[]>([]);
	let fbMsg = $state('');
	// האימייל/שם המשתמש כבר רשומים — מציגים פעולות (התחברות / שכחתי סיסמה)
	let taken = $state(false);
	// יעד החזרה (הבקשה שבגללה נשלחו להירשם) — כמו בדף ההתחברות
	let returnTo = $state('');

	onMount(async () => {
		try {
			const ret = new URLSearchParams(window.location.search).get('returnTo') ?? '';
			if (ret.startsWith('/') && !ret.startsWith('//') && ret !== '/profile') returnTo = ret;
		} catch {}
		const user = await getCurrentUser();
		if (user) goto(returnTo || '/profile');
	});

	function clearFeedback() {
		fbTitle = '';
		fbLines = [];
		fbMsg = '';
		taken = false;
	}

	/** הודעה בודדת ליד הכפתור: גוללים אליה, ואם צריך מתמקדים בשדה */
	async function say(msg: string, focusId?: string) {
		fbMsg = msg;
		await showFeedback('su-feedback');
		if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
	}

	async function handleSubmit(e: Event) {
		e.preventDefault();
		if (submitting || done) return;
		clearFeedback();
		// הבדיקה שלנו במקום בועת הדפדפן — בדפדפן-פנים של וואטסאפ/טלגרם הבועה לא מוצגת
		// והלחיצה נראית כאילו לא עשתה כלום. (קוראים לפני ה-await הראשון: currentTarget נעלם אחריו)
		const problems = formProblems(e.currentTarget as HTMLFormElement);
		if (problems.length) {
			({ title: fbTitle, lines: fbLines } = problemSummary(problems, tFn));
			await reportProblems(problems, 'su-feedback');
			return;
		}
		if (password.length < 6) return say(tFn('auth_err_password_short'), 'su-password');
		if (password !== confirmPassword) return say(tFn('auth_err_password_mismatch'), 'su-confirm');
		submitting = true;
		try {
			await strapiRegister({
				username: username.trim(),
				email: email.trim().toLowerCase(),
				password
			});
			await claimRegistrationOrigin();
			done = true;
			if (returnTo) {
				// הגיעו מבקשה: ניווט מלא עם welcome=new — מסך הפתיחה מציג
				// "השלמת את ההרשמה, כעת תועבר לבקשתך הראשונה" (ראו $lib/authIntent)
				const u = new URL(returnTo, window.location.origin);
				u.searchParams.set('welcome', 'new');
				window.location.href = `${u.pathname}${u.search}${u.hash}`;
			} else {
				goto('/profile');
			}
		} catch (err: any) {
			// מה שהוקלד נשאר בשדות (הם state של הדף) — מראים מה קרה ומה לעשות
			const msg = String(err?.message ?? '');
			const low = msg.toLowerCase();
			const status = err instanceof StrapiError ? err.status : 0;
			if (isNetworkError(err)) {
				await say(tFn('auth_err_network'));
			} else if (status === 429) {
				await say(tFn('auth_err_rate'));
			} else if (status >= 500) {
				await say(tFn('ff_server'));
			} else if (low.includes('taken') || low.includes('already')) {
				// Strapi עונה "Email or Username are already taken" לשניהם ביחד — לא ניחוש
				// "האימייל" לבד; נותנים פעולות: להתחבר, או לשחזר סיסמה
				taken = true;
				await say(tFn('auth_err_exists'));
			} else {
				await say(msg ? `${tFn('auth_err_register_failed')}: ${msg}` : tFn('auth_err_register_failed'));
			}
		} finally {
			// לעולם לא נתקע על "נרשם..." (אחרי הצלחה `done` ממשיך לנעול עד הניווט)
			submitting = false;
		}
	}

	const loginHref = $derived(
		`/login?email=${encodeURIComponent(email.trim())}${returnTo ? `&returnTo=${encodeURIComponent(returnTo)}` : ''}`
	);
	const forgotHref = $derived(`/forgot-password?email=${encodeURIComponent(email.trim())}`);
</script>

<svelte:head>
	<title>{tFn('auth_signup_page_title')}</title>
</svelte:head>

<section class="py-12 max-w-md mx-auto px-4">
	<div class="rounded-2xl border-2 border-blue-400/40 bg-gradient-to-br from-blue-900/30 to-purple-900/30 p-8 shadow-xl">
		<header class="text-center mb-6">
			<div class="text-5xl mb-3">✨</div>
			<h1 class="bg-gradient-to-r from-blue-300 to-purple-300 bg-clip-text text-3xl font-black text-transparent">
				{tFn('auth_signup_heading')}
			</h1>
			<p class="mt-2 text-gray-300 text-sm">{tFn('auth_signup_subtitle')}</p>
		</header>

		<div class="mb-5">
			<GoogleSignInButton returnTo={returnTo || '/profile'} label={tFn('auth_signup_google')} />
		</div>

		<div class="relative mb-5">
			<div class="absolute inset-0 flex items-center">
				<div class="w-full border-t border-white/15"></div>
			</div>
			<div class="relative flex justify-center text-xs">
				<span class="px-3 bg-blue-900/30 text-gray-400 font-bold">{tFn('auth_or_email')}</span>
			</div>
		</div>

		<!-- novalidate: הבדיקה והמשוב הם שלנו (formProblems + FormFeedback), לא בועת הדפדפן -->
		<form onsubmit={handleSubmit} novalidate class="space-y-4">
			<div>
				<label class="block text-sm font-bold text-blue-200 mb-1.5" for="su-username">{tFn('username_label')}</label>
				<input
					id="su-username"
					type="text"
					bind:value={username}
					required
					minlength="3"
					maxlength="60"
					autocomplete="username"
					placeholder={tFn('auth_username_placeholder')}
					class="w-full px-3 py-2.5 rounded-lg bg-black/40 border border-white/15 text-white placeholder-gray-500 focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-400"
					dir="ltr"
				/>
			</div>

			<div>
				<label class="block text-sm font-bold text-blue-200 mb-1.5" for="su-email">{tFn('email')}</label>
				<input
					id="su-email"
					type="email"
					bind:value={email}
					required
					maxlength="254"
					autocomplete="email"
					placeholder="you@example.com"
					class="w-full px-3 py-2.5 rounded-lg bg-black/40 border border-white/15 text-white placeholder-gray-500 focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-400"
					dir="ltr"
				/>
			</div>

			<div>
				<label class="block text-sm font-bold text-blue-200 mb-1.5" for="su-password">{tFn('password_label')}</label>
				<PasswordInput
					id="su-password"
					bind:value={password}
					required
					minlength={6}
					autocomplete="new-password"
					placeholder={tFn('password_min')}
					class="w-full px-3 py-2.5 rounded-lg bg-black/40 border border-white/15 text-white placeholder-gray-500 focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-400"
				/>
			</div>

			<div>
				<label class="block text-sm font-bold text-blue-200 mb-1.5" for="su-confirm">{tFn('confirm_password_label')}</label>
				<PasswordInput
					id="su-confirm"
					bind:value={confirmPassword}
					required
					autocomplete="new-password"
					placeholder={tFn('auth_confirm_placeholder')}
					class="w-full px-3 py-2.5 rounded-lg bg-black/40 border border-white/15 text-white placeholder-gray-500 focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-400"
				/>
			</div>

			<FormFeedback id="su-feedback" title={fbTitle} lines={fbLines} message={fbMsg}>
				{#if taken}
					<a href={loginHref}>{tFn('auth_act_login_email')}</a>
					<a href={forgotHref}>{tFn('auth_act_forgot')}</a>
				{/if}
			</FormFeedback>

			<button
				type="submit"
				disabled={submitting || done}
				class="w-full py-3 rounded-xl bg-gradient-to-r from-blue-500 to-purple-500 text-white font-black text-lg hover:opacity-90 transition-opacity disabled:opacity-60 disabled:cursor-not-allowed"
			>
				{submitting || done ? tFn('registering') : tFn('register_btn')}
			</button>
		</form>

		<p class="mt-6 text-center text-sm text-gray-400">
			{tFn('already_registered')}
			<a href={returnTo ? `/login?returnTo=${encodeURIComponent(returnTo)}` : '/login'} class="text-blue-300 hover:text-blue-200 underline font-bold">{tFn('login_here')}</a>
		</p>
		<p class="mt-3 text-center text-xs text-gray-500">
			{tFn('auth_same_account_prefix')}<a href="https://community-il.gofreeil.com" class="text-blue-300/80 underline">{tFn('profile_site_community')}</a>
		</p>
	</div>
</section>
