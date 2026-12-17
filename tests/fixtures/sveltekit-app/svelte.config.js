import adapter from '@sveltejs/adapter-cloudflare';

export default {
	kit: {
		adapter: adapter(),
		alias: { $components: 'src/components', '$shared/*': './src/lib/server/*' }
	}
};
