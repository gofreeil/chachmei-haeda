<script lang="ts">
	import { onMount } from 'svelte';
	import { hearings as staticHearings, rulings as staticRulings, pickLang, type Hearing, type Ruling } from '$lib/data/hearings';
	import { loadHearings, loadRulings, fetchMyCases, meetPagePath, type CaseView } from '$lib/services/hearings-service';
	import { getCurrentUser, strapiLogout, isChachmeiAdmin, isSuperAdmin, type StrapiUser } from '$lib/strapi';
	import { hasSignedCharter, refreshSignedCharter } from '$lib/services/charter-service';
	import { deviceGet, deviceJson, deviceRemove, deviceSet } from '$lib/deviceAccount';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { t, locale } from 'svelte-i18n';
	import { get } from 'svelte/store';
	import { formatDual } from '$lib/hebrewDate';
	let _loc = $state(get(locale));
	$effect(() => locale.subscribe((l) => (_loc = l)));
	const tFn = (k: string) => {
		void _loc;
		return get(t)(k) as string;
	};

	type UserData = {
		name: string;
		phone: string;
		email: string;
		city?: string;
		avatar_url?: string;
		uecc?: boolean;
		arbitration?: boolean;
	};

	type CaseRecord = {
		id: string;
		nickname: string;
		plaintiffName: string;
		plaintiffPhone?: string;
		defendantName: string;
		defendantPhone?: string;
		subject: string;
		details?: string;
		proposedDate: string;
		approvals: { plaintiff: boolean; defendant: boolean; beitDin: boolean };
		createdAt: string;
		/** תיק מהשרת: דף התיק, ותפקיד הצופה בו */
		link?: string;
		asDefendant?: boolean;
		awaitingMe?: boolean;
		/** חדר המפגש של התיק פתוח עכשיו */
		meetLink?: string;
	};

	type Message = {
		id: string;
		from: string;
		topic: string;
		body: string;
		date: string;
		read: boolean;
		link?: string;
	};

	type Tab = 'overview' | 'messages' | 'cases' | 'rulings' | 'profile';

	// ───────────────── מצב משתמש ─────────────────
	let isLoaded = $state(false);
	let user = $state<UserData | null>(null);
	let strapiUser = $state<StrapiUser | null>(null);
	let cases = $state<CaseRecord[]>([]);
	let messages = $state<Message[]>([]);
	let activeTab = $state<Tab>('overview');
	// תיקים מהשרת (כתובע וכנתבע); null = לא נטענו, ואז מוצגים המקומיים
	let serverCases = $state<CaseView[] | null>(null);
	let readSummons = $state<string[]>([]);

	// דיונים/פסקי דין - מקור-אמת מהבאקאנד, עם נפילה לנתונים הסטטיים
	let hearings = $state<Hearing[]>(staticHearings);
	let rulings = $state<Ruling[]>(staticRulings);

	// טופס עריכה
	let editName = $state('');
	let editPhone = $state('');
	let editEmail = $state('');
	let editCity = $state('');
	let savedNotice = $state(false);

	// סטטוס חתימה על אמנת המוסר — מוצג רק אחרי שהבדיקה הסתיימה, כדי לא להציג
	// "לא חתום" לרגע למי שכן חתם
	let charterChecked = $state(false);

	// קישור ישיר ללשונית: /profile?tab=messages
	$effect(() => {
		const tab = page.url.searchParams.get('tab');
		if (tab && ['overview', 'messages', 'cases', 'rulings', 'profile'].includes(tab)) activeTab = tab as Tab;
	});

	onMount(async () => {
		// קודם בודקים אם המשתמש מחובר ל-Strapi (Google/local)
		strapiUser = await getCurrentUser();
		refreshSignedCharter().then(() => (charterChecked = true));
		if (strapiUser) fetchMyCases().then((list) => (serverCases = list)).catch(() => {});
		// נתוני המכשיר — לפי החשבון (deviceAccount.ts)
		readSummons = await deviceJson<string[]>('chachmei-read-summons', []);

		// טוענים דיונים/פסקי דין מהבאקאנד (fallback לסטטי בתוך השירות)
		loadHearings().then((h) => { if (h.length) hearings = h; }).catch(() => {});
		loadRulings().then((r) => { if (r.length) rulings = r; }).catch(() => {});

		try {
			const raw = await deviceGet('chachmei-user');
			if (raw) {
				user = JSON.parse(raw);
			}
			// אם יש משתמש Strapi אבל אין user מקומי - יוצרים אחד מהפרטים שלו
			if (strapiUser && !user) {
				// username מ-Google OAuth זה google_<id>; משתמשים בחלק לפני @ של המייל במקום
				const username = strapiUser.username || '';
				const isAutoUsername = /^google_\d+$|^facebook_\d+$|^github_\d+$/.test(username);
				const friendlyName = isAutoUsername
					? (strapiUser.email?.split('@')[0] ?? username)
					: username;
				user = {
					name: friendlyName,
					phone: '',
					email: strapiUser.email,
					avatar_url: strapiUser.avatar_url,
				};
			}
			if (user) {
				editName = user.name ?? '';
				editPhone = user.phone ?? '';
				editEmail = user.email ?? '';
				editCity = user.city ?? '';
			}
			const casesRaw = await deviceGet('chachmei-cases');
			if (casesRaw) cases = JSON.parse(casesRaw);

			// MVP: דמו של הודעה ראשונה אם אין הודעות
			const msgsRaw = await deviceGet('chachmei-messages');
			if (msgsRaw) {
				messages = JSON.parse(msgsRaw);
			} else if (user) {
				messages = [
					{
						id: 'm-1',
						from: tFn('profile_welcome_msg_from'),
						topic: tFn('profile_welcome_msg_topic'),
						body: tFn('profile_welcome_msg_body'),
						date: new Date().toISOString(),
						read: false
					}
				];
			}
		} catch {}
		isLoaded = true;
	});

	const isLoggedIn = $derived(!!user?.name || !!strapiUser);
	const initial = $derived((user?.name || '?').charAt(0));
	const avatarUrl = $derived(strapiUser?.avatar_url || user?.avatar_url || '');
	const shownCases = $derived<CaseRecord[]>(
		serverCases
			? serverCases.map((v) => ({
					id: v.caseRef,
					nickname: v.nickname,
					plaintiffName: v.plaintiffName,
					defendantName: v.defendantName,
					subject: v.subject,
					proposedDate: v.proposedDate,
					approvals: v.approvals,
					createdAt: v.createdAt ?? '',
					link: `/case/${v.id}`,
					asDefendant: v.viewer?.role === 'defendant',
					awaitingMe: v.viewer?.role === 'defendant' ? !v.approvals.defendant : v.can.plaintiff,
					meetLink: v.meet?.open ? meetPagePath(v.id) : undefined
				}))
			: cases
	);
	// זימון לדין תורה — הודעה לכל תיק שבו הצופה נתבע ועוד לא אישר
	const summons = $derived<Message[]>(
		shownCases
			.filter((c) => c.asDefendant && !c.approvals.defendant)
			.map((c) => ({
				id: `summons-${c.id}`,
				from: tFn('profile_summons_from'),
				topic: `${tFn('profile_summons_topic')} · ${tFn('profile_case_number')} ${c.id}`,
				body: tFn('profile_summons_body')
					.replace('{plaintiff}', c.plaintiffName)
					.replace('{subject}', c.subject)
					.replace('{date}', c.proposedDate),
				date: c.createdAt,
				read: readSummons.includes(`summons-${c.id}`),
				link: c.link
			}))
	);
	const allMessages = $derived([...summons, ...messages]);
	const unreadCount = $derived(allMessages.filter((m) => !m.read).length);

	// סינון פסקי דין/דיונים ששייכים למשתמש (לפי שם)
	const myRulings = $derived(
		isLoggedIn
			? rulings.filter((r) => {
					const name = pickLang(r.caseName, _loc);
					return name.includes(user!.name) || shownCases.some((c) => name.includes(c.nickname));
				})
			: []
	);
	const myHearings = $derived(
		isLoggedIn
			? hearings.filter((h) => {
					const name = pickLang(h.caseName, _loc);
					return name.includes(user!.name) || shownCases.some((c) => name.includes(c.nickname));
				})
			: []
	);

	const tabs = $derived([
		{ key: 'overview' as Tab, label: tFn('profile_tab_overview'), icon: '🏠' },
		{ key: 'messages' as Tab, label: `${tFn('profile_tab_messages')}${unreadCount ? ` (${unreadCount})` : ''}`, icon: '✉️' },
		{ key: 'cases' as Tab, label: tFn('profile_tab_cases'), icon: '📂' },
		{ key: 'rulings' as Tab, label: tFn('profile_tab_rulings'), icon: '📋' },
		{ key: 'profile' as Tab, label: tFn('profile_tab_profile'), icon: '👤' }
	]);

	// סטטוס תיק לתצוגה
	function caseStatus(c: CaseRecord): { label: string; color: string } {
		const { plaintiff, defendant, beitDin } = c.approvals;
		if (plaintiff && defendant && beitDin) return { label: `✓ ${tFn('profile_case_status_scheduled')}`, color: 'green' };
		const approved = [plaintiff, defendant, beitDin].filter(Boolean).length;
		return { label: `⏳ ${approved}/3 ${tFn('profile_case_status_approved')}`, color: 'yellow' };
	}

	function markAllRead() {
		messages = messages.map((m) => ({ ...m, read: true }));
		readSummons = [...new Set([...readSummons, ...summons.map((m) => m.id)])];
		void deviceSet('chachmei-messages', JSON.stringify(messages));
		void deviceSet('chachmei-read-summons', JSON.stringify(readSummons));
	}

	function saveProfile() {
		const updated: UserData = {
			name: editName.trim(),
			phone: editPhone.trim(),
			email: editEmail.trim(),
			city: editCity.trim(),
			uecc: user?.uecc ?? false,
			arbitration: user?.arbitration ?? false
		};
		void deviceSet('chachmei-user', JSON.stringify(updated));
		user = updated;
		savedNotice = true;
		setTimeout(() => (savedNotice = false), 2500);
	}

	function logout() {
		void deviceRemove('chachmei-user');
		strapiLogout(); // מנקה גם התחברות Strapi/Google, אחרת המשתמש נשאר מחובר
		user = null;
		strapiUser = null;
		cases = [];
		messages = [];
		serverCases = null;
		goto('/');
	}

	function formatDate(iso: string): string {
		try {
			const d = new Date(iso);
			return d.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' });
		} catch {
			return iso;
		}
	}
</script>

<svelte:head>
	<title>{tFn('profile_page_title')}</title>
</svelte:head>

<section class="py-6 md:py-8 max-w-4xl mx-auto px-3">
	{#if !isLoaded}
		<div class="text-center py-16 text-gray-400">{tFn('profile_loading')}</div>
	{:else if !isLoggedIn}
		<!-- ───────────── לא רשום ───────────── -->
		<div class="rounded-2xl border-2 border-yellow-400/40 bg-yellow-500/5 p-8 text-center">
			<div class="text-5xl mb-3">🔒</div>
			<h1 class="text-2xl font-bold text-yellow-200 mb-2">{tFn('profile_signup_required')}</h1>
			<p class="text-gray-300 mb-5 leading-relaxed">
				{tFn('profile_signup_required_desc')}
			</p>
			<div class="flex gap-2 justify-center flex-wrap">
				<a
					href="/signup"
					class="inline-block px-6 py-3 rounded-xl bg-gradient-to-r from-blue-500 to-purple-500 text-white font-black hover:scale-105 transition-transform"
				>
					{tFn('profile_signup_login_cta')}
				</a>
				<a
					href="/heichal-hamaaseh/ethical-code#join"
					class="inline-block px-6 py-3 rounded-xl bg-gradient-to-r from-yellow-500 to-amber-500 text-gray-900 font-black hover:scale-105 transition-transform"
				>
					{tFn('profile_sign_charter_cta')}
				</a>
			</div>
			<p class="text-xs text-gray-500 mt-6">
				💡 {tFn('profile_cross_site_signup_prefix')} <a href="https://community.gofreeil.com/" class="text-blue-300 underline">{tFn('profile_site_community')}</a>,
				<a href="https://criticism.gofreeil.com/" class="text-blue-300 underline">{tFn('profile_site_criticism')}</a> {tFn('profile_and')}
				<a href="https://groups.gofreeil.com/" class="text-blue-300 underline">{tFn('profile_site_purchasing')}</a>.
			</p>
		</div>
	{:else}
		<!-- ───────────── Hero - תמונה+שם+סטטוס ───────────── -->
		<div class="rounded-2xl border border-purple-500/30 bg-gradient-to-br from-purple-900/20 via-blue-900/20 to-indigo-900/20 p-5 md:p-6 mb-5">
			<div class="flex items-center gap-4 md:gap-5">
				{#if avatarUrl}
					<img
						src={avatarUrl}
						alt=""
						class="h-16 w-16 md:h-20 md:w-20 flex-shrink-0 rounded-full object-cover shadow-lg ring-2 ring-purple-400/40"
					/>
				{:else}
					<div class="h-16 w-16 md:h-20 md:w-20 flex-shrink-0 rounded-full bg-gradient-to-br from-blue-500 to-purple-500 flex items-center justify-center font-black text-white text-3xl md:text-4xl shadow-lg ring-2 ring-purple-400/40">
						{initial}
					</div>
				{/if}
				<div class="flex-1 min-w-0">
					<h1 class="text-xl md:text-2xl font-black text-white truncate">{user?.name}</h1>
					<div class="flex flex-wrap gap-2 mt-2 text-xs">
						{#if $hasSignedCharter || user?.uecc}
							<a href="/charter-index" class="px-2.5 py-1 rounded-full bg-green-500/15 border border-green-500/30 text-green-300 hover:bg-green-500/25 transition-colors">✓ {tFn('profile_signed_uecc')}</a>
						{:else if charterChecked}
							<a href="/heichal-hamaaseh/ethical-code#join" class="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 hover:bg-amber-500/25 transition-colors">
								{tFn('profile_not_signed_uecc')} · <span class="underline font-bold">{tFn('profile_sign_uecc_cta')}</span>
							</a>
						{/if}
						{#if user?.arbitration}
							<span class="px-2.5 py-1 rounded-full bg-blue-500/15 border border-blue-500/30 text-blue-300">⚖️ {tFn('profile_arbitration_consent')}</span>
						{/if}
						<span class="px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-gray-300">📂 {shownCases.length} {tFn('profile_cases_label')}</span>
					</div>
				</div>
				<button
					onclick={logout}
					class="flex-shrink-0 self-start flex items-center gap-1.5 px-3 md:px-4 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-300 font-bold text-sm border border-red-500/30 transition-colors"
				>
					<span aria-hidden="true">🚪</span>
					<span>{tFn('profile_logout')}</span>
				</button>
			</div>
		</div>
		<!-- התראות לטלפון במכשיר הזה (push-client.js) -->
		<gf-push style="margin:12px 0"></gf-push>

		<!-- ───────────── זימון לדין תורה שממתין לאישור הנתבע ───────────── -->
		{#each summons as s (s.id)}
			<a
				href={s.link}
				class="flex items-center justify-between gap-2 flex-wrap mb-3 px-4 py-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 transition-colors"
			>
				<span class="text-sm text-amber-200 font-bold">⚖️ {s.topic}</span>
				<span class="text-xs px-3 py-1 rounded-lg bg-amber-500/25 text-amber-100 font-bold">{tFn('profile_summons_cta')}</span>
			</a>
		{/each}

		{#if isChachmeiAdmin(strapiUser)}
			<!-- קישור לפאנל ניהול האתר — מוצג רק לאדמינים, מתחת ל-Hero ומעל הטאבים -->
			<a href="/admin" class="admin-banner mb-4">
				<span class="admin-banner__icon" aria-hidden="true">🔧</span>
				<span class="admin-banner__text">
					<span class="admin-banner__title">
						{tFn('profile_admin_panel_title')}
						<span class="admin-banner__badge">
							{#if isSuperAdmin(strapiUser)}👑 {tFn('profile_admin_super_badge')}{:else}🤝 {tFn('profile_admin_limited_badge')}{/if}
						</span>
					</span>
					<span class="admin-banner__sub">{tFn('profile_admin_panel_sub')}</span>
				</span>
			</a>
		{/if}

		<!-- ───────────── טאבים ───────────── -->
		<div class="flex gap-1 md:gap-2 mb-4 overflow-x-auto pb-1" role="tablist">
			{#each tabs as tab}
				<button
					role="tab"
					aria-selected={activeTab === tab.key}
					onclick={() => (activeTab = tab.key)}
					class="px-3 md:px-4 py-2 rounded-lg text-sm font-bold whitespace-nowrap transition-colors flex items-center gap-1.5 {activeTab ===
					tab.key
						? 'bg-blue-500/20 border border-blue-500/40 text-blue-200'
						: 'bg-white/5 border border-white/10 text-gray-300 hover:bg-white/10'}"
				>
					<span aria-hidden="true">{tab.icon}</span>
					<span>{tab.label}</span>
				</button>
			{/each}
		</div>

		<!-- ───────────── טאב: סקירה ───────────── -->
		{#if activeTab === 'overview'}
			<div class="grid md:grid-cols-2 gap-4">
				<button
					onclick={() => (activeTab = 'messages')}
					class="text-right rounded-2xl border border-purple-500/20 bg-purple-900/10 hover:bg-purple-900/20 transition-colors p-5"
				>
					<div class="text-3xl mb-2">✉️</div>
					<div class="font-bold text-white text-lg">{tFn('profile_card_messages')}</div>
					<div class="text-sm text-gray-400 mt-1">
						{allMessages.length} {tFn('profile_messages_total')}{unreadCount ? ` · ${unreadCount} ${tFn('profile_messages_unread')}` : ''}
					</div>
				</button>
				<button
					onclick={() => (activeTab = 'cases')}
					class="text-right rounded-2xl border border-blue-500/20 bg-blue-900/10 hover:bg-blue-900/20 transition-colors p-5"
				>
					<div class="text-3xl mb-2">📂</div>
					<div class="font-bold text-white text-lg">{tFn('profile_card_cases')}</div>
					<div class="text-sm text-gray-400 mt-1">{shownCases.length} {tFn('profile_cases_open')}</div>
				</button>
				<button
					onclick={() => (activeTab = 'rulings')}
					class="text-right rounded-2xl border border-green-500/20 bg-green-900/10 hover:bg-green-900/20 transition-colors p-5"
				>
					<div class="text-3xl mb-2">📋</div>
					<div class="font-bold text-white text-lg">{tFn('profile_card_rulings')}</div>
					<div class="text-sm text-gray-400 mt-1">{myRulings.length} {tFn('profile_rulings_count')} · {myHearings.length} {tFn('profile_hearings_count')}</div>
				</button>
				<button
					onclick={() => (activeTab = 'profile')}
					class="text-right rounded-2xl border border-amber-500/20 bg-amber-900/10 hover:bg-amber-900/20 transition-colors p-5"
				>
					<div class="text-3xl mb-2">👤</div>
					<div class="font-bold text-white text-lg">{tFn('profile_card_profile')}</div>
					<div class="text-sm text-gray-400 mt-1 truncate">{user?.phone || tFn('profile_no_phone')}</div>
				</button>
			</div>

		{/if}

		<!-- ───────────── טאב: הודעות ───────────── -->
		{#if activeTab === 'messages'}
			<div class="space-y-3">
				<div class="flex items-center justify-between">
					<h2 class="text-lg font-bold text-white">✉️ {tFn('profile_personal_messages')}</h2>
					{#if unreadCount > 0}
						<button onclick={markAllRead} class="text-sm text-blue-300 hover:text-blue-200">{tFn('profile_mark_all_read')}</button>
					{/if}
				</div>
				{#if allMessages.length === 0}
					<div class="text-center py-12">
						<div class="text-5xl mb-3">📭</div>
						<p class="text-gray-400">{tFn('profile_no_messages')}</p>
					</div>
				{:else}
					{#each allMessages as msg}
						<div
							class="rounded-2xl border p-4 transition-colors {msg.read
								? 'border-white/10 bg-white/5'
								: 'border-purple-500/30 bg-purple-900/10'}"
						>
							<div class="flex items-start justify-between gap-2 mb-2">
								<div class="flex items-center gap-2">
									<div class="w-8 h-8 rounded-full bg-gradient-to-br from-purple-500 to-blue-500 flex items-center justify-center text-white font-black text-sm flex-shrink-0">
										{msg.from.charAt(0)}
									</div>
									<div>
										<p class="text-white font-bold text-sm leading-tight">{msg.from}</p>
										<p class="text-gray-500 text-xs">{msg.topic}</p>
									</div>
								</div>
								<span class="text-gray-500 text-xs flex-shrink-0">{formatDate(msg.date)}</span>
							</div>
							<p class="text-gray-300 text-sm leading-relaxed bg-white/5 rounded-xl px-4 py-3">{msg.body}</p>
							{#if msg.link}
								<a href={msg.link} class="inline-block mt-2 me-2 text-xs px-3 py-1 rounded-lg bg-amber-500/25 text-amber-100 font-bold hover:bg-amber-500/35">{tFn('profile_summons_cta')}</a>
							{/if}
							{#if !msg.read}
								<span class="inline-block mt-2 text-xs px-2 py-0.5 rounded-full bg-purple-500/30 text-purple-200">{tFn('profile_msg_new_badge')}</span>
							{/if}
						</div>
					{/each}
				{/if}
			</div>
		{/if}

		<!-- ───────────── טאב: התיקים שלי ───────────── -->
		{#if activeTab === 'cases'}
			<div class="space-y-3">
				<div class="flex items-center justify-between">
					<h2 class="text-lg font-bold text-white">📂 {tFn('profile_my_cases')}</h2>
					<a href="/heichal-hamishpat?open=request-hearing" class="text-sm px-3 py-1.5 rounded-lg bg-blue-500/20 hover:bg-blue-500/30 text-blue-200 font-bold">+ {tFn('profile_new_case')}</a>
				</div>
				{#if shownCases.length === 0}
					<div class="text-center py-12">
						<div class="text-5xl mb-3">📭</div>
						<p class="text-gray-400">{tFn('profile_no_cases')}</p>
						<a href="/heichal-hamishpat?open=request-hearing" class="inline-block mt-4 px-5 py-2 rounded-xl bg-gradient-to-r from-blue-500 to-purple-500 text-white font-bold hover:scale-105 transition-transform">⚖️ {tFn('profile_open_first_case')}</a>
					</div>
				{:else}
					{#each shownCases as c}
						{@const status = caseStatus(c)}
						<div class="rounded-2xl border border-white/10 bg-white/5 p-4">
							<div class="flex items-start justify-between gap-2 flex-wrap mb-2">
								<div class="flex-1 min-w-0">
									<h3 class="font-bold text-white">
										{c.nickname || c.subject}
										{#if c.link}<span class="text-xs font-normal text-gray-400">· {c.asDefendant ? tFn('profile_defendant') : tFn('profile_plaintiff')}</span>{/if}
									</h3>
									<p class="text-sm text-gray-400">{tFn('profile_case_number')} #{c.id} · {c.subject}</p>
								</div>
								{#if c.meetLink}
									<a
										href={c.meetLink}
										class="text-xs px-3 py-1 rounded-lg font-bold whitespace-nowrap bg-indigo-500/30 text-indigo-100 hover:bg-indigo-500/40"
									>
										🎥 {tFn('case_meet_join')}
									</a>
								{/if}
								{#if c.link}
									<a
										href={c.link}
										class="text-xs px-3 py-1 rounded-lg font-bold whitespace-nowrap {c.awaitingMe
											? 'bg-amber-500/25 text-amber-100 hover:bg-amber-500/35'
											: 'bg-blue-500/20 text-blue-200 hover:bg-blue-500/30'}"
									>
										{c.awaitingMe ? tFn('profile_summons_cta') : tFn('profile_open_case')}
									</a>
								{/if}
								<span
									class="text-xs px-2.5 py-1 rounded-full whitespace-nowrap {status.color === 'green'
										? 'bg-green-500/15 border border-green-500/30 text-green-300'
										: 'bg-yellow-500/15 border border-yellow-500/30 text-yellow-300'}"
								>
									{status.label}
								</span>
							</div>
							<div class="grid grid-cols-2 gap-2 text-sm text-gray-300 mt-3">
								<div><span class="text-gray-500">{tFn('profile_plaintiff')}:</span> {c.plaintiffName}</div>
								<div><span class="text-gray-500">{tFn('profile_defendant')}:</span> {c.defendantName}</div>
								<div><span class="text-gray-500">{tFn('profile_proposed_date')}:</span> {formatDual(c.proposedDate)}</div>
								<div><span class="text-gray-500">{tFn('profile_opened')}:</span> {formatDate(c.createdAt)}</div>
							</div>
						</div>
					{/each}
				{/if}
			</div>
		{/if}

		<!-- ───────────── טאב: פסקי דין ─────────────  -->
		{#if activeTab === 'rulings'}
			<div class="space-y-3">
				<h2 class="text-lg font-bold text-white mb-2">📋 {tFn('profile_my_rulings_hearings')}</h2>

				{#if myHearings.length > 0}
					<h3 class="text-sm font-bold text-blue-300 mt-3">🎥 {tFn('profile_scheduled_hearings')}</h3>
					{#each myHearings as h}
						<div class="rounded-xl border border-white/10 bg-white/5 p-4">
							<div class="flex items-start justify-between gap-2 flex-wrap">
								<div>
									<p class="font-bold text-white">{pickLang(h.caseName, _loc)}</p>
									<p class="text-sm text-gray-400">{formatDual(h.date)} · {h.time}</p>
								</div>
								<a href={h.zoomLink} target="_blank" rel="noopener" class="text-sm px-3 py-1.5 rounded-lg bg-blue-500/20 text-blue-200 font-bold hover:bg-blue-500/30">🎥 {tFn('profile_join_hearing')}</a>
							</div>
						</div>
					{/each}
				{/if}

				{#if myRulings.length > 0}
					<h3 class="text-sm font-bold text-green-300 mt-4">📋 {tFn('profile_final_rulings')}</h3>
					{#each myRulings as r}
						<div class="rounded-xl border border-white/10 bg-white/5 p-4">
							<p class="font-bold text-white">{pickLang(r.caseName, _loc)}</p>
							<p class="text-sm text-gray-400 mt-1">{formatDual(r.date)}</p>
							{#if r.summary}
								<p class="text-sm text-gray-300 mt-2 line-clamp-2">{pickLang(r.summary, _loc)}</p>
							{/if}
						</div>
					{/each}
				{/if}

				{#if myHearings.length === 0 && myRulings.length === 0}
					<div class="text-center py-12">
						<div class="text-5xl mb-3">⚖️</div>
						<p class="text-gray-400">{tFn('profile_no_rulings_hearings')}</p>
					</div>
				{/if}
			</div>
		{/if}

		<!-- ───────────── טאב: פרטים אישיים ───────────── -->
		{#if activeTab === 'profile'}
			<div class="rounded-2xl border border-white/10 bg-white/5 p-5 md:p-6">
				<h2 class="text-lg font-bold text-white mb-4">👤 {tFn('profile_personal_details')}</h2>
				<div class="grid md:grid-cols-2 gap-4">
					<label class="block">
						<span class="text-sm font-bold text-gray-300">{tFn('profile_full_name')}</span>
						<input
							type="text"
							bind:value={editName}
							class="mt-1 w-full rounded-lg bg-white/5 border border-white/10 px-4 py-3 text-white focus:border-blue-400 focus:outline-none"
						/>
					</label>
					<label class="block">
						<span class="text-sm font-bold text-gray-300">{tFn('profile_phone')}</span>
						<input
							type="tel"
							bind:value={editPhone}
							class="mt-1 w-full rounded-lg bg-white/5 border border-white/10 px-4 py-3 text-white focus:border-blue-400 focus:outline-none"
						/>
					</label>
					<label class="block">
						<span class="text-sm font-bold text-gray-300">{tFn('profile_email')}</span>
						<input
							type="email"
							bind:value={editEmail}
							class="mt-1 w-full rounded-lg bg-white/5 border border-white/10 px-4 py-3 text-white focus:border-blue-400 focus:outline-none"
						/>
					</label>
					<label class="block">
						<span class="text-sm font-bold text-gray-300">{tFn('profile_city')}</span>
						<input
							type="text"
							bind:value={editCity}
							class="mt-1 w-full rounded-lg bg-white/5 border border-white/10 px-4 py-3 text-white focus:border-blue-400 focus:outline-none"
						/>
					</label>
				</div>

				<div class="flex flex-col sm:flex-row gap-3 mt-5">
					<button
						onclick={saveProfile}
						class="flex-1 py-3 rounded-xl bg-gradient-to-r from-blue-500 to-purple-500 text-white font-black hover:scale-[1.01] transition-transform"
					>
						💾 {tFn('profile_save_changes')}
					</button>
					<button
						onclick={logout}
						class="px-5 py-3 rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-300 font-bold border border-red-500/30 transition-colors"
					>
						🚪 {tFn('profile_logout')}
					</button>
				</div>

				{#if savedNotice}
					<div class="mt-3 text-sm text-green-300 text-center">✓ {tFn('profile_saved_notice')}</div>
				{/if}

				<div class="mt-6 pt-5 border-t border-white/10 text-sm text-gray-400">
					<p class="mb-2"><strong class="text-gray-200">{tFn('profile_declarations_status')}:</strong></p>
					<ul class="space-y-1">
						<li>{user?.uecc ? '✓' : '✗'} {tFn('profile_decl_uecc')}</li>
						<li>{user?.arbitration ? '✓' : '✗'} {tFn('profile_decl_arbitration')}</li>
					</ul>
				</div>
			</div>
		{/if}
	{/if}
</section>

<style>
	.admin-banner {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.6rem 1rem;
		border-radius: 1rem;
		border: 2px solid #fbbf24;
		background: linear-gradient(135deg, #f59e0b 0%, #ea580c 100%);
		color: #2b1300;
		text-decoration: none;
		box-shadow: 0 4px 14px rgba(234, 88, 12, 0.35);
	}
	.admin-banner:hover {
		filter: brightness(1.06);
	}
	.admin-banner__icon {
		flex-shrink: 0;
		font-size: 1.6rem;
	}
	.admin-banner__text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.admin-banner__title {
		font-weight: 900;
		font-size: 1.1rem;
		color: #2b1300;
	}
	.admin-banner__badge {
		margin-inline-start: 0.4rem;
		padding: 0.1rem 0.5rem;
		border-radius: 9999px;
		background: rgba(43, 19, 0, 0.15);
		border: 1px solid rgba(43, 19, 0, 0.35);
		font-size: 0.72rem;
		font-weight: 700;
		vertical-align: middle;
	}
	.admin-banner__sub {
		font-size: 0.82rem;
		font-weight: 600;
		color: #451a03;
	}
</style>
