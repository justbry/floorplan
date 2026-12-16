import { json } from '@sveltejs/kit';
import { recordBillingEvent, verifyBillingSignature } from '$shared/webhooks';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, platform }) => {
	const body = await request.text();
	const ok = await verifyBillingSignature(body, request.headers.get('x-billing-signature'), platform!.env.WEBHOOK_SECRET);
	if (!ok) return json({ error: 'bad signature' }, { status: 400 });
	await recordBillingEvent(platform!.env.DB, JSON.parse(body));
	return json({ received: true });
};
