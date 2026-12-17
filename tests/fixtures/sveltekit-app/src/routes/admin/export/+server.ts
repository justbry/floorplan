import type { RequestHandler } from './$types';

// hooks.server.ts turns callers away from everything under /admin.
export const GET: RequestHandler = async ({ platform }) => {
	const rows = await platform!.env.DB.prepare('select * from projects').all();
	return new Response(JSON.stringify(rows.results));
};
