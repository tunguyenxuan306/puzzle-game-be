import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import {
  createSocketCorsOptions,
  getAllowedOrigins,
  isCredentialedAuthPath,
  isOriginAllowed,
  productionFrontendOrigin,
} from './lib/cors.js'
import { prisma } from './lib/prisma.js'

vi.mock('./lib/prisma.js', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    image: { findMany: vi.fn() },
    level: { findMany: vi.fn() },
    gameResult: { findMany: vi.fn() },
  },
}))

describe('API application', () => {
  const app = createApp()

  it('returns health status', async () => {
    const response = await request(app).get('/health')
    expect(response.status).toBe(200)
    expect(response.body.status).toBe('ok')
  })

  it('returns ready when the database query succeeds', async () => {
    const query = vi.mocked(prisma.$queryRaw)
    query.mockReset().mockResolvedValueOnce([] as never)
    const response = await request(app).get('/ready')

    expect(query).toHaveBeenCalledOnce()
    expect(response.status).toBe(200)
    expect(response.body).toEqual({ status: 'ready' })
  })

  it('returns 503 without database details when the database query fails', async () => {
    const query = vi.mocked(prisma.$queryRaw)
    query.mockReset().mockRejectedValueOnce(new Error('synthetic database failure'))
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const response = await request(app).get('/ready')
    warning.mockRestore()

    expect(query).toHaveBeenCalledOnce()
    expect(response.status).toBe(503)
    expect(response.body).toEqual({ status: 'not_ready' })
  })

  it('returns API version', async () => {
    const response = await request(app).get('/api/v1')
    expect(response.status).toBe(200)
    expect(response.body.version).toBe('v1')
  })

  it('returns 404 for unknown routes', async () => {
    const response = await request(app).get('/api/v1/not-found')
    expect(response.status).toBe(404)
  })

  it('allows the production frontend origin and required preflight headers', async () => {
    const response = await request(app)
      .options('/api/v1/levels')
      .set('Origin', productionFrontendOrigin)
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization,content-type')

    expect(response.status).toBe(204)
    expect(response.headers['access-control-allow-origin']).toBe(productionFrontendOrigin)
    for (const method of ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS']) {
      expect(response.headers['access-control-allow-methods']).toContain(method)
    }
    expect(response.headers['access-control-allow-headers']).toContain('Authorization')
    expect(response.headers['access-control-allow-headers']).toContain('Content-Type')
    expect(response.headers['access-control-allow-credentials']).toBeUndefined()
  })

  it('rejects untrusted origins without returning an allow-origin header', async () => {
    const response = await request(app)
      .options('/api/v1/levels')
      .set('Origin', 'https://untrusted.example')
      .set('Access-Control-Request-Method', 'GET')

    expect(response.status).toBe(403)
    expect(response.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('enables credentialed CORS only for refresh-cookie auth endpoints', async () => {
    const response = await request(app)
      .options('/api/v1/auth/refresh')
      .set('Origin', productionFrontendOrigin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type')

    expect(response.status).toBe(204)
    expect(response.headers['access-control-allow-origin']).toBe(productionFrontendOrigin)
    expect(response.headers['access-control-allow-credentials']).toBe('true')
    expect(isCredentialedAuthPath('/api/v1/levels')).toBe(false)
  })

  it('keeps production origins fixed and supports configurable local origins', () => {
    expect(getAllowedOrigins('production', 'https://untrusted.example'))
      .toEqual([productionFrontendOrigin])
    expect(getAllowedOrigins('development', 'http://localhost:5173,https://preview.example'))
      .toEqual([productionFrontendOrigin, 'http://localhost:5173', 'https://preview.example'])
    expect(isOriginAllowed(productionFrontendOrigin)).toBe(true)
    expect(isOriginAllowed('https://untrusted.example')).toBe(false)

    const socketCors = createSocketCorsOptions()
    expect(socketCors.origin).toContain(productionFrontendOrigin)
    expect(socketCors.credentials).toBe(false)
    expect(socketCors.allowedHeaders).toEqual(['Authorization', 'Content-Type'])
  })

  it('serves the public images endpoint with its images response envelope', async () => {
    const images = [{ id: 'image-1', title: 'Puzzle image' }]
    vi.mocked(prisma.image.findMany).mockResolvedValueOnce(images as never)

    const response = await request(app).get('/api/v1/images')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ images })
    expect(prisma.image.findMany).toHaveBeenCalledWith({
      where: { status: 'VISIBLE' },
      orderBy: { createdAt: 'desc' },
    })
  })

  it('serves the public levels endpoint with its levels response envelope', async () => {
    const levels = [{ id: 'level-1', number: 1, name: 'Starter' }]
    vi.mocked(prisma.level.findMany).mockResolvedValueOnce(levels as never)

    const response = await request(app).get('/api/v1/levels')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ levels })
    expect(prisma.level.findMany).toHaveBeenCalledWith({
      where: { enabled: true },
      orderBy: { number: 'asc' },
    })
  })

  it('serves the public global leaderboard endpoint with its entries envelope', async () => {
    const entries = [{ id: 'result-1', elapsedMs: 12000, user: { displayName: 'Player' } }]
    vi.mocked(prisma.gameResult.findMany).mockResolvedValueOnce(entries as never)

    const response = await request(app).get('/api/v1/leaderboard/global')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ entries })
    expect(prisma.gameResult.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { valid: true },
      take: 100,
    }))
  })
})
