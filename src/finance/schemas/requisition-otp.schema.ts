import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type RequisitionOtpDocument = RequisitionOtp & Document;

/**
 * One-time code emailed to someone raising a requisition from the public form,
 * to prove the email they typed is theirs. One live code per email and campus.
 */
@Schema({ collection: 'requisition_otps', timestamps: true, versionKey: false })
export class RequisitionOtp {
  @Prop({ required: true, lowercase: true, trim: true })
  email: string;

  @Prop({ required: true, lowercase: true, trim: true })
  branchSlug: string;

  /** SHA-256 of the code; the code itself is never stored. */
  @Prop({ required: true })
  codeHash: string;

  @Prop({ required: true })
  expiresAt: Date;

  @Prop({ default: 0 })
  attempts: number;

  @Prop({ required: true })
  lastSentAt: Date;
}

export const RequisitionOtpSchema = SchemaFactory.createForClass(RequisitionOtp);

RequisitionOtpSchema.index({ email: 1, branchSlug: 1 }, { unique: true });
RequisitionOtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
