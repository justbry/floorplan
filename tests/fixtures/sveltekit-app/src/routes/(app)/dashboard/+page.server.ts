import { fail } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	return { title: `Projects of ${user.email}` };
};

export const actions: Actions = {
	rename: async ({ request, locals }) => {
		if (!locals.session) return fail(401);
		const data = await request.formData();
		return { saved: data.get('title') };
	},
	async archive({ locals }) {
		return { ok: !!locals.session };
	}
};
