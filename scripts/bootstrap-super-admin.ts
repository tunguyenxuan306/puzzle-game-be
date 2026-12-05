import argon2 from 'argon2'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase()
  const password = process.env.SUPER_ADMIN_PASSWORD
  const displayName = process.env.SUPER_ADMIN_NAME?.trim() || 'Super Admin'
  if (!email || !password) throw new Error('SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD are required')
  if (password.length < 12) throw new Error('Super Admin password must contain at least 12 characters')

  const existing = await prisma.user.findFirst({ where: { role: 'SUPER_ADMIN' } })
  if (existing) throw new Error('A Super Admin already exists')

  await prisma.user.create({
    data: {
      email,
      passwordHash: await argon2.hash(password),
      displayName,
      role: 'SUPER_ADMIN',
      emailVerified: true,
    },
  })
  console.log(`Super Admin created: ${email}`)
}

main()
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
  .finally(async () => prisma.$disconnect())
