import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';

describe('Super admin (e2e)', () => {
  let app: INestApplication;
  const suffix = Date.now();
  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  let superToken: string;
  let adminA: string;
  let adminB: string;
  let hospitalA: string;
  let hospitalB: string;

  // Lowercase tags: register stores emails lowercased
  async function registerHospital(tag: string) {
    const email = `admin-${tag}-${suffix}@platform.test`;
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

    const a = await registerHospital('a');
    const b = await registerHospital('b');
    adminA = a.token;
    adminB = b.token;
    hospitalA = a.hospitalId;
    hospitalB = b.hospitalId;

    // A platform user has no hospital
    const email = `super-${suffix}@platform.test`;
    await app.get(PrismaService).user.create({
      data: {
        email,
        passwordHash: await bcrypt.hash('SuperPass#12345', 10),
        firstName: 'Platform',
        lastName: 'Admin',
        role: 'SUPER_ADMIN',
        hospitalId: null,
      },
    });
    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'SuperPass#12345' });
    expect(login.status).toBe(201);
    superToken = login.body.accessToken as string;
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists hospitals with counts, without clinical data', async () => {
    const res = await api()
      .get('/api/v1/super-admin/hospitals')
      .set(auth(superToken))
      .expect(200);
    const a = res.body.find((h: { id: string }) => h.id === hospitalA);
    const b = res.body.find((h: { id: string }) => h.id === hospitalB);
    expect(a.status).toBe('ACTIVE');
    expect(a._count.users).toBeGreaterThanOrEqual(1);
    expect(a._count.patients).toBe(0);
    expect(b).toBeDefined();
    expect(a.patients).toBeUndefined();
  });

  it('refuses hospital admins and anonymous callers', async () => {
    for (const path of [
      '/api/v1/super-admin/overview',
      '/api/v1/super-admin/hospitals',
      '/api/v1/super-admin/subscriptions',
    ]) {
      await api().get(path).set(auth(adminA)).expect(403);
      await api().get(path).expect(401);
    }
    await api()
      .patch(`/api/v1/super-admin/hospitals/${hospitalB}/suspend`)
      .set(auth(adminA))
      .expect(403);
  });

  it('suspending a hospital locks out only that hospital, and can be undone', async () => {
    await api().get('/api/v1/patients').set(auth(adminA)).expect(200);

    const res = await api()
      .patch(`/api/v1/super-admin/hospitals/${hospitalA}/suspend`)
      .set(auth(superToken))
      .expect(200);
    expect(res.body.status).toBe('SUSPENDED');

    await api().get('/api/v1/patients').set(auth(adminA)).expect(401);
    await api().get('/api/v1/patients').set(auth(adminB)).expect(200);

    await api()
      .patch(`/api/v1/super-admin/hospitals/${hospitalA}/activate`)
      .set(auth(superToken))
      .expect(200);
    await api().get('/api/v1/patients').set(auth(adminA)).expect(200);
  });

  it('creates and updates one subscription per hospital', async () => {
    await api()
      .put(`/api/v1/super-admin/hospitals/${hospitalA}/subscription`)
      .set(auth(superToken))
      .send({
        plan: 'PROFESSIONAL',
        status: 'ACTIVE',
        currentPeriodEnd: '2027-12-31T00:00:00.000Z',
      })
      .expect(200);
    const second = await api()
      .put(`/api/v1/super-admin/hospitals/${hospitalA}/subscription`)
      .set(auth(superToken))
      .send({ plan: 'ENTERPRISE', status: 'ACTIVE' })
      .expect(200);
    expect(second.body.plan).toBe('ENTERPRISE');

    const list = await api()
      .get('/api/v1/super-admin/subscriptions')
      .set(auth(superToken))
      .expect(200);
    const mine = list.body.filter(
      (s: { hospitalId: string }) => s.hospitalId === hospitalA,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0].hospital.name).toBe(`Hospital a ${suffix}`);

    await api()
      .put(`/api/v1/super-admin/hospitals/${hospitalA}/subscription`)
      .set(auth(adminA))
      .send({ plan: 'ENTERPRISE', status: 'ACTIVE' })
      .expect(403);
  });

  it('shows platform totals', async () => {
    const res = await api()
      .get('/api/v1/super-admin/overview')
      .set(auth(superToken))
      .expect(200);
    expect(res.body.hospitals.total).toBeGreaterThanOrEqual(2);
    expect(res.body.hospitals.ACTIVE).toBeGreaterThanOrEqual(2);
    expect(res.body.subscriptions.ACTIVE).toBeGreaterThanOrEqual(1);
  });

  it('rejects bad input and unknown hospitals', async () => {
    await api()
      .put(`/api/v1/super-admin/hospitals/${hospitalB}/subscription`)
      .set(auth(superToken))
      .send({ plan: 'GOLD', status: 'ACTIVE' })
      .expect(400);
    await api()
      .patch('/api/v1/super-admin/hospitals/not-a-uuid/suspend')
      .set(auth(superToken))
      .expect(400);
    await api()
      .patch('/api/v1/super-admin/hospitals/00000000-0000-4000-8000-000000000000/suspend')
      .set(auth(superToken))
      .expect(404);
  });
});
