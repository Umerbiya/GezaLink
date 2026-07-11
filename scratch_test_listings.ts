import { listListings } from './packages/api/src/listings';
import { getMyProfile } from './packages/api/src/profile';
import { prisma } from './packages/database';

async function main() {
  try {
    const res = await listListings();
    console.log(res);
  } catch (e) {
    console.error(e);
  }
}

main().finally(() => prisma.$disconnect());
