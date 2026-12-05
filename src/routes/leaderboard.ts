import { Router } from 'express'
import { prisma } from '../lib/prisma.js'
import { requireAuth } from '../middleware/auth.js'

export const leaderboardRouter = Router()

leaderboardRouter.get('/global', async (request, response) => {
  const levelId = typeof request.query.levelId === 'string' ? request.query.levelId : undefined
  const results = await prisma.gameResult.findMany({
    where: { valid: true, ...(levelId ? { levelId } : {}) },
    orderBy: [{ elapsedMs: 'asc' }, { completedAt: 'asc' }],
    include: { user: { select: { id: true, displayName: true, avatarUrl: true } } },
    take: 100,
  })
  response.json({ entries: results })
})

leaderboardRouter.get('/rooms/:roomId', requireAuth, async (request, response) => {
  const roomId = typeof request.params.roomId === 'string' ? request.params.roomId : ''
  const room = await prisma.room.findUnique({ where: { id: roomId } })
  if (!room) return response.status(404).json({ error: 'Room not found' })
  const levelId = typeof request.query.levelId === 'string' ? request.query.levelId : undefined
  const results = await prisma.gameResult.findMany({
    where: {
      valid: true,
      ...(levelId ? { levelId } : {}),
      session: { roomId: room.id },
    },
    orderBy: [{ elapsedMs: 'asc' }, { completedAt: 'asc' }],
    include: { user: { select: { id: true, displayName: true, avatarUrl: true } } },
    take: 100,
  })
  response.json({ entries: results })
})
