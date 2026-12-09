<script lang="ts">
	import Seo from '$lib/components/Seo.svelte';
	import HeichalHeader from '$lib/components/HeichalHeader.svelte';
	import FancyHeading from '$lib/components/FancyHeading.svelte';
	import PageTextEditor from '$lib/components/PageTextEditor.svelte';
	import { addSignatory } from '$lib/services/charter-service';
	import { getCurrentUser, isNetworkError, StrapiError } from '$lib/strapi';
	import FormFeedback from '$lib/components/FormFeedback.svelte';
	import { flashEl, showFeedback } from '$lib/formFeedback';
	import { t, locale } from 'svelte-i18n';
	import { get } from 'svelte/store';
	import { fade, scale } from 'svelte/transition';
	import { goto, afterNavigate } from '$app/navigation';
	import { onMount, tick } from 'svelte';
	import HebrewDateInput from '$lib/components/HebrewDateInput.svelte';

	let _loc = $state(get(locale));
	$effect(() => locale.subscribe(l => (_loc = l)));
	const tFn = (k: string) => { void _loc; return get(t)(k) as string; };
	// כיוון בלוק האמנה: עברית/פשטו = RTL, שאר השפות (כולל גרמנית) = LTR — כמו בדף /about
	const textDir = $derived(_loc && !['he', 'ps'].includes(_loc.slice(0, 2)) ? 'ltr' : 'rtl');

	// w/h = המידות האמיתיות של קובצי ה-WebP (800x450; האחרון 800x533) — כדי שהדפדפן ישמור מקום לפני הטעינה
	const mitzvotKeys: { n: string; title: string; body: string; img: string; w?: number; h?: number; nodot?: boolean }[] = [
		{ n: 'eth_code_mitzvah_1_n', title: 'eth_code_mitzvah_1_title', body: 'eth_code_mitzvah_1_body', img: '/images/ethical-code/mitzvah-1.webp' },
		{ n: 'eth_code_mitzvah_2_n', title: 'eth_code_mitzvah_5_title', body: 'eth_code_mitzvah_5_body', img: '/images/ethical-code/mitzvah-2.webp' },
		{ n: 'eth_code_mitzvah_3_n', title: 'eth_code_mitzvah_3_title', body: 'eth_code_mitzvah_3_body', img: '/images/ethical-code/mitzvah-3.webp' },
		{ n: 'eth_code_mitzvah_4_n', title: 'eth_code_mitzvah_4_title', body: 'eth_code_mitzvah_4_body', img: '/images/ethical-code/mitzvah-4.webp' },
		{ n: 'eth_code_mitzvah_5_n', title: 'eth_code_mitzvah_2_title', body: 'eth_code_mitzvah_2_body', img: '/images/ethical-code/mitzvah-5.webp' },
		{ n: 'eth_code_mitzvah_6_n', title: 'eth_code_mitzvah_6_title', body: 'eth_code_mitzvah_6_body', img: '/images/ethical-code/mitzvah-6.webp' },
		{ n: 'eth_code_mitzvah_7_n', title: 'eth_code_mitzvah_7_title', body: 'eth_code_mitzvah_7_body', img: '/images/ethical-code/mitzvah-7.webp' },
		{ n: 'eth_code_mitzvah_8_n', title: 'eth_code_mitzvah_8_title', body: 'eth_code_mitzvah_8_body', img: '/images/ethical-code/mitzvah-8.webp', w: 800, h: 533, nodot: true }
	];

	let name = $state('');
	let businessName = $state('');
	let role = $state('');
	let city = $state('');
	let email = $state('');
	let phone = $state('');
	let birthDate = $state('');
	let idNumber = $state('');
	let accepted = $state(false);
	let notice = $state('');
	let showCelebration = $state(false);
	let submitting = $state(false);
	let prefilled = $state(false);

	// מזהה משתמש מחובר (SSO/Strapi) וממלא אוטומטית את הפרטים הידועים מרשימת המשתמשים המאוחדת
	onMount(async () => {
		try {
			const u = await getCurrentUser();
			if (!u) return;
			const isAutoUsername = /^(google|facebook|github)_\d+$/.test(u.username || '');
			const friendlyName =
				u.nickname?.trim() ||
				(isAutoUsername ? (u.email?.split('@')[0] ?? '') : (u.username ?? ''));
			// ממלאים רק שדות ריקים כדי לא לדרוס קלט ידני של המשתמש
			if (!name.trim() && friendlyName) name = friendlyName;
			if (!businessName.trim() && u.business) businessName = u.business;
			if (!city.trim() && u.city) city = u.city;
			if (!email.trim() && u.email) email = u.email;
			if (!phone.trim() && u.phone) phone = u.phone;
			// input type=date דורש yyyy-mm-dd; ממלאים רק אם התבנית תואמת
			if (!birthDate && u.birth_date && /^\d{4}-\d{2}-\d{2}$/.test(u.birth_date)) {
				birthDate = u.birth_date;
			}
			prefilled = !!(name || businessName || city || email || phone);
		} catch {
			/* אורח / לא מחובר - הטופס נשאר ריק */
		}
	});

	/** למה השמירה נכשלה — לפי הסיבה בפועל, ולא תמיד "שגיאה בשמירה" */
	function saveFailedMessage(e: unknown): string {
		if (isNetworkError(e)) return tFn('ff_net');
		if (e instanceof StrapiError && e.status >= 500) return tFn('ff_server');
		const base = tFn('charter_join_save_failed') || 'שגיאה בשמירה. אנא נסו שוב.';
		return e instanceof StrapiError && e.serverMessage ? `${base} (${e.serverMessage})` : base;
	}

	async function onConsentChange() {
		if (!accepted || submitting) return;
		notice = '';
		if (!name.trim()) {
			// הסימון הוא הכפתור: מסבירים ליד תיבת האישור, ומובילים את העין לשדה שחסר
			notice = tFn('charter_join_validation_name_required');
			accepted = false;
			await showFeedback('join-feedback');
			const nameEl = document.getElementById('join-name');
			nameEl?.focus({ preventScroll: true });
			flashEl(nameEl);
			return;
		}
		submitting = true;
		try {
			await addSignatory({
				name,
				businessName,
				role,
				city,
				email,
				phone,
				birthDate,
				idNumber,
				acceptedTerms: true
			});
		} catch (e) {
			// מה שהוקלד נשאר בטופס; התיבה מתבטלת כדי שאפשר יהיה לסמן שוב
			notice = saveFailedMessage(e);
			submitting = false;
			accepted = false;
			await showFeedback('join-feedback');
			return;
		}
		setTimeout(() => { showCelebration = true; }, 700);
		// נפתח מאתר אחות (?return=...) - סוגרים את החלון וחוזרים לכרטיס שם
		const fromSister = new URLSearchParams(window.location.search).has('return');
		setTimeout(() => {
			if (fromSister) { window.close(); setTimeout(() => goto('/charter-index'), 600); }
			else goto('/charter-index');
		}, fromSister ? 2500 : 4200);
	}

	afterNavigate(async () => {
		if (window.location.hash !== '#join') return;
		await tick();
		const scrollToJoin = () => {
			const el = document.getElementById('join');
			if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
		};
		scrollToJoin();
		setTimeout(scrollToJoin, 300);
		setTimeout(scrollToJoin, 900);
	});
</script>

<Seo
	title={tFn('eth_code_page_title')}
	description="הקוד האתי העולמי UECC — אמנת יושר, אחריות וכיבוד הזולת לאנשים, לעסקים ולארגונים. קריאת הקוד המלא וחתימה מקוונת עליו."
	path="/heichal-hamaaseh/ethical-code"
	keywords="קוד אתי עולמי, UECC, אמנת יושר, אתיקה עסקית, חתימה על הקוד"
/>

<article class="prose-rtl max-w-none py-8 px-2 md:px-4">
	<HeichalHeader subtitle={tFn('eth_code_header_subtitle')} />

	<section class="space-y-3 text-gray-200 leading-snug text-xs md:text-sm">
		<p>
			<strong class="text-blue-300">UECC</strong> – {tFn('eth_code_intro_p1')}
		</p>

		<p>
			{tFn('eth_code_intro_p2')}
		</p>

		<p>
			{tFn('eth_code_intro_p3')}
		</p>

		<blockquote class="italic text-gray-300">
			{tFn('eth_code_quote_avraham')}
		</blockquote>

		<p>{tFn('eth_code_yirah_lesson')}</p>

		<p>{tFn('eth_code_hakarat_hatov')}</p>

		<p>{tFn('eth_code_hachnasat_orchim')}</p>

		<h2 class="text-base md:text-lg font-bold text-yellow-300 mt-6">{tFn('eth_code_h2_central')}</h2>

		<blockquote class="italic text-gray-300">
			{tFn('eth_code_quote_devarim')}
		</blockquote>

		<p>
			<strong class="text-yellow-300">"{tFn('eth_code_hayashar_word')}"</strong> {tFn('eth_code_hayashar_body')}
		</p>

		<p>
			<strong class="text-yellow-300">"{tFn('eth_code_hatov_word')}"</strong> {tFn('eth_code_hatov_body')}
		</p>

		<div class="mt-8 mb-5 ms-0 me-auto h-0.5 w-48 md:w-64 bg-gradient-to-l from-amber-700/60 to-transparent" aria-hidden="true"></div>

		<p>
			{tFn('eth_code_derech_eretz_p1')} <strong class="text-blue-300">UECC</strong> {tFn('eth_code_derech_eretz_p2')}
		</p>

		<p>
			{tFn('eth_code_aspiration_p1')} <strong class="text-blue-300">UECC</strong> {tFn('eth_code_aspiration_p2')}
		</p>

		<h3 class="text-sm md:text-base font-bold text-blue-300 mt-6">{tFn('eth_code_h3_who_accepts')}</h3>
		<ul class="list-disc pr-6 space-y-2">
			<li>{tFn('eth_code_accepts_li_1')}</li>
			<li>{tFn('eth_code_accepts_li_2')}</li>
			<li>{tFn('eth_code_accepts_li_3')}</li>
			<li>{tFn('eth_code_accepts_li_4')}</li>
			<li>{tFn('eth_code_accepts_li_5')}</li>
		</ul>

		<h2 class="text-base md:text-lg font-bold text-yellow-300 mt-8">{tFn('eth_code_h2_seven_mitzvot')}</h2>

		<p>
			{tFn('eth_code_seven_mitzvot_intro')}
		</p>

		<p class="font-bold text-red-300">
			{tFn('eth_code_three_capital_note')}
		</p>

		<p class="text-xs text-gray-400 mt-4 mb-1">{tFn('eth_code_gemara_citation')}</p>
		<p class="italic text-gray-200 text-xs md:text-sm leading-snug">
			{tFn('eth_code_gemara_text')}
		</p>

		<div class="space-y-4 mt-6">
			{#each mitzvotKeys as m}
				<div class="rounded-xl border border-blue-500/20 bg-blue-900/10 p-3 md:p-4 flex flex-col md:flex-row md:items-center gap-3 md:gap-6">
					<div class="flex-1 min-w-0">
						<h4 class="text-sm md:text-base font-bold text-blue-300">
							<span class="text-base text-yellow-400 ml-2">{tFn(m.n)}{m.nodot ? '' : '.'}</span>{tFn(m.title)}
						</h4>
						<p class="mt-1.5 text-gray-300 leading-snug text-xs md:text-sm">{tFn(m.body)}</p>
					</div>
					<img src={m.img} alt={tFn(m.title)} width={m.w ?? 800} height={m.h ?? 450} loading="lazy" decoding="async" class="w-full md:w-44 lg:w-52 h-auto max-h-36 object-contain rounded-lg flex-shrink-0" />
				</div>
			{/each}
		</div>

		<p class="text-center text-sm md:text-base text-yellow-200 mt-6 font-bold">
			{tFn('eth_code_geulah_closing')}
		</p>
	</section>

	<footer class="mt-8 border-t border-white/10 pt-4 text-center">
		<p class="text-gray-400 text-xs md:text-sm">
			{tFn('eth_code_sources_footer')}
		</p>
	</footer>

	<PageTextEditor prefixes={['eth_code_', 'charter_text_', 'charter_join_']} />

	<section id="join" class="mt-10">
		<header class="text-center mb-6">
			<FancyHeading>
				<h2 class="bg-gradient-to-r from-blue-400 to-purple-400 bg-clip-text text-3xl md:text-4xl font-black text-transparent inline-block pb-1">
					{tFn('charter_join_heading')}
				</h2>
			</FancyHeading>
			<p class="mt-3 text-gray-300 max-w-2xl mx-auto text-sm md:text-base">
				{tFn('charter_join_intro')}
			</p>
		</header>

		<div class="rounded-t-2xl border-2 border-b-0 border-amber-700/40 bg-amber-50/70 p-5 md:p-7 shadow-sm">
			<h3 class="text-lg md:text-xl font-bold text-amber-900 mb-4 text-center">{tFn('charter_text_title')}</h3>
			<div class="text-sm md:text-base text-gray-900 leading-relaxed text-start whitespace-pre-line" dir={textDir}>{tFn('charter_text_full')}</div>

			<div class="mt-5 pt-4 border-t border-amber-700/30 text-sm md:text-base text-gray-900 leading-relaxed text-start" dir={textDir}>
				<h4 class="font-bold text-amber-900 mb-2">{tFn('eth_code_removal_title')}</h4>
				<ol class="list-decimal ps-6 space-y-1">
					<li>{tFn('eth_code_removal_1')}</li>
					<li>{tFn('eth_code_removal_2')}</li>
					<li>{tFn('eth_code_removal_3')}</li>
				</ol>
				<p class="mt-3">
					{tFn('eth_code_removal_consequence_prefix')}<a href="/charter-index" class="underline text-amber-900 hover:text-amber-700">{tFn('eth_code_removal_link')}</a>.
				</p>
			</div>
		</div>

		<form onsubmit={(e) => e.preventDefault()} class="rounded-b-2xl border-2 border-t-0 border-amber-700/40 bg-amber-50/70 p-4 md:p-5 mb-6 space-y-3 shadow-sm">
			{#if prefilled && !showCelebration}
				<div class="flex items-center gap-2 rounded-lg border border-green-700/40 bg-green-100/70 px-3 py-2 text-sm text-green-900" transition:fade={{ duration: 300 }}>
					<span>✓</span>
					<span>{tFn('eth_code_prefilled_notice')}</span>
				</div>
			{/if}
			<div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
				<div>
					<label class="block text-sm font-bold text-gray-300 mb-1.5" for="join-name">{tFn('charter_join_label_name')}</label>
					<input
						id="join-name"
						type="text"
						bind:value={name}
						required
						maxlength="120"
						placeholder={tFn('charter_join_placeholder_name')}
						class="w-full px-3 py-2 rounded-lg bg-black/30 border border-white/15 text-white focus:border-blue-400 focus:outline-none"
					/>
				</div>
				<div>
					<label class="block text-sm font-bold text-gray-300 mb-1.5" for="join-business-name">{tFn('charter_join_label_business_name')}</label>
					<input
						id="join-business-name"
						type="text"
						bind:value={businessName}
						maxlength="120"
						placeholder={tFn('charter_join_placeholder_business_name')}
						class="w-full px-3 py-2 rounded-lg bg-black/30 border border-white/15 text-white focus:border-blue-400 focus:outline-none"
					/>
				</div>
				<div>
					<label class="block text-sm font-bold text-gray-300 mb-1.5" for="join-role">{tFn('charter_join_label_role')}</label>
					<input
						id="join-role"
						type="text"
						bind:value={role}
						maxlength="120"
						placeholder={tFn('charter_join_placeholder_role')}
						class="w-full px-3 py-2 rounded-lg bg-black/30 border border-white/15 text-white focus:border-blue-400 focus:outline-none"
					/>
				</div>
				<div>
					<label class="block text-sm font-bold text-gray-300 mb-1.5" for="join-city">{tFn('charter_join_label_city')}</label>
					<input
						id="join-city"
						type="text"
						bind:value={city}
						maxlength="80"
						placeholder={tFn('charter_join_placeholder_city')}
						class="w-full px-3 py-2 rounded-lg bg-black/30 border border-white/15 text-white focus:border-blue-400 focus:outline-none"
					/>
				</div>
				<div>
					<label class="block text-sm font-bold text-gray-300 mb-1.5" for="join-phone">{tFn('charter_join_label_phone')}</label>
					<input
						id="join-phone"
						type="tel"
						bind:value={phone}
						dir="ltr"
						inputmode="tel"
						autocomplete="tel"
						maxlength="40"
						placeholder="050-0000000"
						class="w-full px-3 py-2 rounded-lg bg-black/30 border border-white/15 text-white focus:border-blue-400 focus:outline-none text-right"
					/>
				</div>
				<div>
					<label class="block text-sm font-bold text-gray-300 mb-1.5" for="join-birth-date">{tFn('charter_join_label_birth_date')}</label>
					<HebrewDateInput
						id="join-birth-date"
						bind:value={birthDate}
						yearsBack={110}
						yearsForward={0}
						gregorianInput
						class="px-3 py-2 rounded-lg bg-black/30 border border-white/15 text-white focus:border-blue-400 focus:outline-none"
					/>
				</div>
				<div>
					<label class="block text-sm font-bold text-gray-300 mb-1.5" for="join-id-number">{tFn('charter_join_label_id_number')}</label>
					<input
						id="join-id-number"
						type="text"
						inputmode="numeric"
						maxlength="9"
						bind:value={idNumber}
						dir="ltr"
						placeholder={tFn('charter_join_placeholder_id_number')}
						class="w-full px-3 py-2 rounded-lg bg-black/30 border border-white/15 text-white focus:border-blue-400 focus:outline-none text-right"
					/>
				</div>
				<div class="sm:col-span-2 md:col-span-3">
					<label class="block text-sm font-bold text-gray-300 mb-1.5" for="join-email">{tFn('charter_join_label_email')}</label>
					<input
						id="join-email"
						type="email"
						bind:value={email}
						dir="ltr"
						maxlength="200"
						placeholder="name@example.com"
						class="w-full px-3 py-2 rounded-lg bg-black/30 border border-white/15 text-white focus:border-blue-400 focus:outline-none text-right"
					/>
				</div>
			</div>

			{#if !showCelebration}
				<label
					class="flex items-start gap-3 rounded-xl border-2 border-amber-700/50 bg-amber-100/60 p-4 cursor-pointer hover:bg-amber-100 transition-colors {submitting ? 'pointer-events-none opacity-95' : ''}"
					transition:fade={{ duration: 400 }}
				>
					<input
						type="checkbox"
						bind:checked={accepted}
						onchange={onConsentChange}
						disabled={submitting}
						class="mt-1 w-5 h-5 accent-amber-700 flex-shrink-0"
					/>
					<span class="text-sm md:text-base text-gray-900">
						<strong class="text-amber-900">{tFn('charter_join_consent_strong')}</strong> {tFn('charter_join_consent_body')}
					</span>
				</label>
			{:else}
				<div
					class="rounded-xl border-2 border-green-700/50 bg-green-100/70 p-6 text-center"
					transition:scale={{ duration: 450, start: 0.9 }}
				>
					<div class="text-5xl mb-2">✅</div>
					<h3 class="text-lg md:text-xl font-black text-green-900 mb-2">
						{tFn('charter_join_celebration_title')}
					</h3>
					<p class="text-sm md:text-base text-gray-900 mb-3">
						{tFn('charter_join_celebration_subtitle')}
					</p>
					<p class="text-xs md:text-sm text-green-800 font-bold">
						{tFn('charter_join_celebration_redirect')}
					</p>
				</div>
			{/if}

			{#if !showCelebration}
				<FormFeedback id="join-feedback" kind="info" message={notice} />
			{/if}
		</form>
	</section>
</article>

<style>
	.prose-rtl :global(p:not(.text-center)) {
		text-align: justify;
	}
</style>
