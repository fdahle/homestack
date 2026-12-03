// The link API for Start, server to server (kit/links.js): over a shared Docker network, never
// through the login proxy, so it comes before the login and the token is the key (LINK_TOKEN,
// or the one from HOMESTACK_LINK_SECRET). There is one library, so `?user=` is ignored.
//
//   GET /api/link/today
//   → { next: post | null, fresh: [post], fresh_count, starred: [post], starred_count }
//     post: { id, title, blog, published, url }
//   next: the next unread post of the blog you read in last ("Weiterlesen"); fresh: new posts
//   since the blogs were imported, the newest first (at most 4); starred: read-later posts,
//   oldest first (at most 2). A post shows in one list only. url is the post itself.
//
//   POST /api/link/done  { id }    marks the post read → the card again, + undo: { id }
//   POST /api/link/undo  { undo }  unread again
//
//   GET /api/link/search?q=<text>
//   → { hits: [{ id, title, detail, path, url? }], more }
//   Start's search over all the apps: blogs by name (id 'blog-<id>', detail: how many posts are
//   unread, else the blog's host) and posts by title, not the ignored ones (id 'post-<id>', detail:
//   the blog, + "gelesen" once read; url: the post itself), unread before read; path opens the
//   blog here. Case, accents and umlauts don't matter; at most 6, the name starting with q first;
//   more: how many further ones match. q from 2 to 100 characters, else a 400 (bad_query).

import { BadRequest } from './kit/errors.js';
import { linkTokens, mountLink, mountLinkAction } from './kit/links.js';

const post = (a, blog = a.blog_name) => ({ id: a.id, title: a.title, blog: blog || '', published: a.published || null, url: a.url });

export function mountLinkApi(app, { store, token = process.env.LINK_TOKEN || '' }) {
  const tokens = linkTokens(token, { id: 'backlog' });

  function card() {
    const lastBlog = store.lastReadBlogId();
    const nextRow = lastBlog ? store.nextUnread(lastBlog) : null;
    const next = nextRow ? post(nextRow, store.getBlog(lastBlog)?.name) : null;
    const taken = new Set(next ? [next.id] : []);
    const pick = (rows, n) => rows.filter((a) => !taken.has(a.id)).slice(0, n).map((a) => {
      taken.add(a.id);
      return post(a);
    });
    const fresh = pick(store.newArticles(10), 4);
    const starred = pick(store.starredArticles(10), 2);
    const counts = store.unreadCounts();
    return { next, fresh, fresh_count: counts.fresh, starred, starred_count: counts.starred };
  }

  mountLink(app, '/api/link/today', () => card(), { tokens });

  mountLink(app, '/api/link/search', (req) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2 || q.length > 100) throw new BadRequest('bad_query');
    return store.searchAll(q);
  }, { tokens });

  const unreadPost = (id) => {
    const article = Number.isInteger(id) && id > 0 ? store.getArticle(id) : null;
    if (!article) throw new BadRequest('bad_post');
    return article;
  };

  mountLinkAction(app, '/api/link/done', (req) => {
    const article = unreadPost(req.body.id);
    if (article.read_at) throw new BadRequest('bad_post');
    store.setArticleFlags(article.id, { read: true });
    return { ...card(), undo: { id: article.id } };
  }, { tokens });

  mountLinkAction(app, '/api/link/undo', (req) => {
    const article = unreadPost(req.body.undo?.id);
    store.setArticleFlags(article.id, { read: false });
    return card();
  }, { tokens });
}
