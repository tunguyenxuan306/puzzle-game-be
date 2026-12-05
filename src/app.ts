import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import rateLimit from 'express-rate-limit'
import { authRouter } from './routes/auth.js'
import { roomsRouter } from './routes/rooms.js'
import { gameRouter } from './routes/game.js'
import { leaderboardRouter } from './routes/leaderboard.js'
import { adminRouter } from './routes/admin.js'
import { contentRouter } from './routes/content.js'
import { prisma } from './lib/prisma.js'
import { isCredentialedAuthPath, isOriginAllowed } from './lib/cors.js'

export function createApp() {
  const app = express()

  app.disable('x-powered-by')
  app.use(helmet())
  app.use((request, response, next) => {
    const origin = request.get('Origin')
    if (origin && !isOriginAllowed(origin)) {
      return response.status(403).json({ error: 'Origin not allowed' })
    }
    next()
  })
  app.use(cors((request, callback) => {
    const origin = request.get('Origin')
    callback(null, {
      origin: origin && isOriginAllowed(origin) ? origin : false,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type'],
      credentials: isCredentialedAuthPath(request.path),
      optionsSuccessStatus: 204,
    })
  }))
  app.use(express.json({ limit: '1mb' }))
  app.use(cookieParser())
  app.use('/api/v1/auth', rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
  }))

  app.get('/health', (_request, response) => {
    response.json({ status: 'ok', service: 'puzzle-game-api' })
  })

  app.get('/ready', async (_request, response) => {
    try {
      await prisma.$queryRaw`SELECT 1`
      response.json({ status: 'ready' })
    } catch {
      console.warn('Readiness check failed: database query unavailable')
      response.status(503).json({ status: 'not_ready' })
    }
  })

  app.get('/api/v1', (_request, response) => {
    response.json({ name: 'Puzzle Game API', version: 'v1' })
  })
  app.use('/api/v1/auth', authRouter)
  app.use('/api/v1/rooms', roomsRouter)
  app.use('/api/v1/game', gameRouter)
  app.use('/api/v1/leaderboard', leaderboardRouter)
  app.use('/api/v1/admin', adminRouter)
  app.use('/api/v1', contentRouter)

  app.use((_request, response) => {
    response.status(404).json({ error: 'Not found' })
  })

  return app
}
