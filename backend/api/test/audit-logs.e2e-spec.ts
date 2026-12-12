import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuditService } from '../src/audit/audit.service';
import { PrismaService } from '../src/database/prisma.service';

describe('Audit logs (e2e)', () => {
  let app: INestApplication;
  const suffix = Date.now();
  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  let tokenA: string;
  let tokenB: string;
  let nurseTokenA: string;
  let hospitalA: string;
  let hospitalB: string;
  let userA: string;

  async function registerHospital(tag: string) {
    const email = `admin-${tag}-${suffix}@audit.test`;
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

    const a = await registerHospital('A');
    const b = await registerHospital('B');
    tokenA = a.token;
    tokenB = b.token;
    hospitalA = a.hospitalId;
    hospitalB = b.hospitalId;
    userA = a.userId;

    // A non-admin user inside hospital A
    const email = `nurse-A-${suffix}@audit.test`;
    await api()
      .post('/api/v1/staff')
      .set(auth(tokenA))
      .send({
        firstName: 'Nina',
        lastName: 'Nurse',
        email,
        password: 'NursePass#12345',
        role: 'NURSE',
      })
      .expect(201);
    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'NursePass#12345' });
    nurseTokenA = login.body.accessToken as string;

    // Seed audit entries: 5 for hospital A, 2 for hospital B
    const audit = app.get(AuditService);
    for (let i = 0; i < 5; i++) {
      await audit.log({
        hospitalId: hospitalA,
        userId: userA,
        action: i % 2 === 0 ? 'READ' : 'CREATE',
        entity: 'Patient',
        entityId: `pat-a-${i}`,
      });
    }
    for (let i = 0; i < 2; i++) {
      await audit.log({
        hospitalId: hospitalB,
        userId: b.userId,
        action: 'READ',
        entity: 'Patient',
        entityId: `pat-b-${i}`,
      });
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('a hospital admin sees only their own hospital logs', async () => {
    const res = await api()
      .get('/api/v1/audit-logs')
      .set(auth(tokenA))
      .expect(200);
    const ids = res.body.items.map((l: { entityId: string }) => l.entityId);
    expect(ids.some((id: string) => id.startsWith('pat-a-'))).toBe(true);
    expect(ids.some((id: string) => id.startsWith('pat-b-'))).toBe(false);

    const resB = await api()
      .get('/api/v1/audit-logs')
      .set(auth(tokenB))
      .expect(200);
    const idsB = resB.body.items.map((l: { entityId: string }) => l.entityId);
    expect(idsB.every((id: string) => id.startsWith('pat-b-'))).toBe(true);
  });

  it('non-admin roles and anonymous callers are refused', async () => {
    await api().get('/api/v1/audit-logs').set(auth(nurseTokenA)).expect(403);
    await api().get('/api/v1/audit-logs').expect(401);
  });

  it('filters by action and entityId', async () => {
    const byAction = await api()
      .get('/api/v1/audit-logs?action=CREATE')
      .set(auth(tokenA))
      .expect(200);
    expect(byAction.body.items.length).toBe(2);
    expect(
      byAction.body.items.every((l: { action: string }) => l.action === 'CREATE'),
    ).toBe(true);

    const byEntity = await api()
      .get('/api/v1/audit-logs?entityId=pat-a-3')
      .set(auth(tokenA))
      .expect(200);
    expect(byEntity.body.items).toHaveLength(1);
  });

  it('paginates with a cursor without repeating rows', async () => {
    const first = await api()
      .get('/api/v1/audit-logs?limit=2')
      .set(auth(tokenA))
      .expect(200);
    expect(first.body.items).toHaveLength(2);
    expect(first.body.nextCursor).toBeTruthy();

    const second = await api()
      .get(`/api/v1/audit-logs?limit=2&cursor=${first.body.nextCursor}`)
      .set(auth(tokenA))
      .expect(200);
    const firstIds = first.body.items.map((l: { id: string }) => l.id);
    for (const l of second.body.items) {
      expect(firstIds).not.toContain(l.id);
    }
  });

  it("refuses another hospital's cursor", async () => {
    const b = await api()
      .get('/api/v1/audit-logs?limit=1')
      .set(auth(tokenB))
      .expect(200);
    const foreignCursor = b.body.items[0].id as string;
    await api()
      .get(`/api/v1/audit-logs?cursor=${foreignCursor}`)
      .set(auth(tokenA))
      .expect(400);
  });

  it('rejects bad input', async () => {
    await api()
      .get('/api/v1/audit-logs?limit=1000')
      .set(auth(tokenA))
      .expect(400);
    await api()
      .get('/api/v1/audit-logs?from=2026-12-31&to=2026-01-01')
      .set(auth(tokenA))
      .expect(400);
    await api()
      .get('/api/v1/audit-logs?userId=not-a-uuid')
      .set(auth(tokenA))
      .expect(400);
  });
});
