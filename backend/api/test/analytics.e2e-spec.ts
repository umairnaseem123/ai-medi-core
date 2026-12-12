import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';

describe('Analytics (e2e)', () => {
  let app: INestApplication;
  const suffix = Date.now();
  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  let tokenA: string;
  let tokenB: string;
  let nurseTokenA: string;

  // Tags are lowercase on purpose: register stores emails lowercased
  async function registerHospital(tag: string) {
    const email = `admin-${tag}-${suffix}@analytics.test`;
    const res = await api()
      .post('/api/v1/auth/register')
      .send({
        organizationName: `Org ${tag} ${suffix}`,
        hospitalName: `Hospital ${tag} ${suffix}`,
        firstName: 'Test',
        lastName: `Admin${tag}`,
        email,
        password: 'IsolationPass#123',
      });
    expect(res.status).toBe(201);
    const user = await app
      .get(PrismaService)
      .user.findUniqueOrThrow({ where: { email: email.toLowerCase() } });
    return {
      token: res.body.accessToken as string,
      hospitalId: user.hospitalId as string,
      userId: user.id,
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    const prisma = app.get(PrismaService);
    const a = await registerHospital('a');
    const b = await registerHospital('b');
    tokenA = a.token;
    tokenB = b.token;

    // Data only in hospital A
    await prisma.patient.create({
      data: {
        hospitalId: a.hospitalId,
        mrn: `MRN-${suffix}`,
        firstName: 'Syn',
        lastName: 'Patient',
        dateOfBirth: new Date('1990-01-01'),
        gender: 'MALE',
      },
    });
    await prisma.medicine.create({
      data: {
        hospitalId: a.hospitalId,
        name: `LowMed ${suffix}`,
        unit: 'tablet',
        quantity: 2,
        reorderAt: 10,
      },
    });
    await prisma.medicine.create({
      data: {
        hospitalId: a.hospitalId,
        name: `OkMed ${suffix}`,
        unit: 'tablet',
        quantity: 500,
        reorderAt: 10,
      },
    });
    const patient = await prisma.patient.findFirstOrThrow({
      where: { hospitalId: a.hospitalId },
    });
    await prisma.labOrder.create({
      data: {
        hospitalId: a.hospitalId,
        patientId: patient.id,
        orderedById: a.userId,
        testName: 'ECG',
        priority: 'URGENT',
        status: 'ORDERED',
      },
    });
    await prisma.invoice.create({
      data: {
        hospitalId: a.hospitalId,
        patientId: patient.id,
        number: `T-${suffix}`,
        status: 'PENDING',
        total: 1000,
        paidAmount: 250,
        createdById: a.userId,
      },
    });
    const ward = await prisma.ward.create({
      data: { hospitalId: a.hospitalId, name: `Ward ${suffix}` },
    });
    await prisma.bed.create({
      data: { hospitalId: a.hospitalId, wardId: ward.id, label: 'B1', status: 'OCCUPIED' },
    });
    await prisma.bed.create({
      data: { hospitalId: a.hospitalId, wardId: ward.id, label: 'B2', status: 'AVAILABLE' },
    });

    // A non-admin user inside hospital A
    const nurseEmail = `nurse-a-${suffix}@analytics.test`;
    const staff = await api()
      .post('/api/v1/staff')
      .set(auth(tokenA))
      .send({
        firstName: 'Nina',
        lastName: 'Nurse',
        email: nurseEmail,
        password: 'NursePass#12345',
        role: 'NURSE',
      });
    expect(staff.status).toBe(201);
    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email: nurseEmail, password: 'NursePass#12345' });
    expect(login.status).toBe(201);
    nurseTokenA = login.body.accessToken as string;
  });

  afterAll(async () => {
    await app.close();
  });

  it('a hospital admin sees correct counts for their own hospital', async () => {
    const res = await api()
      .get('/api/v1/analytics/overview')
      .set(auth(tokenA))
      .expect(200);

    expect(res.body.patients.total).toBe(1);
    expect(res.body.patients.newLast30Days).toBe(1);
    expect(res.body.laboratory).toEqual({ pending: 1, urgentPending: 1 });
    expect(res.body.inventory.lowStock).toHaveLength(1);
    expect(res.body.inventory.lowStock[0].name).toBe(`LowMed ${suffix}`);
    expect(res.body.beds.OCCUPIED).toBe(1);
    expect(res.body.beds.AVAILABLE).toBe(1);
    expect(res.body.beds.occupancyRate).toBe(50);
    expect(res.body.billing.pendingInvoices).toBe(1);
    expect(res.body.billing.outstandingAmount).toBe(750);
  });

  it("does not leak hospital A's data to hospital B", async () => {
    const res = await api()
      .get('/api/v1/analytics/overview')
      .set(auth(tokenB))
      .expect(200);

    expect(res.body.patients.total).toBe(0);
    expect(res.body.laboratory).toEqual({ pending: 0, urgentPending: 0 });
    expect(res.body.inventory.lowStock).toHaveLength(0);
    expect(res.body.beds.total).toBe(0);
    expect(res.body.billing.pendingInvoices).toBe(0);
    expect(res.body.billing.outstandingAmount).toBe(0);
  });

  it('refuses non-admin roles and anonymous callers', async () => {
    await api()
      .get('/api/v1/analytics/overview')
      .set(auth(nurseTokenA))
      .expect(403);
    await api().get('/api/v1/analytics/overview').expect(401);
  });
});
