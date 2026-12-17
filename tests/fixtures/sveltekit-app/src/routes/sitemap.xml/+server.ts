export const prerender = true;

export const GET = () => new Response('<urlset />', { headers: { 'content-type': 'application/xml' } });
