import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const levels = await prisma.level.findMany({
    orderBy: { number: 'asc' },
    select: {
      number: true,
      name: true,
      gridColumns: true,
      gridRows: true,
      enabled: true,
    },
  })
  const [users, rooms, sessions, results] = await Promise.all([
    prisma.user.count(),
    prisma.room.count(),
    prisma.gameSession.count(),
    prisma.gameResult.count(),
  ])
  console.log(JSON.stringify({
    levelCount: levels.length,
    levels,
    counts: { users, rooms, sessions, results },
  }))
}

main()
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
  .finally(async () => prisma.$disconnect())
