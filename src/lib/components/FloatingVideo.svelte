<script lang="ts">
	// ─────────────────────────────────────────────────────────────
	// נגן סרטון צף ("מה זה?"). נפתח באמצע המסך בגודל בינוני, ומשם:
	//   • גלילה למטה (יותר מ-SHRINK_AT ממקום הפתיחה) מקטינה אותו לפינה
	//     השמאלית התחתונה, כדי שאפשר יהיה לראות את שאר הדף;
	//   • חזרה אל מקום הפתיחה מחזירה אותו לאמצע;
	//   • כפתור הקטנה/הגדלה מחליף ידנית. הקטנה ידנית נשארת עד הגדלה ידנית,
	//     והגדלה ידנית הופכת את מקום הגלילה הנוכחי לנקודת הפתיחה החדשה.
	// בלי מסך כהה ובלי נעילת גלילה: הדף נשאר גלוי ושמיש מאחורי הנגן.
	//
	// הקובץ מנוגן ישירות ב-<video> ולא דרך ה-embed של הטלוויזיה: בתוך iframe של
	// אתר אחר הדפדפן (בעיקר באייפון) מכריח התחלה על שקט. כאן play() נקרא מתוך
	// הלחיצה עצמה, ולכן הסרטון מתחיל עם קול. מעתיק את הנגן החי של אתר index.
	//
	// הצבעים בסגנון מקומי ולא במחלקות Tailwind: ה-app.css של האתר הופך בגלובלי
	// text-white / bg-gray-900 לגווני קרם, והמשטח הכהה כאן חייב להישאר כהה.
	// ─────────────────────────────────────────────────────────────
	import { onMount } from 'svelte';
	import { scale } from 'svelte/transition';

	let {
		src,
		poster = '',
		title,
		onclose
	}: { src: string; poster?: string; title: string; onclose: () => void } = $props();

	/** כמה פיקסלים של גלילה למטה ממקום הפתיחה עד שהנגן מתקטן */
	const SHRINK_AT = 120;
	/** חזרה לטווח הזה ממקום הפתיחה מחזירה אותו לאמצע */
	const RESTORE_AT = 40;

	let video = $state<HTMLVideoElement>();
	let small = $state(false);
	/** מקום הגלילה שממנו נמדדת הגלילה למטה. -Infinity = הוקטן ידנית. */
	let anchorY = 0;

	onMount(() => {
		anchorY = window.scrollY;
	});

	function onScroll() {
		const down = window.scrollY - anchorY;
		if (!small && down > SHRINK_AT) small = true;
		else if (small && down < RESTORE_AT) small = false;
	}

	function toggleSize() {
		small = !small;
		anchorY = small ? -Infinity : window.scrollY;
	}

	/**
	 * נקרא מתוך הלחיצה שפתחה את הנגן, באותה מחסנית (אחרי flushSync), וזה
	 * מה שמאפשר קול מההתחלה. אם הדפדפן חוסם בכל זאת, הסרטון מתנגן בשקט
	 * וכפתור הקול נמצא בפקדים.
	 */
	export function play() {
		const el = video;
		if (!el) return;
		el.muted = false;
		el.play()?.catch(() => {
			el.muted = true;
			el.play()?.catch(() => {});
		});
	}

	/**
	 * מעביר את הנגן ל-<body>. הכפתור יכול לשבת בתוך אב עם transform (תג בפינת
	 * באנר), ואב כזה הופך position:fixed ליחסי אליו וכולא את ה-z-index: הנגן
	 * נפתח לא באמצע המסך ומוסתר מאחורי אלמנטים אחרים בדף.
	 */
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape') onclose();
	}
</script>

<svelte:window onkeydown={onKey} onscroll={onScroll} />

<div use:portal role="dialog" aria-label={title} class="fv" class:small dir="rtl" transition:scale={{ start: 0.96, duration: 180 }}>
	<div class="fv-bar">
		<span class="fv-title">{title}</span>
		<button
			type="button"
			onclick={toggleSize}
			aria-label={small ? 'הגדל' : 'הקטן'}
			title={small ? 'הגדל' : 'הקטן'}
			class="fv-btn"
		>
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				{#if small}
					<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
				{:else}
					<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
				{/if}
			</svg>
		</button>
		<button type="button" onclick={onclose} aria-label="סגור" title="סגור" class="fv-btn">
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
				<path d="M6 6l12 12M18 6 6 18" />
			</svg>
		</button>
	</div>
	<!-- svelte-ignore a11y_media_has_caption -->
	<video bind:this={video} {src} {poster} controls playsinline preload="metadata"></video>
</div>

<style>
	/* אמצע המסך, גודל בינוני */
	.fv {
		position: fixed;
		z-index: 1250;
		left: 50%;
		top: 50%;
		translate: -50% -50%;
		/* הרוחב מוגבל גם בגובה המסך (יחס 16:9), כדי שהנגן לא יחרוג ממנו */
		width: min(46rem, 92vw, calc((100vh - 5rem) * 16 / 9));
		width: min(46rem, 92vw, calc((100dvh - 5rem) * 16 / 9));
		overflow: hidden;
		border-radius: 0.75rem;
		border: 1px solid rgba(255, 255, 255, 0.1);
		background: #111827;
		box-shadow:
			0 24px 64px -12px rgba(0, 0, 0, 0.9),
			0 0 0 1px rgba(255, 255, 255, 0.04);
		transition:
			left 0.3s ease,
			top 0.3s ease,
			translate 0.3s ease,
			width 0.3s ease;
	}

	/* מוקטן: הפינה השמאלית התחתונה (פיזית, גם ב-RTL) */
	.fv.small {
		left: 0.75rem;
		top: calc(100% - 0.75rem - env(safe-area-inset-bottom));
		translate: 0 -100%;
		width: min(22rem, 64vw);
	}

	@media (min-width: 640px) {
		.fv.small {
			left: 1rem;
			top: calc(100% - 1rem);
		}
	}

	.fv-bar {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.25rem 0.25rem 0.25rem 0.25rem;
		padding-inline-start: 0.75rem;
	}

	.fv-title {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.75rem;
		font-weight: 600;
		color: #e5e7eb;
	}

	.fv-btn {
		flex-shrink: 0;
		border-radius: 9999px;
		padding: 0.25rem;
		color: #9ca3af;
		transition:
			background-color 0.15s,
			color 0.15s;
	}
	.fv-btn:hover {
		background: rgba(255, 255, 255, 0.1);
		color: #fff;
	}
	.fv-btn svg {
		display: block;
		width: 1rem;
		height: 1rem;
	}

	video {
		display: block;
		width: 100%;
		aspect-ratio: 16 / 9;
		background: #000;
	}

	@media (prefers-reduced-motion: reduce) {
		.fv {
			transition: none;
		}
	}
</style>
