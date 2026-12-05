import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from './app.js'

describe('API application', () => {
  const app = createApp()

  it('returns health status', async () => {
    const response = await request(app).get('/health')
    expect(response.status).toBe(200)
    expect(response.body.status).toBe('ok')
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
})
