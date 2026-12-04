import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient, UserRole, AuditEventType } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const email = (process.env.INITIAL_ADMIN_EMAIL || 'admin@heosl.com').trim().toLowerCase();
  const fullName = (process.env.INITIAL_ADMIN_NAME || 'HEOSL IT Administrator').trim();
  const password = process.env.INITIAL_ADMIN_PASSWORD;
  const bcryptRounds = Number(process.env.BCRYPT_ROUNDS || 12);

  if (!password || password.length < 12 || password.includes('CHANGE_ME')) {
    console.error(
      'ERROR: INITIAL_ADMIN_PASSWORD must be set to a strong password (min 12 chars) before seeding.',
    );
    process.exit(1);
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`Initial admin account already exists: ${email} (role=${existing.role})`);
    return;
  }

  const passwordHash = await bcrypt.hash(password, bcryptRounds);

  const admin = await prisma.user.create({
    data: {
      email,
      fullName,
      passwordHash,
      role: UserRole.ADMIN,
      isActive: true,
    },
  });

  await prisma.auditLog.create({
    data: {
      eventType: AuditEventType.USER_CREATED,
      actorUserId: admin.id,
      actorEmail: admin.email,
      metadata: {
        createdUserId: admin.id,
        createdUserEmail: admin.email,
        role: admin.role,
        source: 'prisma_seed_bootstrap',
      },
    },
  });

  console.log(`Created initial HEOSL admin user: ${admin.email} (${admin.id})`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
