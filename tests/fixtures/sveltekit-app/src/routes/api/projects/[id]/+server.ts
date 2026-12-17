import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, locals, platform }) => {
	if (!locals.session) error(401, 'Sign in first');
	const row = await platform!.env.DB.prepare('select * from projects where id = ? and owner = ?').bind(params.id, locals.session.userId).first();
	return json(row);
};

// Reads who is signed in for the log line, but never turns anyone away.
export const PATCH: RequestHandler = async ({ params, locals, request, platform }) => {
	const who = locals.session?.email ?? 'someone';
	console.log(`${who} renamed ${params.id}`);
	const { title } = await request.json();
	await platform!.env.DB.prepare('update projects set title = ? where id = ?').bind(title, params.id).run();
	return json({ ok: true });
};

export const DELETE: RequestHandler = async ({ params, platform }) => {
	await platform!.env.DB.prepare('delete from projects where id = ?').bind(params.id).run();
	return new Response(null, { status: 204 });
};
