import crypto from 'node:crypto'
import { Router } from 'express'
import multer from 'multer'
import { v2 as cloudinary } from 'cloudinary'
import { z } from 'zod'
import { prisma } from '../lib/prisma.js'
import { requireAuth, requireSuperAdmin } from '../middleware/auth.js'

export const contentRouter = Router()
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
})

function detectImageMime(buffer: Buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png'
  if (buffer.length >= 3 && buffer.subarray(0, 3).equals(Buffer.from([255,216,255]))) return 'image/jpeg'
  if (buffer.subarray(0, 6).toString('ascii').match(/GIF87a|GIF89a/)) return 'image/gif'
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return null
}

contentRouter.get('/images', async (_request, response) => {
  const images = await prisma.image.findMany({
    where: { status: 'VISIBLE' },
    orderBy: { createdAt: 'desc' },
  })
  response.json({ images })
})

contentRouter.get('/levels', async (_request, response) => {
  const levels = await prisma.level.findMany({
    where: { enabled: true },
    orderBy: { number: 'asc' },
  })
  response.json({ levels })
})

contentRouter.post('/images/upload', requireAuth, upload.single('image'), async (request, response) => {
  if (!request.file) return response.status(400).json({ error: 'Image file is required' })
  const mimeType = detectImageMime(request.file.buffer)
  if (!mimeType) return response.status(400).json({ error: 'Only PNG, JPEG, GIF, and WEBP images are allowed' })

  const title = z.object({ title: z.string().trim().min(2).max(80).optional() })
    .safeParse(request.body).data?.title ?? 'Uploaded puzzle'

  const stream = cloudinary.uploader.upload_stream({
    folder: 'puzzle-game/uploads',
    resource_type: 'image',
  }, async (error, uploaded) => {
    if (error || !uploaded) return response.status(502).json({ error: 'Cloudinary upload failed' })
    try {
      const image = await prisma.image.create({
        data: {
          source: 'UPLOAD',
          title,
          originalUrl: uploaded.secure_url,
          thumbnailUrl: cloudinary.url(uploaded.public_id, { width: 320, height: 320, crop: 'fill', secure: true }),
          publicId: uploaded.public_id,
          mimeType,
          width: uploaded.width ?? 0,
          height: uploaded.height ?? 0,
          fileSize: request.file!.size,
          uploaderId: request.auth?.sub,
        },
      })
      response.status(201).json({ image })
    } catch {
      await cloudinary.uploader.destroy(uploaded.public_id)
      response.status(500).json({ error: 'Could not save image metadata' })
    }
  })
  stream.end(request.file.buffer)
})

contentRouter.delete('/images/:imageId', requireAuth, requireSuperAdmin, async (request, response) => {
  const imageId = typeof request.params.imageId === 'string' ? request.params.imageId : ''
  const inUse = await prisma.gameSession.findFirst({
    where: { imageId, status: { in: ['WAITING', 'PLAYING'] } },
  })
  if (inUse) return response.status(409).json({ error: 'Image is currently used by an active session' })

  const image = await prisma.image.findUnique({ where: { id: imageId } })
  if (!image) return response.status(404).json({ error: 'Image not found' })
  if (image.publicId) await cloudinary.uploader.destroy(image.publicId)
  await prisma.image.update({ where: { id: image.id }, data: { status: 'DELETED' } })
  await prisma.adminLog.create({
    data: { actorId: request.auth!.sub, action: 'DELETE_IMAGE', entityType: 'Image', entityId: image.id },
  })
  response.status(204).send()
})

contentRouter.patch('/levels/:levelId', requireAuth, requireSuperAdmin, async (request, response) => {
  const levelId = typeof request.params.levelId === 'string' ? request.params.levelId : ''
  const parsed = z.object({
    name: z.string().trim().min(2).max(40).optional(),
    gridColumns: z.number().int().min(2).max(10).optional(),
    gridRows: z.number().int().min(2).max(10).optional(),
    enabled: z.boolean().optional(),
  }).safeParse(request.body)
  if (!parsed.success) return response.status(400).json({ error: 'Invalid level configuration' })
  const level = await prisma.level.update({ where: { id: levelId }, data: parsed.data })
  await prisma.adminLog.create({
    data: { actorId: request.auth!.sub, action: 'UPDATE_LEVEL', entityType: 'Level', entityId: level.id, metadata: parsed.data },
  })
  response.json({ level })
})
