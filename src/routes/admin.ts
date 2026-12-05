import { Router } from 'express'
import { z } from 'zod'
import { prisma } from '../lib/prisma.js'
import { requireAuth, requireSuperAdmin } from '../middleware/auth.js'

export const adminRouter = Router()
adminRouter.use(requireAuth, requireSuperAdmin)

adminRouter.get('/dashboard', async (_request, response) => {
  const [users, rooms, sessions, results] = await Promise.all([
    prisma.user.count(),
    prisma.room.count(),
    prisma.gameSession.count(),
    prisma.gameResult.count(),
  ])
  response.json({ users, rooms, sessions, results })
})

adminRouter.get('/users', async (request, response) => {
  const page = Math.max(1, Number(request.query.page ?? 1))
  const search = typeof request.query.search === 'string' ? request.query.search : ''
  const users = await prisma.user.findMany({
    where: search ? { OR: [{ email: { contains: search, mode: 'insensitive' } }, { displayName: { contains: search, mode: 'insensitive' } }] } : undefined,
    select: { id: true, email: true, displayName: true, role: true, status: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    skip: (page - 1) * 20,
    take: 20,
  })
  response.json({ users, page })
})

adminRouter.patch('/users/:userId/status', async (request, response) => {
  const parsed = z.object({ status: z.enum(['ACTIVE', 'LOCKED', 'DISABLED']) }).safeParse(request.body)
  if (!parsed.success) return response.status(400).json({ error: 'Invalid account status' })
  const user = await prisma.user.findUnique({ where: { id: request.params.userId } })
  if (!user) return response.status(404).json({ error: 'User not found' })
  if (user.role === 'SUPER_ADMIN') return response.status(403).json({ error: 'Super Admin cannot be locked or disabled' })
  const updated = await prisma.user.update({ where: { id: user.id }, data: { status: parsed.data.status } })
  await prisma.adminLog.create({
    data: { actorId: request.auth!.sub, action: 'UPDATE_USER_STATUS', entityType: 'User', entityId: user.id, metadata: { status: parsed.data.status } },
  })
  response.json({ user: updated })
})

adminRouter.get('/rooms', async (request, response) => {
  const page = Math.max(1, Number(request.query.page ?? 1))
  const rooms = await prisma.room.findMany({
    include: { _count: { select: { members: true } } },
    orderBy: { createdAt: 'desc' },
    skip: (page - 1) * 20,
    take: 20,
  })
  response.json({ rooms, page })
})

adminRouter.get('/logs', async (request, response) => {
  const page = Math.max(1, Number(request.query.page ?? 1))
  const logs = await prisma.adminLog.findMany({
    include: { actor: { select: { id: true, displayName: true, email: true } } },
    orderBy: { createdAt: 'desc' },
    skip: (page - 1) * 20,
    take: 20,
  })
  response.json({ logs, page })
})
