import { Router } from 'express'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { requireAuth } from '../middleware/auth.js'

export const gameRouter = Router()
gameRouter.use(requireAuth)

gameRouter.post('/sessions', async (request, response) => {
  const parsed = z.object({
    mode: z.enum(['SOLO', 'COMPETITION']),
    roomId: z.string().optional(),
    levelId: z.string(),
    imageId: z.string(),
  }).safeParse(request.body)
  if (!parsed.success) return response.status(400).json({ error: 'Invalid session data' })

  const level = await prisma.level.findUnique({ where: { id: parsed.data.levelId } })
  const image = await prisma.image.findUnique({ where: { id: parsed.data.imageId } })
  if (!level?.enabled || !image || image.status !== 'VISIBLE') {
    return response.status(400).json({ error: 'Level or image is unavailable' })
  }
  if (await prisma.gameParticipant.findFirst({
    where: { userId: request.auth!.sub, status: { in: ['WAITING', 'READY', 'PLAYING'] }, session: { status: { in: ['WAITING', 'PLAYING'] } } },
  })) {
    return response.status(409).json({ error: 'A game session is already active' })
  }

  if (parsed.data.mode === 'SOLO') {
    const session = await prisma.$transaction(async (tx) => {
      const created = await tx.gameSession.create({
        data: {
          mode: 'SOLO',
          roomId: parsed.data.roomId,
          levelId: level.id,
          imageId: image.id,
          status: 'PLAYING',
          startedAt: new Date(),
          participants: { create: { userId: request.auth!.sub, status: 'PLAYING', startedAt: new Date() } },
        },
        include: { participants: true },
      })
      if (parsed.data.roomId) {
        await tx.room.update({ where: { id: parsed.data.roomId }, data: { status: 'PLAYING' } })
      }
      return created
    })
    return response.status(201).json({ session })
  }

  if (!parsed.data.roomId) return response.status(400).json({ error: 'Competition requires a room' })
  const room = await prisma.room.findUnique({
    where: { id: parsed.data.roomId },
    include: { members: { where: { leftAt: null } } },
  })
  if (!room || room.ownerId !== request.auth!.sub) {
    return response.status(403).json({ error: 'Only the room owner can start competition' })
  }
  if (room.status === 'PLAYING') return response.status(409).json({ error: 'Room already has an active session' })

  const startedAt = new Date()
  const session = await prisma.$transaction(async (tx) => {
    await tx.room.update({ where: { id: room.id }, data: { status: 'PLAYING' } })
    return tx.gameSession.create({
      data: {
        mode: 'COMPETITION',
        roomId: room.id,
        levelId: level.id,
        imageId: image.id,
        status: 'PLAYING',
        startedAt,
        participants: {
          create: room.members.map((member) => ({
            userId: member.userId,
            status: 'PLAYING',
            startedAt,
          })),
        },
      },
      include: { participants: true },
    })
  })
  response.status(201).json({ session })
})

gameRouter.post('/sessions/:sessionId/events', async (request, response) => {
  const parsed = z.object({
    type: z.enum(['MOVE', 'PLACE']),
    sequence: z.number().int().min(1),
    payload: z.record(z.string(), z.unknown()).refine((payload) => Object.keys(payload).length <= 20),
  }).safeParse(request.body)
  if (!parsed.success) return response.status(400).json({ error: 'Invalid game event' })

  const participant = await prisma.gameParticipant.findUnique({
    where: { sessionId_userId: { sessionId: request.params.sessionId, userId: request.auth!.sub } },
  })
  if (!participant || participant.status === 'COMPLETED' || participant.status === 'CANCELLED') {
    return response.status(409).json({ error: 'Participant is not active in this session' })
  }
  const session = await prisma.gameSession.findUnique({ where: { id: request.params.sessionId } })
  if (!session || session.status !== 'PLAYING') return response.status(409).json({ error: 'Session is not active' })

  try {
    await prisma.gameEvent.create({
      data: {
        sessionId: session.id,
        participantId: participant.id,
        type: parsed.data.type,
        sequence: parsed.data.sequence,
        payload: parsed.data.payload as Prisma.InputJsonValue,
      },
    })
  } catch {
    return response.status(409).json({ error: 'Duplicate or invalid event sequence' })
  }
  response.status(201).json({ recorded: true })
})

gameRouter.post('/sessions/:sessionId/complete', async (request, response) => {
  const parsed = z.object({
    placements: z.array(z.object({
      pieceIndex: z.number().int().min(0),
      targetIndex: z.number().int().min(0),
    })).min(1),
  }).safeParse(request.body)
  if (!parsed.success) return response.status(400).json({ error: 'Invalid completion data' })

  const session = await prisma.gameSession.findUnique({
    where: { id: request.params.sessionId },
    include: { level: true, participants: true },
  })
  if (!session || session.status !== 'PLAYING' || !session.startedAt) {
    return response.status(409).json({ error: 'Session is not active' })
  }
  const participant = session.participants.find((entry) => entry.userId === request.auth!.sub)
  if (!participant || participant.status === 'COMPLETED') {
    return response.status(409).json({ error: 'Participant already completed or is not in this session' })
  }

  const pieceCount = session.level.gridColumns * session.level.gridRows
  const pieceIndexes = parsed.data.placements.map((entry) => entry.pieceIndex)
  const targetIndexes = parsed.data.placements.map((entry) => entry.targetIndex)
  const uniquePieces = new Set(pieceIndexes).size === pieceCount
  const uniqueTargets = new Set(targetIndexes).size === pieceCount
  const complete = parsed.data.placements.length === pieceCount
    && uniquePieces
    && uniqueTargets
    && parsed.data.placements.every((entry) => entry.pieceIndex === entry.targetIndex)

  const elapsedMs = Math.max(0, Date.now() - session.startedAt.getTime())
  if (!complete) {
    await prisma.adminLog.create({
      data: {
        actorId: request.auth!.sub,
        action: 'INVALID_Puzzle_COMPLETION',
        entityType: 'GameSession',
        entityId: session.id,
        metadata: { placements: parsed.data.placements.length, pieceCount },
      },
    })
    return response.status(400).json({ error: 'Completion data is invalid' })
  }

  const result = await prisma.$transaction(async (tx) => {
    const created = await tx.gameResult.create({
      data: {
        sessionId: session.id,
        participantId: participant.id,
        userId: request.auth!.sub,
        levelId: session.levelId,
        elapsedMs,
        valid: true,
        completedAt: new Date(),
      },
    })
    await tx.gameParticipant.update({
      where: { id: participant.id },
      data: { status: 'COMPLETED' },
    })
    return created
  })

  if (session.mode === 'SOLO') {
    await prisma.gameSession.update({
      where: { id: session.id },
      data: { status: 'COMPLETED', endedAt: new Date() },
    })
  }
  response.json({ result })
})
