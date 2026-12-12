import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { NotificationsService } from '../src/notifications/notifications.service';

describe('Notifications (e2e)', () => {
  let app: INestApplication;
  const suffix = Date.now();
  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  let adminA: string;
  let adminB: string;
  let nurseA: string;

  // Lowercase tags: register stores emails lowercased
  async function registerHospital(tag: string) {
    const email = `admin-${tag}-${suffix}@notif.test`;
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

    const nurseEmail = `nurse-a-${suffix}@notif.test`;
    const staff = await api()
      .post('/api/v1/staff')
      .set(auth(adminA))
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
    nurseA = login.body.accessToken as string;

    // Fan-out inside hospital A only
    const svc = app.get(NotificationsService);
    const n1 = await svc.notify(a.hospitalId, {
      roles: ['NURSE'],
      type: 'LOW_STOCK',
      title: 'Low stock',
      message: 'Paracetamol is below reorder level',
    });
    const n2 = await svc.notify(a.hospitalId, {
      roles: ['HOSPITAL_ADMIN', 'NURSE'],
      title: 'Hello',
      message: 'Both roles get this one',
    });
    expect(n1).toBe(1);
    expect(n2).toBe(2);
  });

  afterAll(async () => {
    await app.close();
  });

  it('delivers to the right people and never to another hospital', async () => {
    const nurse = await api().get('/api/v1/notifications').set(auth(nurseA)).expect(200);
    const admin = await api().get('/api/v1/notifications').set(auth(adminA)).expect(200);
    const other = await api().get('/api/v1/notifications').set(auth(adminB)).expect(200);

    expect(nurse.body).toHaveLength(2);
    expect(admin.body).toHaveLength(1);
    expect(other.body).toHaveLength(0);

    const count = await api().get('/api/v1/notifications/unread-count').set(auth(nurseA)).expect(200);
    expect(count.body.count).toBe(2);
  });

  it('marks one as read and filters unread', async () => {
    const list = await api().get('/api/v1/notifications').set(auth(nurseA)).expect(200);
    const id = list.body[0].id as string;

    const read = await api().patch(`/api/v1/notifications/${id}/read`).set(auth(nurseA)).expect(200);
    expect(read.body.readAt).not.toBeNull();

    const count = await api().get('/api/v1/notifications/unread-count').set(auth(nurseA)).expect(200);
    expect(count.body.count).toBe(1);

    const unread = await api().get('/api/v1/notifications?unread=true').set(auth(nurseA)).expect(200);
    expect(unread.body).toHaveLength(1);
  });

  it("cannot read someone else's notification", async () => {
    const list = await api().get('/api/v1/notifications').set(auth(nurseA)).expect(200);
    const id = list.body[0].id as string;
    await api().patch(`/api/v1/notifications/${id}/read`).set(auth(adminA)).expect(404);
    await api().patch(`/api/v1/notifications/${id}/read`).set(auth(adminB)).expect(404);
  });

  it('marks everything as read', async () => {
    const res = await api().patch('/api/v1/notifications/read-all').set(auth(nurseA)).expect(200);
    expect(res.body.updated).toBe(1);
    const count = await api().get('/api/v1/notifications/unread-count').set(auth(nurseA)).expect(200);
    expect(count.body.count).toBe(0);
  });

  it('refuses anonymous callers and rejects bad input', async () => {
    await api().get('/api/v1/notifications').expect(401);
    await api().get('/api/v1/notifications?limit=0').set(auth(nurseA)).expect(400);
    await api().get('/api/v1/notifications?limit=500').set(auth(nurseA)).expect(400);
    await api().patch('/api/v1/notifications/not-a-uuid/read').set(auth(nurseA)).expect(400);
  });
});
