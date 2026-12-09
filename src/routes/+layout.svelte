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
	import { getCurrentUser, getJwt, strapiLogout, syncSharedSession, isRealChachmeiAdmin, isSuperAdmin, type StrapiUser } from "$lib/strapi";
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
	const USER_CACHE_KEY = 'chachmei-user-cache';

	function cacheUser(u: StrapiUser | null) {
		try {
			if (u) localStorage.setItem(USER_CACHE_KEY, JSON.stringify(u));
			else localStorage.removeItem(USER_CACHE_KEY);
		} catch {
			/* אחסון חסום */
		}
	}

	onMount(async () => {
		// טוקן קיים: מציגים מיד את המשתמש האחרון שנשמר (אווטאר/שם), ומאמתים מול השרת ברקע.
		if (getJwt()) {
			try {
				const raw = localStorage.getItem(USER_CACHE_KEY);
				if (raw) currentUser = JSON.parse(raw);
			} catch {
				/* מטמון פגום — מתעלמים */
			}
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
	<!-- מתג "כניסה כמשתמש רגיל" למנהלים (צף בפינה) -->
	<ViewAsUser admin={isRealChachmeiAdmin(currentUser)} />
<ProfileQuickMenu
	items={currentUser ? [{ href: '/profile?tab=messages', icon: '✉️', label: 'הודעות אישיות' }, { href: '/profile?tab=cases', icon: '📂', label: 'התיקים שלי' }, { href: '/profile?tab=rulings', icon: '📋', label: 'פסקים ודיונים' }, { href: '/profile?tab=profile', icon: '👤', label: 'פרטים אישיים' }, { href: '/heichal-hamishpat?open=request-hearing', icon: '⚖️', label: 'פתיחת תיק' }] : []}
	adminItems={[{ href: '/admin', icon: '🛡️', label: 'ניהול' }, { href: '/admin/ads', icon: '📢', label: 'ניהול פרסומות' }]} userToggle={{ guest: true, admin: isRealChachmeiAdmin(currentUser), superAdmin: isSuperAdmin(currentUser) }}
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
