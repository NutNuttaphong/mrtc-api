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

  it('issues HttpOnly cookie on login, authenticates /auth/me via cookie, and revokes token on /auth/logout', async () => {
    // Guest check on /auth/session must return 200 { authenticated: false, user: null } (zero console 401)
    const guestSession = await request(app.getHttpServer()).get('/api/v1/auth/session').expect(200);
    expect(guestSession.body).toEqual({ authenticated: false, user: null });

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'trainee01', password: 'Trainee@1234' })
      .expect(201);

    const setCookies = loginRes.headers['set-cookie'] as unknown as string[] | undefined;
    expect(Array.isArray(setCookies)).toBe(true);
    const authCookie = (setCookies || []).find((c) => c.startsWith('mrtc_access_token='));
    expect(authCookie).toBeTruthy();
    expect(authCookie).toContain('HttpOnly');
    expect(authCookie).toContain('SameSite=Lax');

    const cookiePair = authCookie!.split(';')[0];

    // Authenticated /auth/session via HttpOnly cookie returns 200 { authenticated: true, user }
    const activeSession = await request(app.getHttpServer())
      .get('/api/v1/auth/session')
      .set('Cookie', cookiePair)
      .expect(200);
    expect(activeSession.body.authenticated).toBe(true);
    expect(activeSession.body.user.username).toBe('trainee01');

    // Authenticate purely via HttpOnly cookie (no Authorization header)
    const meRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', cookiePair)
      .expect(200);
    expect(meRes.body.username).toBe('trainee01');

    // Update profile via HttpOnly cookie
    const origOrg = meRes.body.organization;
    const patchRes = await request(app.getHttpServer())
      .patch('/api/v1/auth/me')
      .set('Cookie', cookiePair)
      .send({ organization: origOrg })
      .expect(200);
    expect(patchRes.body.organization).toBe(origOrg);

    // Logout must increment tokenVersion and clear cookie
    const logoutRes = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', cookiePair)
      .expect(201);
    expect(logoutRes.body.message).toBeTruthy();

    // Reusing the revoked cookie or Bearer token must now fail with 401
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', cookiePair)
      .expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.accessToken}`)
      .expect(401);
  });

  it('supports Package C: NBTC Radio Equipment workflow, Admin Users list, Knowledge CRUD, and UTF-8 CSV Export', async () => {
    // Re-login trainee (fresh tokenVersion after logout test above)
    const traineeLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'trainee01', password: 'Trainee@1234' })
      .expect(201);
    const freshTraineeToken = traineeLogin.body.accessToken;

    // 1. Trainee registers an NBTC Synthesizer radio device
    const regRadio = await request(app.getHttpServer())
      .post('/api/v1/radio')
      .set('Authorization', `Bearer ${freshTraineeToken}`)
      .send({
        brand: 'ICOM',
        model: 'IC-V86-T',
        serialNumber: `SN-E2E-${Date.now().toString().slice(-5)}`,
        nbtcNumber: 'กสทช. 01999-69-0001',
        networkName: 'ข่ายสื่อสาร สน.ปทุมวัน',
      })
      .expect(201);
    expect(regRadio.body.status).toBe('PENDING');

    // 2. Officer/Admin lists and approves the radio registration
    const adminRadios = await request(app.getHttpServer())
      .get('/api/v1/admin/radios?status=PENDING')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(adminRadios.body.items.some((r: { id: string }) => r.id === regRadio.body.id)).toBe(true);

    const reviewed = await request(app.getHttpServer())
      .patch(`/api/v1/admin/radios/${regRadio.body.id}/review`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED', officerRemark: 'ผ่านการตรวจสอบหมายเลข กสทช.' })
      .expect(200);
    expect(reviewed.body.status).toBe('APPROVED');

    // 3. Admin Users listing with PDPA masked citizenId
    const usersRes = await request(app.getHttpServer())
      .get('/api/v1/admin/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(usersRes.body.items.length).toBeGreaterThanOrEqual(2);
    expect(usersRes.body.items[0].citizenIdMask).toMatch(/^\d-XXXX-XXXXX-X\d-\d$/);

    // 4. Knowledge Base create & delete
    const createdKb = await request(app.getHttpServer())
      .post('/api/v1/admin/knowledge')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'E2E Test Knowledge Article',
        summary: 'Summary for automated E2E verification',
        content: 'Full body text for NBTC guideline testing.',
        category: 'LAW',
      })
      .expect(201);
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/knowledge/${createdKb.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // 5. Certificates CSV Export (UTF-8 BOM + sample cert included)
    const csvRes = await request(app.getHttpServer())
      .get('/api/v1/admin/certificates/export')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.text).toContain('MRTC-2569-100001');

    // 6. Course classroom API must require authentication (401 without token, 200 with token)
    const publicCourses = await request(app.getHttpServer()).get('/api/v1/courses').expect(200);
    expect(publicCourses.body.length).toBeGreaterThan(0);
    const firstCourseId = publicCourses.body[0].id;
    await request(app.getHttpServer()).get(`/api/v1/courses/${firstCourseId}`).expect(401);
    await request(app.getHttpServer())
      .get(`/api/v1/courses/${firstCourseId}`)
      .set('Authorization', `Bearer ${freshTraineeToken}`)
      .expect(200);

    // 7. Per-Course Exam Question Set selection API
    const coursesRes = await request(app.getHttpServer())
      .get('/api/v1/admin/courses')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const synCourse = coursesRes.body.find((c: { code: string }) => c.code === 'MRTC-SYN-01');
    const qSetRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/courses/${synCourse.id}/questions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(qSetRes.body.courseQuestions.length).toBeGreaterThan(0);

    const allActiveIds = qSetRes.body.courseQuestions.map((q: { id: string }) => q.id);
    const updatedSet = await request(app.getHttpServer())
      .patch(`/api/v1/admin/courses/${synCourse.id}/question-set`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        activeQuestionIds: allActiveIds,
        examQuestionCount: synCourse.examQuestionCount,
        passingScore: synCourse.passingScore,
        examDurationMin: synCourse.examDurationMin,
      })
      .expect(200);
    expect(updatedSet.body.courseQuestions.filter((q: { isActive: boolean }) => q.isActive).length).toBe(
      allActiveIds.length,
    );

    // 7. Grouped Question Sets Table List API
    const setsListRes = await request(app.getHttpServer())
      .get('/api/v1/admin/question-sets')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(setsListRes.body.length).toBeGreaterThanOrEqual(2);
    expect(setsListRes.body[0].examSetName).toBe('ชุดที่ 1');
  });
});
