import { error, type Handle } from '@sveltejs/kit';
import { sessionFrom } from '$lib/server/auth';

// Fills in event.locals for the handlers; turns callers away from /admin only.
export const handle: Handle = async ({ event, resolve }) => {
	event.locals.session = await sessionFrom(event.request, event.platform?.env);
	if (event.url.pathname.startsWith('/admin') && !event.locals.session) {
		error(401, 'Sign in first');
	}
	return resolve(event);
};
