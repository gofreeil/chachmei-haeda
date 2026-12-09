<script lang="ts">
	// תיבת משוב לטופס — יושבת ממש מעל כפתור השליחה, כדי שהמשתמש יראה מה קרה
	// במקום שבו לחץ (הקורא גולל אליה עם showFeedback מ-$lib/formFeedback).
	// ריקה = לא מוצגת. `role="alert"` כדי שקוראי מסך יקראו אותה מיד.
	import type { Snippet } from 'svelte';

	let {
		id,
		kind = 'error',
		title = '',
		lines = [],
		message = '',
		children
	}: {
		id: string;
		kind?: 'error' | 'info' | 'success';
		/** כותרת קצרה, למשל "חסר למלא:" */
		title?: string;
		/** שורות (שדות עם בעיה) */
		lines?: string[];
		/** הודעה חופשית (שגיאת שרת/רשת) */
		message?: string;
		/** פעולות / הסברים נוספים (קישורים וכו') */
		children?: Snippet;
	} = $props();

	// `children` לא נספר: הוא קיים תמיד כשהתג כולל תוכן (גם כשהתוכן ריק) — התיבה
	// מוצגת רק כשיש כותרת/שורות/הודעה, והפעולות מצטרפות אליהן
	const hasContent = $derived(!!(title || lines.length || message));

	const tone = {
		error: 'bg-red-50 border-red-400 text-red-900',
		info: 'bg-amber-50 border-amber-400 text-amber-900',
		success: 'bg-green-50 border-green-500 text-green-900'
	} as const;
</script>

{#if hasContent}
	<div
		{id}
		role={kind === 'error' ? 'alert' : 'status'}
		class="ff-box rounded-xl border-2 px-3 py-2.5 text-sm font-bold leading-relaxed {tone[kind]}"
	>
		{#if title}<p class="font-black">{title}</p>{/if}
		{#if lines.length}
			<ul class="mt-1 list-disc space-y-0.5 pe-1 ps-5">
				{#each lines as line (line)}<li>{line}</li>{/each}
			</ul>
		{/if}
		{#if message}<p class:mt-1={title || lines.length}>{message}</p>{/if}
		{#if children}<div class="ff-actions mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 empty:hidden">{@render children()}</div>{/if}
	</div>
{/if}

<style>
	/* קישורי פעולה בתוך התיבה — כהים וקריאים על הרקע הבהיר */
	.ff-box :global(a),
	.ff-box :global(button.ff-link) {
		color: #1e3a8a;
		text-decoration: underline;
		font-weight: 800;
		background: none;
		border: none;
		padding: 0;
		cursor: pointer;
		font-size: inherit;
	}
</style>
