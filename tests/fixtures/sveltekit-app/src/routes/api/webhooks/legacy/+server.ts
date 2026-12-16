import { json } from '@sveltejs/kit';
import { recordBillingEvent } from '$lib/server/webhooks';
import type { RequestHandler } from './$types';

// Takes whatever it is sent.
export const POST: RequestHandler = async ({ request, platform }) => {
	await recordBillingEvent(platform!.env.DB, await request.json());
	return json({ received: true });
};
