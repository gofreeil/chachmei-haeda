import { getArticle } from '$lib/data/articles';
import { loadArticles } from '$lib/services/articles-service';

export const load = async ({ params }: { params: { slug: string } }) => {
	// מאמר שנוסף בפאנל קיים רק במאגר: בלי לטעון אותו כאן גוגל ראה דף ריק בשם "מאמר"
	const article = getArticle(params.slug) ?? (await loadArticles()).find((a) => a.slug === params.slug);
	return { article: article ?? null, slug: params.slug };
};
