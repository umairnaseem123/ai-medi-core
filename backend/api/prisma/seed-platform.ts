import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed in production.');
  }
  const password = process.env.SUPER_ADMIN_PASSWORD ?? 'SuperPass#12345';
  const email = 'superadmin@medicore.test';

  await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      email,
      passwordHash: await bcrypt.hash(password, 10),
      firstName: 'Platform',
      lastName: 'Admin',
      role: 'SUPER_ADMIN',
      hospitalId: null,
    },
  });

  // Give the demo hospital a subscription so the platform pages show data
  const hospital = await prisma.hospital.findUnique({
    where: { code: 'DEMO-001' },
  });
  if (hospital) {
    await prisma.subscription.upsert({
      where: { hospitalId: hospital.id },
      update: {},
      create: {
        hospitalId: hospital.id,
        plan: 'PROFESSIONAL',
        status: 'ACTIVE',
        currentPeriodEnd: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      },
    });
  }

  console.log('\nPlatform seed complete.');
  console.log(`Super admin: ${email}`);
  console.log(`Password: ${password}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
