import type { NextFunction, Request, Response } from 'express'
import { prisma } from '../lib/prisma.js'
import { verifyAccessToken, type AccessClaims } from '../lib/tokens.js'

declare global {
  namespace Express {
    interface Request {
      auth?: AccessClaims
    }
  }
}

export async function requireAuth(request: Request, response: Response, next: NextFunction) {
  const header = request.headers.authorization
  if (!header?.startsWith('Bearer ')) {
    return response.status(401).json({ error: 'Authentication required' })
  }

  try {
    const claims = verifyAccessToken(header.slice(7))
    const user = await prisma.user.findUnique({
      where: { id: claims.sub },
      select: { id: true, role: true, status: true },
    })
    if (!user || user.status !== 'ACTIVE') {
      return response.status(403).json({ error: 'Account is not active' })
    }
    request.auth = { sub: user.id, role: user.role, status: user.status }
    next()
  } catch {
    response.status(401).json({ error: 'Invalid or expired access token' })
  }
}

export function requireSuperAdmin(request: Request, response: Response, next: NextFunction) {
  if (request.auth?.role !== 'SUPER_ADMIN') {
    return response.status(403).json({ error: 'Super Admin permission required' })
  }
  next()
}
