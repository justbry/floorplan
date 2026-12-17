<script lang="ts">
	import Button from '$lib/components/Button.svelte';
	import { page } from '$app/state';
	let { children } = $props();
</script>

<nav><Button label={page.url.pathname} /></nav>
{@render children()}
