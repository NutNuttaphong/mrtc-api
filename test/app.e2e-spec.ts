import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';

describe('MRTC API End-to-End & QA Regression Suite (Supertest)', () => {
  let app: INestApplication;
  let traineeToken: string;
  let adminToken: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/portal/health returns ok and connected database', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/portal/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('connected');
  });

  it('GET /api/v1/certificates/verify validates sample certificate with PDPA masking', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/certificates/verify?code=MRTC-2569-100001')
      .expect(200);

    expect(res.body.valid).toBe(true);
    expect(res.body.status).toBe('ACTIVE');
    expect(res.body.certificate.holderCitizenIdMask).toMatch(/^\d-XXXX-XXXXX-X\d-\d$/);
  });

  it('POST /api/v1/auth/login authenticates trainee and rejects invalid password', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'trainee01', password: 'WrongPassword' })
      .expect(401);

    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'trainee01', password: 'Trainee@1234' })
      .expect(201);

    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.user.role).toBe('TRAINEE');
    traineeToken = res.body.accessToken;
  });

  it('POST /api/v1/auth/register rejects unknown DTO fields, invalid MOD 11, and uppercase duplicate email with 409 (BUG-005)', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        citizenId: '1100501234568',
        username: 'bad_field_user',
        password: 'Password@123',
        prefix: 'นาย',
        firstName: 'สมชาย',
        lastName: 'ทดสอบ',
        email: 'bad@example.com',
        phone: '0812345678',
        pdpaAccepted: true,
        otpCode: '123456',
        injectedAdminFlag: true,
      })
      .expect(400);

    const mod11Res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        citizenId: '1100501234568',
        username: 'invalid_mod11',
        password: 'Password@123',
        prefix: 'นาย',
        firstName: 'สมชาย',
        lastName: 'ทดสอบ',
        email: 'mod11@example.com',
        phone: '0812345678',
        pdpaAccepted: true,
        otpCode: '123456',
      })
      .expect(400);
    expect(mod11Res.body.message).toContain('MOD 11');

    // BUG-005: Duplicate email in UPPERCASE must return 409 Conflict, NOT 500
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        citizenId: '1100809876547',
        username: 'dup_upper_email_test',
        password: 'Password@123',
        prefix: 'นาย',
        firstName: 'สมชาย',
        lastName: 'ทดสอบ',
        email: 'TRAINEE01@MRTC.POLICE.LOCAL',
        phone: '0891234567',
        pdpaAccepted: true,
        otpCode: '123456',
      })
      .expect(409);
  });

  it('POST /api/v1/auth/otp/request RESET_PASSWORD normalizes email and avoids 404 enumeration (BUG-009)', async () => {
    const unknownRes = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/request')
      .send({ target: 'no_such_user_999@example.com', purpose: 'RESET_PASSWORD' })
      .expect(201);
    expect(unknownRes.body.devCode).toBeUndefined();

    const upperRes = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/request')
      .send({ target: 'TRAINEE01@MRTC.POLICE.LOCAL', purpose: 'RESET_PASSWORD' })
      .expect(201);
    expect(upperRes.body.refCode).toBeTruthy();
  });

  it('enforces RBAC, safe NaN pagination (BUG-006), blank question rejection (BUG-012), and blocks deleting course with certificates (BUG-003)', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${traineeToken}`)
      .expect(403);

    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'admin_rtp', password: 'Admin@1234' })
      .expect(201);
    adminToken = adminLogin.body.accessToken;

    const overview = await request(app.getHttpServer())
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(overview.body.kpis.totalUsers).toBeGreaterThanOrEqual(2);

    // BUG-006: NaN pagination params must return 200 with safe fallback (NOT 500)
    const badPageCerts = await request(app.getHttpServer())
      .get('/api/v1/admin/certificates?page=abc&limit=xyz')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(badPageCerts.body.meta.page).toBe(1);
    expect(badPageCerts.body.meta.limit).toBe(10);

    const badPageQuestions = await request(app.getHttpServer())
      .get('/api/v1/admin/questions?page=abc&limit=xyz')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(badPageQuestions.body.meta.page).toBe(1);

    // BUG-012: Blank whitespace question/options must be rejected with 400
    const adminCourses = await request(app.getHttpServer())
      .get('/api/v1/admin/courses')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const synCourse = adminCourses.body.find((c: { code: string }) => c.code === 'MRTC-SYN-01');

    await request(app.getHttpServer())
      .post('/api/v1/admin/questions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        courseId: synCourse.id,
        questionText: '   ',
        options: ['', '   ', 'ค', 'ง'],
        correctIndex: 0,
      })
      .expect(400);

    // BUG-003: Deleting MRTC-SYN-01 (which has certificate MRTC-2569-100001) must fail with 409 Conflict!
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/courses/${synCourse.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);

    // Verify certificate still exists and is ACTIVE
    const verifyAfter = await request(app.getHttpServer())
      .get('/api/v1/certificates/verify?code=MRTC-2569-100001')
      .expect(200);
    expect(verifyAfter.body.valid).toBe(true);
  });

  it('blocks Trainee from accessing unpublished Draft courses (BUG-004) and cleans up draft course', async () => {
    const draftCode = `MRTC-DRAFT-${Date.now().toString().slice(-4)}`;
    const created = await request(app.getHttpServer())
      .post('/api/v1/admin/courses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: draftCode,
        title: 'Draft Test Course',
        subtitle: 'Internal Draft',
        description: 'Should not be accessible by trainees',
        isPublished: false,
      })
      .expect(201);

    const draftId = created.body.id;
    try {
      await request(app.getHttpServer())
        .get(`/api/v1/courses/${draftId}`)
        .set('Authorization', `Bearer ${traineeToken}`)
        .expect(404);

      await request(app.getHttpServer())
        .post(`/api/v1/exams/courses/${draftId}/start`)
        .set('Authorization', `Bearer ${traineeToken}`)
        .expect(404);
    } finally {
      await request(app.getHttpServer())
        .delete(`/api/v1/admin/courses/${draftId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
    }
  });
});
