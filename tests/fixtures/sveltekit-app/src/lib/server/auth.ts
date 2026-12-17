import { error, type RequestEvent } from '@sveltejs/kit';

export async function sessionFrom(request: Request, env: App.Platform['env'] | undefined) {
	const token = request.headers.get('cookie')?.match(/sid=([^;]+)/)?.[1];
	if (!token || !env) return null;
	const row = await env.DB.prepare('select user_id, email from sessions where id = ?').bind(token).first<{ user_id: string; email: string }>();
	return row ? { userId: row.user_id, email: row.email } : null;
}

/** The signed-in user, or a 401. */
export function requireUser(event: RequestEvent) {
	if (!event.locals.session) error(401, 'Sign in first');
	return event.locals.session;
}
