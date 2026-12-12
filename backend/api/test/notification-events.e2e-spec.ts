import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';

describe('Notification events (e2e)', () => {
  let app: INestApplication;
  const suffix = Date.now();
  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  let adminA: string;
  let doctorA: string;
  let doctorAId: string;
  let labTechA: string;
  let labTechB: string;
  let pharmacistA: string;
  let patientId: string;
  const medName = `EventMed ${suffix}`;

  // Lowercase tags: register stores emails lowercased
  async function registerHospital(tag: string) {
    const email = `admin-${tag}-${suffix}@events.test`;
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
    };
  }

  async function staffLogin(adminToken: string, role: string, tag: string) {
    const email = `${tag}-${suffix}@events.test`;
    const staff = await api()
      .post('/api/v1/staff')
      .set(auth(adminToken))
      .send({
        firstName: 'Staff',
        lastName: tag,
        email,
        password: 'StaffPass#12345',
        role,
      });
    expect(staff.status).toBe(201);
    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'StaffPass#12345' });
    expect(login.status).toBe(201);
    return login.body.accessToken as string;
  }

  const notificationsOf = async (token: string) =>
    (await api().get('/api/v1/notifications').set(auth(token)).expect(200))
      .body as { type: string; title: string; message: string }[];

  async function pendingRx(quantity: number) {
    const prisma = app.get(PrismaService);
    return prisma.prescription.create({
      data: {
        hospitalId: (await prisma.patient.findUniqueOrThrow({ where: { id: patientId } })).hospitalId,
        patientId,
        prescriberId: doctorAId,
        items: {
          create: [
            { medicine: medName, dose: '1', frequency: 'daily', durationDays: 1, quantity },
          ],
        },
      },
    });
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
    adminA = a.token;

    doctorA = await staffLogin(adminA, 'DOCTOR', 'doctor-a');
    labTechA = await staffLogin(adminA, 'LAB_TECH', 'lab-a');
    pharmacistA = await staffLogin(adminA, 'PHARMACIST', 'pharm-a');
    labTechB = await staffLogin(b.token, 'LAB_TECH', 'lab-b');

    doctorAId = (
      await prisma.user.findUniqueOrThrow({
        where: { email: `doctor-a-${suffix}@events.test` },
      })
    ).id;

    const patient = await prisma.patient.create({
      data: {
        hospitalId: a.hospitalId,
        mrn: `MRN-${suffix}`,
        firstName: 'Syn',
        lastName: 'Patient',
        dateOfBirth: new Date('1990-01-01'),
        gender: 'MALE',
      },
    });
    patientId = patient.id;

    await prisma.medicine.create({
      data: {
        hospitalId: a.hospitalId,
        name: medName,
        unit: 'tablet',
        quantity: 12,
        reorderAt: 10,
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('an urgent lab order alerts lab techs of that hospital only', async () => {
    await api()
      .post('/api/v1/lab-orders')
      .set(auth(doctorA))
      .send({ patientId, testName: 'ECG', priority: 'URGENT' })
      .expect(201);

    const a = await notificationsOf(labTechA);
    expect(a).toHaveLength(1);
    expect(a[0].type).toBe('LAB_URGENT');

    expect(await notificationsOf(labTechB)).toHaveLength(0);
    expect(await notificationsOf(doctorA)).toHaveLength(0);
  });

  it('a routine lab order sends no alert', async () => {
    await api()
      .post('/api/v1/lab-orders')
      .set(auth(doctorA))
      .send({ patientId, testName: 'CBC', priority: 'ROUTINE' })
      .expect(201);
    expect(await notificationsOf(labTechA)).toHaveLength(1);
  });

  it('dispensing that crosses the reorder level alerts pharmacy and admin once', async () => {
    const rx = await pendingRx(5); // 12 -> 7, crosses reorder level 10
    await api()
      .patch(`/api/v1/prescriptions/${rx.id}/status`)
      .set(auth(pharmacistA))
      .send({ status: 'DISPENSED' })
      .expect(200);

    const pharm = await notificationsOf(pharmacistA);
    const admin = await notificationsOf(adminA);
    expect(pharm.filter((n) => n.type === 'LOW_STOCK')).toHaveLength(1);
    expect(admin.filter((n) => n.type === 'LOW_STOCK')).toHaveLength(1);
    expect(pharm[0].message).toContain(medName);
    expect(await notificationsOf(labTechB)).toHaveLength(0);
  });

  it('dispensing while already low does not alert again', async () => {
    const rx = await pendingRx(2); // 7 -> 5, already below reorder level
    await api()
      .patch(`/api/v1/prescriptions/${rx.id}/status`)
      .set(auth(pharmacistA))
      .send({ status: 'DISPENSED' })
      .expect(200);

    const pharm = await notificationsOf(pharmacistA);
    expect(pharm.filter((n) => n.type === 'LOW_STOCK')).toHaveLength(1);
  });
});
