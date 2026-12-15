import { Router } from 'express';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { notifications } from '../db/schema';
import { idParam, paginationSchema, parse } from '../lib/validate';
import { authOf } from '../http/util';
import { requireAuth } from '../http/auth';

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get('/', async (req, res) => {
  const a = authOf(req);
  const p = parse(paginationSchema, req.query);
  const unreadOnly = req.query.unread === 'true';
  const where = and(eq(notifications.userId, a.user.id), unreadOnly ? isNull(notifications.readAt) : undefined);
  const rows = await getDb().select().from(notifications).where(where).orderBy(desc(notifications.id)).limit(p.pageSize).offset((p.page - 1) * p.pageSize);
  const [{ unread }] = await getDb()
    .select({ unread: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, a.user.id), isNull(notifications.readAt)));
  res.json({ rows, unread: Number(unread), page: p.page, pageSize: p.pageSize });
});

notificationsRouter.get('/unread-count', async (req, res) => {
  const a = authOf(req);
  const [{ unread }] = await getDb()
    .select({ unread: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, a.user.id), isNull(notifications.readAt)));
  res.json({ unread: Number(unread) });
});

notificationsRouter.post('/:id/read', async (req, res) => {
  const a = authOf(req);
  await getDb()
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.id, parse(idParam, req.params.id)), eq(notifications.userId, a.user.id)));
  res.json({ ok: true });
});

notificationsRouter.post('/read-all', async (req, res) => {
  const a = authOf(req);
  await getDb().update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, a.user.id), isNull(notifications.readAt)));
  res.json({ ok: true });
});
