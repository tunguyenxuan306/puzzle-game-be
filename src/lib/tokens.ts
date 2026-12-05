import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'

export interface AccessClaims {
  sub: string
  role: 'USER' | 'SUPER_ADMIN'
  status: 'ACTIVE' | 'LOCKED' | 'DISABLED'
}

export function signAccessToken(claims: AccessClaims) {
  const secret = process.env.JWT_ACCESS_SECRET
  if (!secret) throw new Error('JWT_ACCESS_SECRET is required')
  return jwt.sign(claims, secret, { expiresIn: process.env.ACCESS_TOKEN_TTL ?? '15m' } as jwt.SignOptions)
}

export function verifyAccessToken(token: string): AccessClaims {
  const secret = process.env.JWT_ACCESS_SECRET
  if (!secret) throw new Error('JWT_ACCESS_SECRET is required')
  return jwt.verify(token, secret) as AccessClaims
}

export function createRefreshToken() {
  return crypto.randomBytes(48).toString('base64url')
}

export function hashRefreshToken(token: string) {
  return crypto.createHash('sha256').update(token).digest('hex')
}
