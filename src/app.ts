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

export function createApp() {
  const app = express()
  const allowedOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())

  app.disable('x-powered-by')
  app.use(helmet())
  app.use(cors({ origin: allowedOrigins, credentials: true }))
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
