import argon2 from 'argon2'
import type { Response, Router } from 'express'
import { Router as createRouter } from 'express'
import { z } from 'zod'
import { OAuth2Client } from 'google-auth-library'
import { prisma } from '../lib/prisma.js'
import { requireAuth } from '../middleware/auth.js'
import { createRefreshToken, hashRefreshToken, signAccessToken } from '../lib/tokens.js'

export const authRouter: Router = createRouter()

const registerSchema = z.object({
  email: z.email().transform((value) => value.trim().toLowerCase()),
  password: z.string().min(10).max(72),
  displayName: z.string().trim().min(2).max(40),
})

const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(1).max(72),
})

function refreshCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/api/v1/auth',
    maxAge: 30 * 24 * 60 * 60 * 1000,
  }
}

async function issueSession(response: Response, userId: string, role: 'USER' | 'SUPER_ADMIN') {
  const plainToken = createRefreshToken()
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
  await prisma.refreshToken.create({
    data: { userId, tokenHash: hashRefreshToken(plainToken), expiresAt },
  })
  const accessToken = signAccessToken({ sub: userId, role, status: 'ACTIVE' })
  response.cookie('refresh_token', plainToken, refreshCookieOptions())
  return accessToken
}

authRouter.post('/register', async (request, response) => {
  const parsed = registerSchema.safeParse(request.body)
  if (!parsed.success) return response.status(400).json({ error: 'Invalid registration data', details: parsed.error.flatten() })
  const { email, password, displayName } = parsed.data

  const existing = await prisma.user.findUnique({ where: { email } })
  if (existing) return response.status(409).json({ error: 'Email is already registered' })

  const passwordHash = await argon2.hash(password)
  const user = await prisma.user.create({
    data: { email, passwordHash, displayName, role: 'USER' },
  })
  const accessToken = await issueSession(response, user.id, 'USER')
  return response.status(201).json({ accessToken, user: { id: user.id, email: user.email, displayName: user.displayName, role: user.role } })
})

authRouter.post('/login', async (request, response) => {
  const parsed = loginSchema.safeParse(request.body)
  if (!parsed.success) return response.status(400).json({ error: 'Invalid login data' })
  const { email, password } = parsed.data

  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } })
  if (!user?.passwordHash || user.status !== 'ACTIVE') {
    return response.status(401).json({ error: 'Invalid credentials' })
  }
  if (!(await argon2.verify(user.passwordHash, password))) {
    return response.status(401).json({ error: 'Invalid credentials' })
  }

  const accessToken = await issueSession(response, user.id, user.role)
  return response.json({ accessToken, user: { id: user.id, email: user.email, displayName: user.displayName, role: user.role } })
})

authRouter.post('/refresh', async (request, response) => {
  const plainToken = request.cookies?.refresh_token as string | undefined
  if (!plainToken) return response.status(401).json({ error: 'Refresh session required' })

  const oldToken = await prisma.refreshToken.findUnique({ where: { tokenHash: hashRefreshToken(plainToken) } })
  if (!oldToken || oldToken.revokedAt || oldToken.expiresAt <= new Date()) {
    return response.status(401).json({ error: 'Refresh session invalid or expired' })
  }
  const user = await prisma.user.findUnique({ where: { id: oldToken.userId } })
  if (!user || user.status !== 'ACTIVE') return response.status(403).json({ error: 'Account is not active' })

  const newPlainToken = createRefreshToken()
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
  await prisma.$transaction(async (tx) => {
    const replacement = await tx.refreshToken.create({
      data: { userId: user.id, tokenHash: hashRefreshToken(newPlainToken), expiresAt },
    })
    await tx.refreshToken.update({
      where: { id: oldToken.id },
      data: { revokedAt: new Date(), replacedById: replacement.id },
    })
  })
  response.cookie('refresh_token', newPlainToken, refreshCookieOptions())
  return response.json({ accessToken: signAccessToken({ sub: user.id, role: user.role, status: 'ACTIVE' }) })
})

authRouter.post('/logout', requireAuth, async (request, response) => {
  const plainToken = request.cookies?.refresh_token as string | undefined
  if (plainToken) {
    await prisma.refreshToken.updateMany({
      where: { tokenHash: hashRefreshToken(plainToken), userId: request.auth?.sub },
      data: { revokedAt: new Date() },
    })
  }
  response.clearCookie('refresh_token', { path: '/api/v1/auth' })
  response.status(204).send()
})

authRouter.get('/me', requireAuth, async (request, response) => {
  const user = await prisma.user.findUnique({
    where: { id: request.auth?.sub },
    select: { id: true, email: true, displayName: true, avatarUrl: true, role: true, status: true, emailVerified: true },
  })
  if (!user) return response.status(404).json({ error: 'User not found' })
  response.json({ user })
})

authRouter.post('/google', async (request, response) => {
  const clientId = process.env.GOOGLE_CLIENT_ID
  if (!clientId) return response.status(503).json({ error: 'Google OAuth is not configured' })
  const parsed = z.object({ idToken: z.string().min(1) }).safeParse(request.body)
  if (!parsed.success) return response.status(400).json({ error: 'Google ID token is required' })

  const ticket = await new OAuth2Client(clientId).verifyIdToken({
    idToken: parsed.data.idToken,
    audience: clientId,
  })
  const payload = ticket.getPayload()
  if (!payload?.sub || !payload.email) return response.status(401).json({ error: 'Invalid Google account' })

  const user = await prisma.user.upsert({
    where: { email: payload.email.toLowerCase() },
    update: { emailVerified: true, displayName: payload.name?.slice(0, 40) ?? payload.email.split('@')[0] },
    create: {
      email: payload.email.toLowerCase(),
      displayName: payload.name?.slice(0, 40) ?? payload.email.split('@')[0],
      emailVerified: true,
      avatarUrl: payload.picture,
    },
  })
  await prisma.oAuthAccount.upsert({
    where: { provider_providerId: { provider: 'google', providerId: payload.sub } },
    update: { userId: user.id },
    create: { provider: 'google', providerId: payload.sub, userId: user.id },
  })
  if (user.status !== 'ACTIVE') return response.status(403).json({ error: 'Account is not active' })

  const accessToken = await issueSession(response, user.id, user.role)
  response.json({ accessToken, user: { id: user.id, email: user.email, displayName: user.displayName, role: user.role } })
})
