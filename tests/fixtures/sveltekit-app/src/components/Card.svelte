<script lang="ts">
	import Button from '$lib/components/Button.svelte';
	let { title }: { title: string } = $props();
</script>

<section><h2>{title}</h2><Button label="Open" /></section>
