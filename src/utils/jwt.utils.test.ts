import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { generateCitizenTokens, generateLawyerTokens } from './jwt.utils.js';

test('citizen and lawyer access tokens expire at the session deadline', () => {
  const previousAccess = process.env.JWT_SECRET;
  const previousRefresh = process.env.JWT_REFRESH_SECRET;
  const secret = randomUUID();
  process.env.JWT_SECRET = secret;
  process.env.JWT_REFRESH_SECRET = randomUUID();
  try {
    for (const [token, hours] of [
      [generateCitizenTokens('citizen', 'session').accessToken, 72],
      [generateLawyerTokens('lawyer', 'verified').accessToken, 24],
    ] as const) {
      const claims = jwt.verify(token, secret) as jwt.JwtPayload;
      assert.equal(claims.exp! - claims.iat!, hours * 3600);
      jwt.verify(token, secret, { clockTimestamp: claims.exp! - 1 });
      assert.throws(() => jwt.verify(token, secret, { clockTimestamp: claims.exp }), jwt.TokenExpiredError);
    }
  } finally {
    if (previousAccess === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousAccess;
    if (previousRefresh === undefined) delete process.env.JWT_REFRESH_SECRET;
    else process.env.JWT_REFRESH_SECRET = previousRefresh;
  }
});
