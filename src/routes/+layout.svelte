<script lang="ts">
	import "../app.css";
	import "flag-icons/css/flag-icons.min.css";
	import "$lib/i18n";
	import ProfileQuickMenu from '$lib/components/ProfileQuickMenu.svelte';
	import Header from "$lib/components/Header.svelte";
	import RightAdBanner from "$lib/components/RightAdBanner.svelte";
	import AdsSidebar from "$lib/components/AdsSidebar.svelte";
	import Footer from "$lib/components/Footer.svelte";
	import EthicalCodeBanner from "$lib/components/EthicalCodeBanner.svelte";
	import CoinAnimation from "$lib/components/CoinAnimation.svelte";
	import MobileAdsDrawer from "$lib/components/MobileAdsDrawer.svelte";
	import MobileAdPopup from "$lib/components/MobileAdPopup.svelte";
	import WelcomeScreen from "$lib/components/WelcomeScreen.svelte";
	import { beforeNavigate, afterNavigate, goto } from "$app/navigation";
	import { page, navigating } from "$app/state";
	import { closeAdPopup } from "$lib/adPopupStore";
	import { t, locale } from "svelte-i18n";
	import { get } from "svelte/store";
	import { onMount } from "svelte";
	import { getCurrentUser, getJwt, strapiLogout, syncSharedSession, isChachmeiAdmin, type StrapiUser } from "$lib/strapi";
	import { cachedUser, cacheUser } from "$lib/deviceAccount";
	import ViewAsUser from "$lib/components/ViewAsUser.svelte";
	import { refreshSignedCharter, hasSignedCharter } from "$lib/services/charter-service";
	import { PARENT_BRAND } from "$lib/seo";

	let { children } = $props();
	let currentUser = $state<StrapiUser | null>(null);

	// מסתירים את הבאנר בעמודי auth (לא קשור להצטרפות לקוד) ובעמוד הקוד עצמו
	const hideEthicalBanner = $derived(
		page.url.pathname.startsWith('/heichal-hamaaseh/ethical-code') ||
		page.url.pathname.startsWith('/login') ||
		page.url.pathname.startsWith('/signup')
	);

	// עד שהזיהוי מול השרת מסתיים לא מציגים "לא רשום עדיין?" למי שכבר רשום.
	let authPending = $state(true);

	onMount(async () => {
		// טוקן קיים: מציגים מיד את המשתמש האחרון שנשמר (אווטאר/שם), ומאמתים מול השרת ברקע.
		if (getJwt()) {
			currentUser = cachedUser();
			// השרת נשאל במקביל לסנכרון העוגייה המשותפת, לא אחריו
			void syncSharedSession();
		} else {
			await syncSharedSession(); // אולי מחוברים באתר אחר ברשת (adopt)
		}
		currentUser = await getCurrentUser();
		cacheUser(currentUser);
		authPending = false;
		if (currentUser) refreshSignedCharter();
	});

	// ההתחברות (Google/SSO) מסתיימת ב-goto (ניווט צד-לקוח) שלא מריץ מחדש את onMount,
	// ולכן ההדר נשאר על מצב "מנותק" עד רענון מלא. מרעננים את המשתמש אחרי כל ניווט
	// כשעדיין אין currentUser — כך ההדר מתעדכן מיד אחרי התחברות (וגם התמונה עולה).
	afterNavigate(async () => {
		if (!currentUser) {
			currentUser = await getCurrentUser();
			cacheUser(currentUser);
			if (currentUser) refreshSignedCharter();
		}
	});

	function handleLogout() {
		strapiLogout();
		currentUser = null;
		cacheUser(null);
		hasSignedCharter.set(false);
		goto('/');
	}

	// "צפה כ…" למנהלים: אותו POST כמו בפס הצף (ViewAsUser.svelte). השרת מחליף את הסשן עצמו.
	// גולש מחובר: אותו דף נטען מחדש; אורח: לדף הבית (דף אישי היה שולח להתחברות, וזו מבטלת את מצב האורח)
	async function viewAs(mode: 'member' | 'guest') {
		const jwt = getJwt();
		const res = await fetch('/api/view-as', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) },
			body: JSON.stringify({ mode })
		}).catch(() => null);
		const out = res ? await res.json().catch(() => ({})) : {};
		if (!res?.ok || !out?.success) {
			alert(out?.message || 'לא הצלחנו להחליף תצוגה — בדקו את החיבור ונסו שוב');
			return;
		}
		if (mode === 'member') location.reload();
		else location.href = '/';
	}
	const isAdmin = $derived(isChachmeiAdmin(currentUser));
	const views = $derived(
		isAdmin
			? [
					{ icon: '👤', label: 'צפה כגולש מחובר', pick: () => viewAs('member') },
					{ icon: '👻', label: 'הכנס כאורח', pick: () => viewAs('guest') }
				]
			: []
	);

	let _loc = $state(get(locale));
	$effect(() => locale.subscribe((l) => (_loc = l)));
	// שפת המסמך עוקבת אחרי שפת הממשק (קוראי מסך, הגייה, איות) — הכיוון נשאר RTL כמו בשאר השפות
	$effect(() => {
		document.documentElement.lang = (_loc || 'he').slice(0, 2);
	});
	const tFn = (k: string) => {
		void _loc;
		return get(t)(k) as string;
	};

	beforeNavigate(() => {
		closeAdPopup();
	});
</script>

<svelte:head>
	<!-- כותרת גיבוי בלבד: כל דף ציבורי דורס אותה דרך <Seo> ($lib/components/Seo.svelte) -->
	<title>{tFn('layout_page_title')} | {PARENT_BRAND}</title>
	<link rel="icon" href="/favicon.png" type="image/png" />
	<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
</svelte:head>

<a href="#main-content" class="skip-link">{tFn('layout_skip_to_main')}</a>

<!-- פס התקדמות בזמן ניווט: SvelteKit נשאר על הדף הקודם עד שהחדש מוכן, ובלי סימן כלשהו הלחיצה מרגישה כאילו לא קרה כלום. הפס נדלק מיידית עם הלחיצה — משוב תוך כדי הטעינה, גם במחיר הבהוב קצר בניווט מהיר. -->
{#if navigating.to}
	<div class="nav-progress" role="status" aria-label="טוען…"></div>
{/if}

<!-- מסך פתיחה אחרי הרשמה / זיהוי ראשון — גלובלי, מופעל ע"י ?welcome ב-URL -->
<WelcomeScreen />
<CoinAnimation />
<MobileAdsDrawer currentUser={undefined} layoutUser={undefined} />
<MobileAdPopup />
<div class="min-h-screen flex flex-col bg-[#f0e3b8]">
	<!-- "צפה כ…" למנהלים: הפס הצף בפינה (בצפייה — "צופה כגולש מחובר / כאורח · חזרה"). השרת מחליף את הסשן עצמו -->
	<ViewAsUser admin={isAdmin} uid={currentUser?.id ?? ''} />
<ProfileQuickMenu
	items={currentUser ? [{ href: '/profile?tab=messages', icon: '✉️', label: 'הודעות אישיות' }, { href: '/profile?tab=cases', icon: '📂', label: 'התיקים שלי' }, { href: '/profile?tab=rulings', icon: '📋', label: 'פסקים ודיונים' }, { href: '/profile?tab=profile', icon: '👤', label: 'פרטים אישיים' }, { href: '/heichal-hamishpat?open=request-hearing', icon: '⚖️', label: 'פתיחת תיק' }, ...(isAdmin ? [{ href: '/admin', icon: '🛡️', label: 'ניהול' }, { href: '/admin/ads', icon: '📢', label: 'ניהול פרסומות' }] : [])] : []}
	{views}
/>
	<Header {currentUser} {authPending} onLogout={handleLogout} />

	<div class="layout-container flex-grow">
		<RightAdBanner />
		<main id="main-content" tabindex="-1" class="main-content">
			{@render children()}
			{#if !hideEthicalBanner}
				<div class="mt-2">
					<EthicalCodeBanner />
				</div>
			{/if}
			<div class="flex justify-center mt-3 mb-4">
				<button
					type="button"
					onclick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
					class="inline-flex items-center gap-1 text-amber-900 font-bold text-sm hover:text-amber-700 transition-colors"
				>
					{tFn('home_back_to_top')}
				</button>
			</div>
		</main>
		<AdsSidebar />
	</div>

	<Footer />
</div>

<style>
	/* פס ההתקדמות של הניווט */
	.nav-progress {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		height: 3px;
		z-index: 100;
		transform-origin: left center;
		background: linear-gradient(90deg, #4f46e5, #7c3aed, #f5d57a);
		animation: nav-progress 8s cubic-bezier(0.15, 0.85, 0.25, 1) forwards;
	}
	:global(html[dir="rtl"]) .nav-progress {
		transform-origin: right center;
	}
	@keyframes nav-progress {
		0% { transform: scaleX(0.04); opacity: 1; }
		25% { transform: scaleX(0.55); }
		60% { transform: scaleX(0.82); }
		100% { transform: scaleX(0.97); opacity: 1; }
	}
	@media (prefers-reduced-motion: reduce) {
		.nav-progress { animation-duration: 0s; transform: scaleX(1); opacity: 1; }
	}

	.layout-container {
		max-width: 1440px;
		margin: 0 auto;
		display: flex;
		gap: 2rem;
		padding: 2rem 2rem 0 2rem;
		width: 100%;
	}

	.main-content {
		flex: 1;
		min-width: 0;
	}

	@media (max-width: 1024px) {
		.layout-container {
			padding: 0;
			gap: 0;
			flex-direction: column;
			max-width: 100vw;
			overflow-x: hidden;
		}
		.main-content {
			max-width: 100vw;
			overflow-x: hidden;
		}
	}
</style>
