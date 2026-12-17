<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();

	async function remove(id: string) {
		await fetch(`/api/projects/${id}`, { method: 'DELETE' });
	}
</script>

<form method="POST" action="?/rename" use:enhance>
	<input name="title" value={data.title} />
	<button>Rename</button>
</form>
<button onclick={() => remove('p1')}>Delete</button>
