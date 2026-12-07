import { PrismaClient } from '@prisma/client';
import { DEFAULT_WORKER_CATEGORIES } from '@zoltree/shared';
import { hashPassword } from '../src/infrastructure/crypto.js';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding Zoltree SiteBooks...');

  const adminEmail = 'admin@zoltree.com';
  await prisma.user.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      email: adminEmail,
      fullName: 'Zoltree Platform Admin',
      passwordHash: await hashPassword('ZoltreeAdmin@2026'),
      isPlatformAdmin: true,
    },
  });

  // Tenant 1: Apex Builders Pvt Ltd
  const existingOrg = await prisma.organization.findUnique({ where: { slug: 'apex-builders' } });
  if (!existingOrg) {
    const org = await prisma.organization.create({
      data: {
        name: 'Apex Builders Pvt Ltd',
        slug: 'apex-builders',
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        gstin: '29AABCA1234F1Z5',
        address: '42 MG Road, Bengaluru 560001',
        phone: '+91 98450 11223',
        email: 'accounts@apexbuilders.in',
        invoicePrefix: 'APX',
        defaultGstBps: 1800,
        bankName: 'HDFC Bank',
        bankIfsc: 'HDFC0000123',
        invoiceTerms: 'Payment due within 15 days of invoice issuance.',
        workerNextSeq: 4,
        expenseNextSeq: 2,
      },
    });

    await prisma.subscription.create({
      data: {
        organizationId: org.id,
        planCode: 'GROWTH',
        status: 'ACTIVE',
        maxProjects: 25,
        maxWorkers: 1000,
        maxUsers: 50,
      },
    });

    const owner = await prisma.user.create({
      data: {
        email: 'owner@apexbuilders.in',
        fullName: 'Rajesh Sharma',
        phone: '+91 98450 11223',
        passwordHash: await hashPassword('Owner@1234'),
      },
    });
    const supervisor = await prisma.user.create({
      data: {
        email: 'supervisor@apexbuilders.in',
        fullName: 'Kiran Gowda',
        phone: '+91 98450 44556',
        passwordHash: await hashPassword('Super@1234'),
      },
    });
    const accountant = await prisma.user.create({
      data: {
        email: 'accounts@apexbuilders.in',
        fullName: 'Meera Nair',
        passwordHash: await hashPassword('Account@1234'),
      },
    });

    await prisma.organizationMember.createMany({
      data: [
        { organizationId: org.id, userId: owner.id, role: 'OWNER', scopeAllProjects: true },
        { organizationId: org.id, userId: supervisor.id, role: 'SITE_SUPERVISOR', scopeAllProjects: false },
        { organizationId: org.id, userId: accountant.id, role: 'ACCOUNTANT', scopeAllProjects: true },
      ],
    });

    for (const catName of DEFAULT_WORKER_CATEGORIES) {
      await prisma.workerCategory.create({
        data: { organizationId: org.id, name: catName, isDefault: true },
      });
    }
    const cats = await prisma.workerCategory.findMany({ where: { organizationId: org.id } });
    const masonCat = cats.find((c) => c.name === 'Mason')!;
    const helperCat = cats.find((c) => c.name === 'Helper')!;

    const client = await prisma.client.create({
      data: {
        organizationId: org.id,
        name: 'Skyline Tech Parks LLP',
        phone: '+91 80 4123 9000',
        gstin: '29AABCS9999K1Z2',
        address: 'Whitefield, Bengaluru',
      },
    });

    const proj1 = await prisma.project.create({
      data: {
        organizationId: org.id,
        clientId: client.id,
        referenceNo: 'PRJ-101',
        name: 'Skyline Villa Phase 2',
        projectType: 'Residential Villa',
        startDate: new Date('2026-11-01T00:00:00Z'),
        status: 'ACTIVE',
        estimatedBudgetMinor: 500000000n, // ₹50,00,000
        contractAmountMinor: 620000000n,
        billingMethod: 'COST_PLUS',
        managerUserId: owner.id,
        ownerName: 'Skyline Tech Parks LLP',
        siteLatitude: 12.9698,
        siteLongitude: 77.7499,
        googleMapsUrl: 'https://www.google.com/maps?q=12.9698,77.7499',
      },
    });

    const proj2 = await prisma.project.create({
      data: {
        organizationId: org.id,
        referenceNo: 'PRJ-102',
        name: 'Indiranagar Commercial Annex',
        projectType: 'Commercial',
        startDate: new Date('2026-11-15T00:00:00Z'),
        status: 'ACTIVE',
        estimatedBudgetMinor: 320000000n,
        contractAmountMinor: 400000000n,
        billingMethod: 'FIXED_PRICE',
        managerUserId: owner.id,
      },
    });

    await prisma.projectMember.create({
      data: {
        organizationId: org.id,
        projectId: proj1.id,
        userId: supervisor.id,
        projectRole: 'SUPERVISOR',
      },
    });

    const w1 = await prisma.worker.create({
      data: {
        organizationId: org.id,
        workerCode: 'WRK-0001',
        fullName: 'Ramesh Kumar',
        categoryId: masonCat.id,
        mobileNumber: '9880112233',
        dailyWageMinor: 95000n, // ₹950
        overtimeHourlyRateMinor: 15000n,
        joiningDate: new Date('2026-11-01T00:00:00Z'),
      },
    });
    const w2 = await prisma.worker.create({
      data: {
        organizationId: org.id,
        workerCode: 'WRK-0002',
        fullName: 'Suresh Babu',
        categoryId: helperCat.id,
        mobileNumber: '9880223344',
        dailyWageMinor: 65000n, // ₹650
        overtimeHourlyRateMinor: 10000n,
        joiningDate: new Date('2026-11-01T00:00:00Z'),
      },
    });
    const w3 = await prisma.worker.create({
      data: {
        organizationId: org.id,
        workerCode: 'WRK-0003',
        fullName: 'Manjunath R',
        categoryId: masonCat.id,
        mobileNumber: '9880334455',
        dailyWageMinor: 90000n, // ₹900
        joiningDate: new Date('2026-11-05T00:00:00Z'),
      },
    });

    await prisma.workerWageRate.createMany({
      data: [
        { organizationId: org.id, workerId: w1.id, dailyWageMinor: 95000n, overtimeHourlyRateMinor: 15000n, effectiveFrom: new Date('2026-11-01T00:00:00Z'), reason: 'Initial' },
        { organizationId: org.id, workerId: w2.id, dailyWageMinor: 65000n, overtimeHourlyRateMinor: 10000n, effectiveFrom: new Date('2026-11-01T00:00:00Z'), reason: 'Initial' },
        { organizationId: org.id, workerId: w3.id, dailyWageMinor: 90000n, effectiveFrom: new Date('2026-11-05T00:00:00Z'), reason: 'Initial' },
      ],
    });

    await prisma.projectWorker.createMany({
      data: [
        { organizationId: org.id, projectId: proj1.id, workerId: w1.id },
        { organizationId: org.id, projectId: proj1.id, workerId: w2.id },
        { organizationId: org.id, projectId: proj1.id, workerId: w3.id },
        { organizationId: org.id, projectId: proj2.id, workerId: w1.id },
      ],
    });

    await prisma.vendor.create({
      data: {
        organizationId: org.id,
        name: 'Shree Cement & Steel Traders',
        contactPerson: 'Vikram Patel',
        phone: '9845123456',
        gstin: '29AABCS4444L1Z1',
      },
    });

    console.log('Demo organization Apex Builders seeded! Owner login: owner@apexbuilders.in / Owner@1234');
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
