import { createServer } from 'node:http'
import { Server } from 'socket.io'
import { createApp } from './app.js'
import { prisma } from './lib/prisma.js'
import { verifyAccessToken } from './lib/tokens.js'
import { createSocketCorsOptions, isOriginAllowed } from './lib/cors.js'

const port = Number(process.env.PORT ?? 4000)
const app = createApp()
const httpServer = createServer(app)

const io = new Server(httpServer, {
  cors: createSocketCorsOptions(),
  allowRequest: (request, callback) => {
    callback(null, isOriginAllowed(request.headers.origin))
  },
})

io.on('connection', (socket) => {
  const rawToken = typeof socket.handshake.auth.token === 'string'
    ? socket.handshake.auth.token.replace(/^Bearer\s+/i, '')
    : ''
  let authenticatedUserId: string | null = null

  if (rawToken) {
    try {
      const claims = verifyAccessToken(rawToken)
      void prisma.user.findUnique({
        where: { id: claims.sub },
        select: { id: true, status: true },
      }).then((user) => {
        if (user?.status === 'ACTIVE') authenticatedUserId = user.id
      })
    } catch {
      authenticatedUserId = null
    }
  }

  socket.emit('server.ready', { socketId: socket.id })

  socket.on('room.join', async (payload, callback) => {
    const roomId = typeof payload?.roomId === 'string' ? payload.roomId : ''
    const room = await prisma.room.findUnique({
      where: { id: roomId },
      include: { members: true },
    })
    if (!room) return callback?.({ error: 'Room not found' })

    if (payload?.spectator === true) {
      if (room.visibility !== 'PUBLIC') return callback?.({ error: 'Private rooms do not allow public spectators' })
      await socket.join(`room:${room.id}`)
      socket.data.spectator = true
      return callback?.({ ok: true, spectator: true })
    }

    if (!authenticatedUserId) return callback?.({ error: 'Authentication required' })
    const member = room.members.find((entry) => entry.userId === authenticatedUserId && !entry.leftAt)
    if (!member) return callback?.({ error: 'Room membership required' })
    await socket.join(`room:${room.id}`)
    socket.data.userId = authenticatedUserId
    callback?.({ ok: true, member: true })
  })

  socket.on('room.leave', async (payload) => {
    const roomId = typeof payload?.roomId === 'string' ? payload.roomId : ''
    if (roomId) await socket.leave(`room:${roomId}`)
  })

  socket.on('room.start', async (payload, callback) => {
    const roomId = typeof payload?.roomId === 'string' ? payload.roomId : ''
    const room = await prisma.room.findUnique({ where: { id: roomId } })
    if (!room) return callback?.({ error: 'Room not found' })
    if (!authenticatedUserId) return callback?.({ error: 'Authentication required' })
    if (room.ownerId !== authenticatedUserId) return callback?.({ error: 'Only the room owner can start play' })
    if (room.status === 'PLAYING') return callback?.({ error: 'A session is already active' })
    callback?.({ ok: true })
  })
})

httpServer.listen(port, () => {
  console.log(`Puzzle Game API listening on port ${port}`)
})
