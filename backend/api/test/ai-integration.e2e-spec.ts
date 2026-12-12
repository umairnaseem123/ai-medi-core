import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AiClientService } from '../src/ai-integration/ai-client.service';

describe('AI integration (e2e)', () => {
  let app: INestApplication;
  const suffix = Date.now();
  const api = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  let adminToken: string;
  let nurseToken: string;

  beforeAll(async () => {
    // Stub the client so the test never depends on a running FastAPI service
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AiClientService)
      .useValue({
        status: async () => ({
          available: true,
          service: 'medicore-ai-service',
          version: '0.1.0',
        }),
      })
      .compile();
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

    const reg = await api()
      .post('/api/v1/auth/register')
      .send({
        organizationName: `Org ai ${suffix}`,
        hospitalName: `Hospital ai ${suffix}`,
        firstName: 'Test',
        lastName: 'Adminai',
        email: `admin-ai-${suffix}@aiint.test`,
        password: 'IsolationPass#123',
      });
    expect(reg.status).toBe(201);
    adminToken = reg.body.accessToken as string;

    const nurseEmail = `nurse-ai-${suffix}@aiint.test`;
    await api()
      .post('/api/v1/staff')
      .set(auth(adminToken))
      .send({
        firstName: 'Nina',
        lastName: 'Nurse',
        email: nurseEmail,
        password: 'NursePass#12345',
        role: 'NURSE',
      })
      .expect(201);
    const login = await api()
      .post('/api/v1/auth/login')
      .send({ email: nurseEmail, password: 'NursePass#12345' });
    expect(login.status).toBe(201);
    nurseToken = login.body.accessToken as string;
  });

  afterAll(async () => {
    await app.close();
  });

  it('a hospital admin can read the AI service status', async () => {
    const res = await api()
      .get('/api/v1/ai/status')
      .set(auth(adminToken))
      .expect(200);
    expect(res.body.available).toBe(true);
    expect(res.body.service).toBe('medicore-ai-service');
  });

  it('refuses non-admin roles and anonymous callers', async () => {
    await api().get('/api/v1/ai/status').set(auth(nurseToken)).expect(403);
    await api().get('/api/v1/ai/status').expect(401);
  });

  it('reports "unreachable" instead of throwing when the service is down', async () => {
    const config = {
      get: (k: string) =>
        ({ AI_SERVICE_URL: 'http://127.0.0.1:1', AI_SERVICE_KEY: 'x' })[k],
    } as unknown as ConfigService;
    const status = await new AiClientService(config).status();
    expect(status).toEqual({ available: false, reason: 'unreachable' });
  });
});
