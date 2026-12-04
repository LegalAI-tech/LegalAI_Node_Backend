import { createHash, randomBytes, randomUUID } from 'node:crypto';
import redis from '../../../config/redis.js';
import notificationService from '../../../services/notification.service.js';
import bcrypt from 'bcryptjs';
import prisma from '../../../config/database.js';
import { AppError } from '../../../middleware/error.middleware.js';
import cacheService from '../../../services/cache.service.js';
import { generateCitizenTokens, verifyRefreshToken } from '../../../utils/jwt.utils.js';
class AuthService {
    async register(email, password, name, challengeId, code) {
        if (challengeId !== undefined || code !== undefined) {
            if (typeof challengeId !== 'string' || !/^[a-f0-9-]{36}$/.test(challengeId)
                || typeof code !== 'string' || !/^[a-f0-9]{16}$/.test(code)) {
                throw new AppError('Invalid verification code.', 400);
            }
            const digest = createHash('sha256').update(code).digest('hex');
            const pending = await redis.getdel(`citizen:registration:${challengeId}:${digest}`);
            if (!pending)
                throw new AppError('Verification code is invalid or expired.', 400);
            return this.completeRegistration(pending);
        }
        if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
            || typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72
            || typeof name !== 'string' || !name.trim()) {
            throw new AppError('Enter a valid name, email and password (8–72 bytes).', 400);
        }
        const existingUser = await prisma.user.findUnique({
            where: { email },
        });
        if (existingUser) {
            throw new AppError('User already exists', 400);
        }
        const verificationCode = randomBytes(8).toString('hex');
        const registrationId = randomUUID();
        const digest = createHash('sha256').update(verificationCode).digest('hex');
        const key = `citizen:registration:${registrationId}:${digest}`;
        await redis.set(key, { email, name, password: await bcrypt.hash(password, 10) }, { ex: 600 });
        await notificationService.sendOtpEmail({
            to: email, otp: verificationCode, purpose: 'EMAIL_VERIFICATION', recipientName: 'LegalAI user',
        }, true);
        return { challengeId: registrationId };
    }
    async completeRegistration(data) {
        const user = await prisma.user.create({
            data: { ...data, provider: 'LOCAL' },
            select: {
                id: true,
                email: true,
                name: true,
                avatar: true,
            },
        });
        const { accessToken, refreshToken } = await this.startSession(user.id);
        return {
            user,
            accessToken,
            refreshToken,
        };
    }
    async login(email, password) {
        if (typeof email !== 'string' || typeof password !== 'string') {
            throw new AppError('Invalid credentials', 401);
        }
        const user = await prisma.user.findUnique({
            where: { email }
        });
        if (!user || user.provider !== 'LOCAL' || !user.password) {
            throw new AppError('Invalid credentials', 401);
        }
        const isPasswordValid = await bcrypt.compare(password, user.password);
        if (!isPasswordValid) {
            throw new AppError('Invalid credentials', 401);
        }
        await prisma.user.update({
            where: { id: user.id },
            data: { lastLoginAt: new Date() },
        });
        const { accessToken, refreshToken } = await this.startSession(user.id);
        return {
            user: {
                id: user.id,
                email: user.email,
                name: user.name,
                avatar: user.avatar,
            },
            accessToken,
            refreshToken,
        };
    }
    async refreshToken(refreshToken) {
        const decoded = verifyRefreshToken(refreshToken);
        if (decoded.userType !== 'CITIZEN' || typeof decoded.sid !== 'string') {
            throw new AppError('Please sign in again.', 401);
        }
        const tokens = generateCitizenTokens(decoded.sub, decoded.sid);
        const rotated = await prisma.refreshToken.updateMany({
            where: { id: decoded.sid, token: refreshToken, userId: decoded.sub, expiresAt: { gt: new Date() } },
            data: { token: tokens.refreshToken, expiresAt: new Date(Date.now() + 30 * 86400000) },
        });
        if (rotated.count !== 1)
            throw new AppError('Invalid refresh token', 401);
        return tokens;
    }
    async logout(userId, sessionId, allDevices = false) {
        await prisma.refreshToken.deleteMany({
            where: {
                userId,
                ...(allDevices ? {} : { id: sessionId }),
            },
        });
        await cacheService.clearUserCache(userId);
        await cacheService.clearUserRateLimits(userId);
    }
    async startSession(userId) {
        const sessionId = randomUUID();
        const tokens = generateCitizenTokens(userId, sessionId);
        await prisma.refreshToken.create({
            data: { id: sessionId, userId, token: tokens.refreshToken, expiresAt: new Date(Date.now() + 30 * 86400000) },
        });
        return tokens;
    }
}
export default new AuthService();
//# sourceMappingURL=auth.service.js.map