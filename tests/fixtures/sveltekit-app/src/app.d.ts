declare global {
	namespace App {
		interface Locals {
			session: { userId: string; email: string } | null;
		}
		interface Platform {
			env: { CACHE: KVNamespace; DB: D1Database; FILES: R2Bucket; WEBHOOK_SECRET: string };
		}
	}
}
export {};
