const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  await prisma.jiraIntegration.updateMany({
    data: {
      baseUrl: 'https://shivamkumarsingh2909.atlassian.net',
      email: 'shivamkumarsingh2909@gmail.com',
      apiToken: process.env.ATLASSIAN_API_TOKEN || 'YOUR_ATLASSIAN_API_TOKEN',
      projectKey: 'OCQ'
    }
  });
  console.log('Successfully updated DB with .env credentials');
}

main()
  .catch(e => console.error(e))
  .finally(async () => {
    await prisma.$disconnect();
  });
