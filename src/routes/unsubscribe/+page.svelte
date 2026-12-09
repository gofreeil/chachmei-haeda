<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { t, locale } from 'svelte-i18n';
	import { get } from 'svelte/store';
	import FormFeedback from '$lib/components/FormFeedback.svelte';
	import { enhanceErrorKey, showFeedback } from '$lib/formFeedback';

	let _loc = $state(get(locale));
	$effect(() => locale.subscribe((l) => (_loc = l)));
	const tFn = (k: string) => { void _loc; return get(t)(k) as string; };

	let { data, form } = $props();
	const status = $derived(form?.status ?? (data.valid ? 'ask' : 'invalid'));

	let loading = $state(false);
	let clientMsg = $state('');

	// תקלת רשת/שרת לא מציגה עמוד שגיאה ולא מוחקת את הדף: הכפתור חוזר, עם הסבר ליד הכפתור
	const submit: SubmitFunction = () => {
		clientMsg = '';
		loading = true;
		return async ({ result, update }) => {
			try {
				if (result.type === 'error') {
					clientMsg = tFn(enhanceErrorKey(result.error));
					await showFeedback('unsub-feedback');
					return;
				}
				await update({ reset: false });
			} finally {
				loading = false;
			}
		};
	};
</script>

<svelte:head>
	<title>הפסקת קבלת הודעות במייל</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="mx-auto max-w-md px-4 py-8 text-center" dir="rtl">
	<h1 class="mb-3 text-xl font-bold">הפסקת קבלת הודעות במייל</h1>

	{#if status === 'ask' || status === 'error'}
		<p class="mb-1">להפסיק לשלוח אליך עותקי הודעות במייל?</p>
		<p class="mb-4 text-sm opacity-70">הודעות באתר ו-SMS לא ישתנו.</p>
		<form method="POST" use:enhance={submit}>
			<input type="hidden" name="e" value={data.e} />
			<input type="hidden" name="t" value={data.t} />
			<div class="mb-3 text-right">
				<FormFeedback
					id="unsub-feedback"
					message={clientMsg || (status === 'error' ? 'יש תקלה זמנית אצלנו. הקישור תקין — נסו שוב בעוד רגע.' : '')}
				/>
			</div>
			<button
				type="submit"
				disabled={loading}
				class="rounded-xl bg-amber-600 px-5 py-2 font-bold text-white hover:bg-amber-500 disabled:cursor-wait disabled:opacity-60"
			>
				{loading ? 'שולח…' : 'כן, הפסק לשלוח'}
			</button>
		</form>
	{:else if status === 'done'}
		<p class="text-green-600" role="status">בוצע. לא נשלח אליך יותר עותקי הודעות במייל.</p>
	{:else if status === 'notFound'}
		<p role="status">לא נמצא משתמש עם כתובת המייל הזו, ולכן אין מה לבטל.</p>
	{:else}
		<p class="text-red-600" role="alert">הקישור אינו תקין או שפג תוקפו.</p>
	{/if}

	<a href="/" class="mt-5 inline-block text-sm underline">חזרה לאתר</a>
</div>
