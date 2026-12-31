import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type GcExpenseDocument = GcExpense & Document & { _id: Types.ObjectId };

export enum ExpenseCategory {
  LOGISTICS = 'logistics',
  TRANSPORTATION = 'transportation',
  PACKAGING = 'packaging',
  UTILITIES = 'utilities',
  MARKETING = 'marketing',
  SUPPLIES = 'supplies',
  OTHER = 'other',
}

@Schema({ timestamps: true, versionKey: false, collection: 'gc_expenses' })
export class GcExpense {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: true, index: true })
  branch: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'GcWeeklyOrder' })
  weeklyOrder?: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(ExpenseCategory), required: true })
  category: ExpenseCategory;

  @Prop({ type: Number, required: true, min: 0 })
  amount: number;

  @Prop({ required: true })
  description: string;

  @Prop({ type: Date, required: true })
  date: Date;

  @Prop({ type: String })
  notes?: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true })
  createdBy: Types.ObjectId;
}

export const GcExpenseSchema = SchemaFactory.createForClass(GcExpense);

GcExpenseSchema.index({ weeklyOrder: 1 });
GcExpenseSchema.index({ branch: 1, category: 1 });
