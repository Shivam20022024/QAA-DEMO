const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const jiras = await prisma.jiraIntegration.findMany();
  console.log(jiras);
}

main()
  .catch(e => console.error(e))
  .finally(async () => {
    await prisma.$disconnect();
  });
