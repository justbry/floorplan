export type Post = { id: string; title: string };

export async function listPosts(db: D1Database): Promise<Post[]> {
	return (await db.prepare('select id, title from posts order by id desc limit 50').all<Post>()).results;
}

export async function addPost(db: D1Database, title: string) {
	await db.prepare('insert into posts (title) values (?)').bind(title).run();
}
