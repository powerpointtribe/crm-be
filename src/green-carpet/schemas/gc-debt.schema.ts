import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type GcDebtDocument = GcDebt & Document & { _id: Types.ObjectId };

export enum DebtStatus {
  OUTSTANDING = 'outstanding',
  PARTIAL = 'partial',
  PAID = 'paid',
}

@Schema({ timestamps: true, versionKey: false, collection: 'gc_debts' })
export class GcDebt {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: true, index: true })
  branch: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'GcCustomer', required: true, index: true })
  customer: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'GcWeeklyOrder' })
  weeklyOrder?: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 0 })
  amount: number;

  @Prop({ type: Number, default: 0, min: 0 })
  amountPaid: number;

  @Prop({ required: true })
  description: string;

  @Prop({ type: Date, required: true })
  dateCreated: Date;

  @Prop({ type: Date })
  datePaid?: Date;

  @Prop({
    type: String,
    enum: Object.values(DebtStatus),
    default: DebtStatus.OUTSTANDING,
  })
  status: DebtStatus;

  @Prop({ type: String })
  notes?: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true })
  createdBy: Types.ObjectId;
}

export const GcDebtSchema = SchemaFactory.createForClass(GcDebt);

GcDebtSchema.virtual('outstandingAmount').get(function () {
  return this.amount - this.amountPaid;
});

GcDebtSchema.pre('save', function (next) {
  if (this.amountPaid >= this.amount) {
    this.status = DebtStatus.PAID;
    if (!this.datePaid) {
      this.datePaid = new Date();
    }
  } else if (this.amountPaid > 0) {
    this.status = DebtStatus.PARTIAL;
  } else {
    this.status = DebtStatus.OUTSTANDING;
  }
  next();
});

GcDebtSchema.index({ branch: 1, status: 1 });
GcDebtSchema.index({ customer: 1 });
GcDebtSchema.index({ weeklyOrder: 1 });
