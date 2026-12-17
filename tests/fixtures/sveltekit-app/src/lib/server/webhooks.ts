const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** True when `signature` is the HMAC-SHA256 of the raw body under the shared secret. */
export async function verifyBillingSignature(body: string, signature: string | null, secret: string): Promise<boolean> {
	if (!signature) return false;
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))) === signature;
}

export async function recordBillingEvent(db: D1Database, event: { id: string; type: string }) {
	await db.prepare('insert into billing_events (id, type) values (?, ?)').bind(event.id, event.type).run();
}
