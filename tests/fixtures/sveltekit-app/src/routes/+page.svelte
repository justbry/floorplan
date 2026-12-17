<script lang="ts">
	import Card from '$components/Card.svelte';
	import { onMount } from 'svelte';
	let posts = $state<{ id: string; title: string }[]>([]);
	onMount(async () => {
		posts = await (await fetch('/api/posts')).json();
	});
</script>

<h1>Notes</h1>
{#each posts as p}<Card title={p.title} />{/each}
