<script lang="ts">
	// כפתור "▶ מה זה?" שפותח סרטון הסבר קצר בנגן צף (FloatingVideo). הפורמט הקבוע
	// של הרשת: לחיצה (וגם ריחוף בעכבר), ו-title עם אורך הסרטון בטולטיפ.
	// הסרטון הוא קובץ MP4 ישיר מהטלוויזיה (tv.gofreeil.com), לא embed — כדי שיתחיל עם קול.
	import { flushSync } from 'svelte';
	import FloatingVideo from './FloatingVideo.svelte';

	let {
		src,
		poster = '',
		title,
		duration = ''
	}: {
		src: string;
		poster?: string;
		/** כותרת הנגן */
		title: string;
		/** אורך הסרטון, m:ss — לטולטיפ */
		duration?: string;
	} = $props();

	let open = $state(false);
	let player = $state<{ play: () => void }>();

	/** הנגן נבנה ומנגן באותה לחיצה (flushSync), רק כך הדפדפן מאשר קול מההתחלה. */
	function openVideo() {
		if (!open) {
			open = true;
			flushSync();
		}
		// גם כשכבר פתוח (נפתח בריחוף על שקט): הלחיצה מפעילה את הקול
		player?.play();
	}

	/**
	 * בעכבר הנגן נפתח ומתנגן כבר בריחוף (בנייד אין ריחוף, שם נשארת הלחיצה).
	 * בלי לחיצה הדפדפן עלול לחסום קול; אז play() נופל לניגון בשקט.
	 */
	function onHover(e: PointerEvent) {
		if (e.pointerType === 'mouse' && !open) openVideo();
	}
</script>

<button
	type="button"
	onclick={openVideo}
	onpointerenter={onHover}
	title={duration ? `סרטון הסבר קצר · ${duration}` : 'סרטון הסבר קצר'}
	aria-haspopup="dialog"
	class="wii"
>
	<span class="wii-dot">
		<!-- משולש "נגן" — תמיד פונה ימינה, גם ב-RTL (כמו פקדי מדיה) -->
		<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" /></svg>
	</span>
	מה זה?
</button>

{#if open}
	<FloatingVideo bind:this={player} {src} {poster} {title} onclose={() => (open = false)} />
{/if}

<style>
	.wii {
		display: inline-flex;
		flex-shrink: 0;
		align-items: center;
		gap: 0.375rem;
		font-size: 0.75rem;
		font-weight: 500;
		color: #4b5563;
		transition: color 0.15s;
	}
	.wii-dot {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 1.5rem;
		height: 1.5rem;
		border-radius: 9999px;
		border: 1px solid currentColor;
		transition: color 0.15s;
	}
	.wii-dot svg {
		width: 0.75rem;
		height: 0.75rem;
	}
	.wii:hover {
		color: #c2410c;
	}
</style>
