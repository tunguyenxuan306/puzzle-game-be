import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const levels = [
    { number: 1, name: 'Easy', gridColumns: 3, gridRows: 3 },
    { number: 2, name: 'Medium', gridColumns: 4, gridRows: 4 },
    { number: 3, name: 'Hard', gridColumns: 6, gridRows: 6 },
    { number: 4, name: 'Expert', gridColumns: 8, gridRows: 8 },
    { number: 5, name: 'Master', gridColumns: 10, gridRows: 10 },
  ]

  await Promise.all(
    levels.map((level) =>
      prisma.level.upsert({
        where: { number: level.number },
        update: {
          name: level.name,
          gridColumns: level.gridColumns,
          gridRows: level.gridRows,
        },
        create: level,
      }),
    ),
  )
}

main()
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
