import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as crypto from 'crypto';
import { QueueService } from '../queue/queue.service';
import {
  RequisitionOtp,
  RequisitionOtpDocument,
} from './schemas/requisition-otp.schema';

const CODE_TTL_MINUTES = 10;
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_ATTEMPTS = 5;
/** How long a confirmed email stays good for filling in and submitting the form. */
const VERIFIED_TTL_MINUTES = 120;

@Injectable()
export class RequisitionOtpService {
  private readonly logger = new Logger(RequisitionOtpService.name);

  constructor(
    @InjectModel(RequisitionOtp.name)
    private readonly otpModel: Model<RequisitionOtpDocument>,
    private readonly queueService: QueueService,
    private readonly configService: ConfigService,
  ) {}

  private key(email: string, branchSlug: string) {
    return { email: email.trim().toLowerCase(), branchSlug: branchSlug.trim().toLowerCase() };
  }

  private hashCode(code: string, email: string): string {
    return crypto.createHash('sha256').update(`${email}:${code}`).digest('hex');
  }

  private sign(payload: string): string {
    const secret = this.configService.get<string>('JWT_SECRET');
    if (!secret) throw new Error('JWT_SECRET is not configured');
    return crypto.createHmac('sha256', secret).update(`requisition-otp:${payload}`).digest('hex');
  }

  /**
   * Email a fresh six-digit code. Returns how long the caller must wait before
   * asking again; a request inside that window sends nothing.
   */
  async sendCode(
    email: string,
    branchSlug: string,
    name?: string,
  ): Promise<{ sent: boolean; retryAfterSeconds: number }> {
    const key = this.key(email, branchSlug);
    const existing = await this.otpModel.findOne(key).lean();
    if (existing) {
      const waited = (Date.now() - new Date(existing.lastSentAt).getTime()) / 1000;
      if (waited < RESEND_COOLDOWN_SECONDS) {
        return { sent: false, retryAfterSeconds: Math.ceil(RESEND_COOLDOWN_SECONDS - waited) };
      }
    }

    const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
    const now = new Date();
    await this.otpModel.findOneAndUpdate(
      key,
      {
        $set: {
          codeHash: this.hashCode(code, key.email),
          expiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60_000),
          attempts: 0,
          lastSentAt: now,
        },
      },
      { upsert: true },
    );

    // Email goes through the queue so the form never waits on (or fails with) the mail server.
    this.queueService
      .queueRequestorSubmissionNotification(
        'email-verification',
        this.buildEmail(code, name),
        `${code} is your expense request code`,
        [{ email: key.email, name }],
      )
      .catch((error) => this.logger.error('Failed to queue requisition code email', error));

    return { sent: true, retryAfterSeconds: RESEND_COOLDOWN_SECONDS };
  }

  /** Check a code. On success the code is used up and a proof token is returned. */
  async verifyCode(email: string, branchSlug: string, code: string): Promise<string> {
    const key = this.key(email, branchSlug);
    const record = await this.otpModel.findOne(key);

    if (!record || record.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('This code has expired. Please request a new one.');
    }
    if (record.attempts >= MAX_ATTEMPTS) {
      throw new BadRequestException('Too many incorrect attempts. Please request a new code.');
    }

    const expected = Buffer.from(record.codeHash, 'hex');
    const given = Buffer.from(this.hashCode(code, key.email), 'hex');
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
      await this.otpModel.updateOne({ _id: record._id }, { $inc: { attempts: 1 } });
      throw new BadRequestException('That code is not correct. Please check and try again.');
    }

    await this.otpModel.deleteOne({ _id: record._id });

    const expires = Date.now() + VERIFIED_TTL_MINUTES * 60_000;
    return `${expires}.${this.sign(`${key.email}|${key.branchSlug}|${expires}`)}`;
  }

  /** Refuse a submission unless it carries proof that this email was confirmed for this campus. */
  assertVerified(email: string, branchSlug: string, token?: string): void {
    const message =
      'Please confirm your email with the code we sent before raising a requisition. Refresh the page to start again.';
    const [expiresRaw, signature] = String(token || '').split('.');
    const expires = Number(expiresRaw);
    if (!signature || !Number.isFinite(expires) || expires < Date.now()) {
      throw new ForbiddenException(message);
    }
    const key = this.key(email, branchSlug);
    const expected = Buffer.from(this.sign(`${key.email}|${key.branchSlug}|${expires}`), 'hex');
    const given = Buffer.from(signature, 'hex');
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
      throw new ForbiddenException(message);
    }
  }

  private buildEmail(code: string, name?: string): string {
    const greeting = name ? `Hi ${name.split(' ')[0]},` : 'Hello,';
    return `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; color: #1f2937;">
  <p style="font-size: 15px; margin: 0 0 16px;">${greeting}</p>
  <p style="font-size: 15px; line-height: 1.5; margin: 0 0 24px;">Use this code to continue your expense request:</p>
  <p style="font-size: 32px; font-weight: 700; letter-spacing: 8px; text-align: center; background: #f3f4f6; border-radius: 12px; padding: 18px 0; margin: 0 0 24px;">${code}</p>
  <p style="font-size: 13px; line-height: 1.5; color: #6b7280; margin: 0;">The code expires in ${CODE_TTL_MINUTES} minutes. If you did not ask for it, you can ignore this email.</p>
</div>`;
  }
}
