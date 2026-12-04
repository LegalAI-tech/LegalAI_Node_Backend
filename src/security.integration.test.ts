import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, generateKeyPairSync } from 'node:crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

// Run only against an explicitly supplied disposable loopback PostgreSQL cluster.
test('security controls through the Express API and PostgreSQL', { skip: !process.env.LEGALAI_TEST_DATABASE_URL }, async t => {
  const database = new URL(process.env.LEGALAI_TEST_DATABASE_URL!);
  assert.equal(database.hostname, '127.0.0.1');
  process.env.DATABASE_URL = database.href;
  Object.assign(process.env, {
    NODE_ENV: 'test', JWT_SECRET: randomUUID(), JWT_REFRESH_SECRET: randomUUID(),
    FIREBASE_CLIENT_EMAIL: 'test@demo.invalid', FIREBASE_PROJECT_ID: 'demo-legalai',
    FIREBASE_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({format:'pem',type:'pkcs8'}),
    ENCRYPTION_KEY: 'ab'.repeat(32), RESEND_API_KEY: 'test-only',
    UPSTASH_REDIS_REST_URL: 'https://example.invalid', UPSTASH_REDIS_REST_TOKEN: 'test-only',
  });
  const pending = new Map<string, string>();
  const redisFixture = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const commands = JSON.parse(body);
    const replies = commands.map(([command, key, value]: string[]) => {
      switch (command.toLowerCase()) {
        case 'set':
          pending.set(key, value);
          return { result: Buffer.from('OK').toString('base64') };
        case 'getdel': {
          const saved = pending.get(key);
          pending.delete(key);
          return { result: saved === undefined ? null : Buffer.from(saved).toString('base64') };
        }
        case 'del': return { result: Number(pending.delete(key)) };
        default: return { error: 'Unsupported test command: ' + command };
      }
    });
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(replies));
  });
  await new Promise<void>(resolve => redisFixture.listen(0, '127.0.0.1', resolve));
  t.after(() => redisFixture.close());
  process.env.UPSTASH_REDIS_REST_URL = 'http://127.0.0.1:' + (redisFixture.address() as AddressInfo).port;
  const {default: app} = await import('./app.js');
  const {default: db} = await import('./config/database.js');
  const {default: notifications} = await import('./services/notification.service.js');
  const {default: python} = await import('./services/python-backend.service.js');
  const {default: otp} = await import('./services/otp.service.js');
  const {generateLawyerTokens, generateFirmTokens, generateTwoFaTempToken} = await import('./utils/jwt.utils.js');
  const {getAuth} = await import('firebase-admin/auth');
  const {firebaseApp} = await import('./config/firebase.js');
  const {default: auth} = await import('./module/auth/citizen/auth.service.js');
  t.after(() => db.$disconnect());
  let emailed = '';
  t.mock.method(notifications, 'sendOtpEmail', async ({otp}) => { emailed = otp; });
  const suffix = randomUUID();
  const identity = {email: suffix + '@example.test', name:'Test Citizen', password:'test passphrase 123'};
  const makeLawyer = (name: string) => db.lawyerUser.create({data:{
    email: name + suffix + '@example.test', name, encryptedPhone:'fixture', encryptedBarNumber:'fixture',
    practiceAreas:[], barCouncilState:'Delhi',
  }});
  const [a,b] = await Promise.all([makeLawyer('a'), makeLawyer('b')]);
  const firm = await db.firmUser.create({data:{email:'firm'+identity.email, name:'Fixture', firmName:'Fixture',
    encryptedPhone:'fixture', encryptedRegistrationNumber:'fixture', city:'Delhi', state:'Delhi', password:'unused'}});
  const tokenA = generateLawyerTokens(a.id, a.verificationStatus).accessToken;
  const firmToken = generateFirmTokens(firm.id, firm.verificationStatus).accessToken;
  const matter = await db.matter.create({data:{lawyerId:a.id,title:'Owned matter'}});
  const other = await db.matter.create({data:{lawyerId:b.id,title:'Other matter'}});
  const protectedEvent = await db.matterEvent.create({data:{matterId:other.id,title:'Unchanged',eventDate:new Date(),reminderDays:[]}});
  const http = request(app);
  let userId = '';
  let session: {accessToken:string;refreshToken:string};

  await t.test('events validate both the supplied matter and its ownership', async () => {
    const endpoint = '/api/lawyer/events/' + protectedEvent.id;
    await http.patch(endpoint).auth(tokenA,{type:'bearer'}).send({matterId: null,title:'Edit'}).expect(400);
    await http.patch(endpoint).auth(tokenA,{type:'bearer'}).send({matterId:matter.id,title:'Edit'}).expect(404);
    await http.delete(endpoint).auth(tokenA,{type:'bearer'}).send({matterId:other.id}).expect(404);
    assert.equal((await db.matterEvent.findUniqueOrThrow({where:{id:protectedEvent.id}})).title,'Unchanged');
    await http.get('/api/lawyer/matter/'+matter.id+'/events').auth(tokenA,{type:'bearer'}).expect(200);
  });

  await t.test('registration binds the emailed code to one signup and consumes it once', async () => {
    const result = await http.post('/api/auth/register').send(identity).expect(201);
    const challengeId = result.body.data.challengeId;
    assert.ok(challengeId && emailed);
    assert.equal(result.body.data.accessToken, undefined);
    assert.equal(await db.user.count({where:{email:identity.email}}),0);
    await http.post('/api/auth/register').send({challengeId,code:'0'.repeat(16)}).expect(400);
    const completed = await http.post('/api/auth/register').send({challengeId,code:emailed}).expect(201);
    session = completed.body.data;
    userId = completed.body.data.user.id;
    await assert.rejects(auth.register('', '', '', challengeId, emailed), /invalid or expired/);
    await http.get('/api/auth/me').auth(session.accessToken,{type:'bearer'}).expect(200);
  });

  await t.test('Google sign-in checks provider, verified email, stored provider and UID', async () => {
    const email = 'google'+identity.email;
    const claims = {uid:'test-google-uid',email,email_verified:false,firebase:{sign_in_provider:'google.com'}};
    t.mock.method(getAuth(firebaseApp), 'verifyIdToken', async () => claims);
    const google = () => http.post('/api/auth/google/firebase').send({idToken:'fixture'});
    await google().expect(401);
    const {default: firebaseLogin} = await import('./services/firebase-auth.service.js');
    const signIn = () => firebaseLogin.citizenGoogleLogin('fixture');
    claims.email_verified = true;
    claims.firebase.sign_in_provider = 'password';
    await assert.rejects(signIn(), { statusCode: 401 });
    claims.firebase.sign_in_provider = 'google.com';
    claims.email = identity.email;
    await assert.rejects(signIn(), /original account method/);
    claims.email = email;
    await google().expect(200);
    claims.uid = 'different-uid';
    await assert.rejects(signIn(), /original account method/);
    const hash = await bcrypt.hash(identity.password, 4);
    await db.user.update({where:{email},data:{password:hash}});
    await assert.rejects(auth.login(email,identity.password), /Invalid credentials/);
  });

  await t.test('failed remote deletion retains a retryable row, then removes it on success', async () => {
    const doc = await db.matterDocument.create({data:{matterId:matter.id,uploadedBy:a.id,type:'UPLOADED',
      title:'Fixture',vectorDocId:'fixture-upload',vectorIndexed:true}});
    let attempts = 0;
    t.mock.method(python, 'deleteMatterUpload', async (caller,id) => {
      assert.equal(caller.tenant,'lawyer:'+a.id); assert.equal(caller.matter,matter.id); assert.equal(id,'fixture-upload');
      if (++attempts === 1) throw new Error('Fixture storage unavailable');
    });
    const endpoint = '/api/lawyer/matter/'+matter.id+'/documents/'+doc.id;
    await http.delete(endpoint).auth(tokenA,{type:'bearer'}).expect(500);
    assert.ok(await db.matterDocument.findUnique({where:{id:doc.id}}));
    await http.delete(endpoint).auth(tokenA,{type:'bearer'}).expect(200);
    assert.equal(await db.matterDocument.findUnique({where:{id:doc.id}}),null);
  });

  await t.test('professional document routes enforce role, MFA and current lock status', async () => {
    t.mock.method(python, 'listTemplates', async () => []);
    for (const [id,role,token,table] of [[a.id,'LAWYER',tokenA,db.lawyerUser],[firm.id,'FIRM_ADMIN',firmToken,db.firmUser]] as const) {
      const docs = (bearer:string) => http.get('/api/documents/templates').auth(bearer,{type:'bearer'});
      await docs(generateTwoFaTempToken(id,role)).expect(401);
      await docs(token).expect(200);
      await table.update({where:{id},data:{isLocked:true}});
      await docs(token).expect(403);
    }
  });

  await t.test('logout selectively revokes sessions and all-device logout revokes rotated tokens', async () => {
    const second = await auth.login(identity.email,identity.password);
    await http.post('/api/auth/logout').auth(session.accessToken,{type:'bearer'}).send({}).expect(200);
    await http.get('/api/auth/me').auth(session.accessToken,{type:'bearer'}).expect(401);
    await assert.rejects(auth.refreshToken(session.refreshToken));
    const rotated = await auth.refreshToken(second.refreshToken);
    await assert.rejects(auth.refreshToken(second.refreshToken));
    const third = await auth.startSession(userId);
    await http.post('/api/auth/logout').auth(rotated.accessToken,{type:'bearer'}).send({allDevices:true}).expect(200);
    for (const tokens of [rotated, third]) {
      await http.get('/api/auth/me').auth(tokens.accessToken,{type:'bearer'}).expect(401);
      await assert.rejects(auth.refreshToken(tokens.refreshToken));
    }
  });

  await t.test('concurrent OTP verification consumes one code once and respects attempt limits', async () => {
    const hashedOtp = await bcrypt.hash('123456', 4);
    for (const [id,role] of [[a.id,'lawyer'],[firm.id,'firm']] as const) {
      const seed = async () => {
        const data = {hashedOtp, purpose:'PASSWORD_RESET' as const, expiresAt:new Date(Date.now()+60000)};
        return role === 'lawyer' ? db.otpRecord.create({data:{...data,lawyerId:id}}) : db.firmOtpRecord.create({data:{...data,firmId:id}});
      };
      const verify = (code:string) => otp.verify(id,role,'PASSWORD_RESET',code);
      await seed();
      const results = await Promise.allSettled(Array.from({length:8}, () => verify('123456')));
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
      const row = await seed();
      const failed = await Promise.allSettled(Array.from({length:8}, () => verify('000000')));
      assert.ok(failed.every(r=>r.status==='rejected'));
      await assert.rejects(verify('123456'));
      const where = {id:row.id};
      const latest = role === 'lawyer' ? await db.otpRecord.findUniqueOrThrow({where}) : await db.firmOtpRecord.findUniqueOrThrow({where});
      assert.equal(latest.attempts,3);
    }
  });
});
