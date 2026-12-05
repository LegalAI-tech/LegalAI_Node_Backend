import { randomInt } from 'crypto';
import bcrypt from 'bcryptjs';
import prisma from '../config/database.js';
import redis from '../config/redis.js';
import { AppError } from '../middleware/error.middleware.js';
import { logger } from '../utils/logger.js';
const OTP_DIGITS = 6;
const OTP_EXPIRY_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 3;
const OTP_HOURLY_LIMIT = 5;
const BCRYPT_ROUNDS = 10;
class OtpService {
    async generate(userId, userType, purpose, ipAddress, userAgent) {
        await this.enforceHourlyLimit(userId, userType);
        await this.invalidateExisting(userId, userType, purpose);
        const rawOtp = this.generateRawOtp();
        if (process.env.NODE_ENV !== 'production') {
            logger.info(`[DEV] OTP for ${userId} (${purpose}): ${rawOtp}`);
        }
        const hashedOtp = await bcrypt.hash(rawOtp, BCRYPT_ROUNDS);
        const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);
        if (userType === 'lawyer') {
            await prisma.otpRecord.create({
                data: {
                    lawyerId: userId,
                    hashedOtp,
                    purpose,
                    maxAttempts: OTP_MAX_ATTEMPTS,
                    expiresAt,
                    ipAddress,
                    userAgent,
                },
            });
        }
        else {
            await prisma.firmOtpRecord.create({
                data: {
                    firmId: userId,
                    hashedOtp,
                    purpose,
                    maxAttempts: OTP_MAX_ATTEMPTS,
                    expiresAt,
                    ipAddress,
                    userAgent,
                },
            });
        }
        await this.incrementHourlyCount(userId, userType);
        logger.info('OTP generated', { userId, userType, purpose });
        return rawOtp;
    }
    async verify(userId, userType, purpose, submittedOtp) {
        const record = await this.findActiveRecord(userId, userType, purpose);
        if (!record) {
            throw new AppError('No valid OTP found. Please request a new one.', 400, 'OTP_NOT_FOUND');
        }
        const active = {
            id: record.id, usedAt: null, invalidatedAt: null, expiresAt: { gt: new Date() },
        };
        const reservation = { where: { ...active, attempts: { lt: record.maxAttempts } },
            data: { attempts: { increment: 1 } } };
        const reserved = userType === 'lawyer'
            ? await prisma.otpRecord.updateMany(reservation)
            : await prisma.firmOtpRecord.updateMany(reservation);
        if (reserved.count !== 1) {
            throw new AppError('Verification code expired or attempts exhausted.', 400, 'OTP_UNAVAILABLE');
        }
        if (!await bcrypt.compare(submittedOtp, record.hashedOtp)) {
            throw new AppError('Invalid verification code.', 400, 'OTP_INVALID');
        }
        const consumption = {
            where: { ...active, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() },
        };
        const consumed = userType === 'lawyer'
            ? await prisma.otpRecord.updateMany(consumption)
            : await prisma.firmOtpRecord.updateMany(consumption);
        if (consumed.count !== 1) {
            throw new AppError('Verification code is no longer active.', 400, 'OTP_UNAVAILABLE');
        }
        logger.info('OTP verified successfully', { userId, userType, purpose });
    }
    generateRawOtp() {
        const otp = randomInt(0, 999999);
        return otp.toString().padStart(OTP_DIGITS, '0');
    }
    async enforceHourlyLimit(userId, userType) {
        const key = `otp:hourly:${userType}:${userId}`;
        const current = await redis.get(key);
        const count = current ? parseInt(current) : 0;
        if (count >= OTP_HOURLY_LIMIT) {
            throw new AppError('Too many OTP requests. Please try again in an hour.', 429, 'OTP_RATE_LIMIT');
        }
    }
    async incrementHourlyCount(userId, userType) {
        const key = `otp:hourly:${userType}:${userId}`;
        const current = await redis.incr(key);
        if (current === 1) {
            await redis.expire(key, 3600);
        }
    }
    async invalidateExisting(userId, userType, purpose) {
        const now = new Date();
        if (userType === 'lawyer') {
            await prisma.otpRecord.updateMany({
                where: {
                    lawyerId: userId,
                    purpose,
                    usedAt: null,
                    invalidatedAt: null,
                    expiresAt: { gte: now },
                },
                data: { invalidatedAt: now },
            });
        }
        else {
            await prisma.firmOtpRecord.updateMany({
                where: {
                    firmId: userId,
                    purpose,
                    usedAt: null,
                    invalidatedAt: null,
                    expiresAt: { gte: now },
                },
                data: { invalidatedAt: now },
            });
        }
    }
    async findActiveRecord(userId, userType, purpose) {
        const now = new Date();
        if (userType === 'lawyer') {
            return prisma.otpRecord.findFirst({
                where: {
                    lawyerId: userId,
                    purpose,
                    usedAt: null,
                    invalidatedAt: null,
                    expiresAt: { gte: now },
                },
                orderBy: { createdAt: 'desc' },
            });
        }
        else {
            return prisma.firmOtpRecord.findFirst({
                where: {
                    firmId: userId,
                    purpose,
                    usedAt: null,
                    invalidatedAt: null,
                    expiresAt: { gte: now },
                },
                orderBy: { createdAt: 'desc' },
            });
        }
    }
}
export const otpService = new OtpService();
export default otpService;
//# sourceMappingURL=otp.service.js.map