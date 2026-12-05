import crypto from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { prisma } from '../lib/prisma.js'
import { requireAuth } from '../middleware/auth.js'

export const roomsRouter = Router()
roomsRouter.use(requireAuth)

function roomCode() {
  return crypto.randomBytes(4).toString('hex').slice(0, 6).toUpperCase()
}

const createSchema = z.object({
  name: z.string().trim().min(2).max(50),
  visibility: z.enum(['PUBLIC', 'PRIVATE']).default('PUBLIC'),
})

roomsRouter.post('/', async (request, response) => {
  const parsed = createSchema.safeParse(request.body)
  if (!parsed.success) return response.status(400).json({ error: 'Invalid room data', details: parsed.error.flatten() })

  let code = roomCode()
  while (await prisma.room.findUnique({ where: { code } })) code = roomCode()

  const room = await prisma.$transaction(async (tx) => {
    const created = await tx.room.create({
      data: {
        code,
        name: parsed.data.name,
        visibility: parsed.data.visibility,
        ownerId: request.auth!.sub,
        members: { create: { userId: request.auth!.sub } },
      },
    })
    return created
  })
  response.status(201).json({ room })
})

roomsRouter.get('/', async (_request, response) => {
  const rooms = await prisma.room.findMany({
    where: { visibility: 'PUBLIC', status: { in: ['WAITING', 'READY', 'PLAYING'] } },
    include: { _count: { select: { members: true } } },
    orderBy: { createdAt: 'desc' },
    take: 50,
  })
  response.json({ rooms })
})

roomsRouter.get('/:roomId', async (request, response) => {
  const room = await prisma.room.findUnique({
    where: { id: request.params.roomId },
    include: {
      members: { include: { user: { select: { id: true, displayName: true, avatarUrl: true } } } },
    },
  })
  if (!room) return response.status(404).json({ error: 'Room not found' })
  const member = room.members.some((entry) => entry.userId === request.auth!.sub)
  if (room.visibility === 'PRIVATE' && !member) return response.status(403).json({ error: 'Private room access denied' })
  response.json({ room })
})

roomsRouter.post('/:roomId/join', async (request, response) => {
  const room = await prisma.room.findUnique({
    where: { id: request.params.roomId },
    include: { _count: { select: { members: true } }, members: true },
  })
  if (!room) return response.status(404).json({ error: 'Room not found' })
  if (room.status === 'COMPLETED' || room.status === 'CANCELLED') {
    return response.status(409).json({ error: 'Room is closed' })
  }
  if (room.visibility === 'PRIVATE') return response.status(403).json({ error: 'Private room requires an invitation or room code' })
  if (room._count.members >= 50) return response.status(409).json({ error: 'Room member limit reached' })

  await prisma.roomMember.upsert({
    where: { roomId_userId: { roomId: room.id, userId: request.auth!.sub } },
    update: { leftAt: null },
    create: { roomId: room.id, userId: request.auth!.sub },
  })
  response.json({ roomId: room.id })
})

roomsRouter.post('/join-code/:code', async (request, response) => {
  const room = await prisma.room.findUnique({
    where: { code: request.params.code.trim().toUpperCase() },
    include: { _count: { select: { members: true } } },
  })
  if (!room) return response.status(404).json({ error: 'Room not found' })
  if (room._count.members >= 50) return response.status(409).json({ error: 'Room member limit reached' })
  if (room.status === 'COMPLETED' || room.status === 'CANCELLED') {
    return response.status(409).json({ error: 'Room is closed' })
  }
  await prisma.roomMember.upsert({
    where: { roomId_userId: { roomId: room.id, userId: request.auth!.sub } },
    update: { leftAt: null },
    create: { roomId: room.id, userId: request.auth!.sub },
  })
  response.json({ roomId: room.id })
})

async function requireOwner(request: Parameters<typeof roomsRouter.use>[0] extends never ? never : any, response: any) {
  const room = await prisma.room.findUnique({ where: { id: request.params.roomId } })
  if (!room) return null
  if (room.ownerId !== request.auth!.sub) {
    response.status(403).json({ error: 'Only the room owner can perform this action' })
    return null
  }
  return room
}

roomsRouter.patch('/:roomId', async (request, response) => {
  const room = await requireOwner(request, response)
  if (!room) return
  if (room.status === 'PLAYING') return response.status(409).json({ error: 'Room configuration cannot change during play' })
  const parsed = z.object({
    name: z.string().trim().min(2).max(50).optional(),
    visibility: z.enum(['PUBLIC', 'PRIVATE']).optional(),
  }).safeParse(request.body)
  if (!parsed.success) return response.status(400).json({ error: 'Invalid room configuration' })

  const updated = await prisma.room.update({
    where: { id: room.id },
    data: parsed.data,
  })
  response.json({ room: updated })
})

roomsRouter.delete('/:roomId/leave', async (request, response) => {
  const room = await prisma.room.findUnique({
    where: { id: request.params.roomId },
    include: { members: { where: { leftAt: null }, orderBy: { joinedAt: 'asc' } } },
  })
  if (!room) return response.status(404).json({ error: 'Room not found' })

  await prisma.roomMember.updateMany({
    where: { roomId: room.id, userId: request.auth!.sub, leftAt: null },
    data: { leftAt: new Date() },
  })

  if (room.ownerId === request.auth!.sub) {
    const successor = room.members.find((member) => member.userId !== request.auth!.sub)
    if (successor) {
      await prisma.room.update({ where: { id: room.id }, data: { ownerId: successor.userId } })
    } else {
      await prisma.room.update({ where: { id: room.id }, data: { status: 'CANCELLED' } })
    }
  }
  response.status(204).send()
})
