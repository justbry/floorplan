import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, platform }) => {
	const object = await platform!.env.FILES.get(params.path);
	if (!object) error(404, 'Not found');
	return new Response(object.body);
};
