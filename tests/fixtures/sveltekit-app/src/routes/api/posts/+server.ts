import { json } from '@sveltejs/kit';
import { addPost, listPosts } from '$lib/server/posts';
import { requireUser } from '$lib/server/auth';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ platform }) => {
	return json(await listPosts(platform!.env.DB), { headers: { 'cache-control': 'public, max-age=60' } });
};

export const POST: RequestHandler = async (event) => {
	requireUser(event);
	const { title } = await event.request.json();
	await addPost(event.platform!.env.DB, String(title));
	return json({ ok: true }, { status: 201 });
};
