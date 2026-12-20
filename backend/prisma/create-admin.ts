import { PrismaClient, UserRole } from '@prisma/client';
import { hash } from 'bcrypt';
import { readFileSync } from 'node:fs';
import { isEmail } from 'class-validator';

const [, , emailInput = '', fullName = ''] = process.argv;
const email = emailInput.trim().toLowerCase();
const password = readFileSync(0, 'utf8').replace(/\r?\n$/, '');
const prisma = new PrismaClient();

async function createAdmin() {
  if (!isEmail(email) || /^(?:demo-)?(?:admin|manager|staff|kitchen)@cafe\.com$/.test(email) ||
    !fullName.trim() || password.length < 14 || Buffer.byteLength(password) > 72) {
    throw new Error('Use a named staff email, a full name, and a password of 14 to 72 bytes.');
  }
  const existing = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
  if (existing) throw new Error('That email already exists. The account was left intact.');
  await prisma.user.create({ data: { email, fullName: fullName.trim(), password: await hash(password, 12), role: UserRole.ADMIN } });
  console.log('Named administrator created. Enroll its authenticator at staff sign-in.');
}

createAdmin().catch(error => {
  console.error(error instanceof Error ? error.message : 'Unable to create administrator');
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
