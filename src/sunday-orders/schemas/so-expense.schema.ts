import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type SoExpenseDocument = SoExpense & Document & { _id: Types.ObjectId };

export enum ExpenseCategory {
  LOGISTICS = 'logistics',
  TRANSPORTATION = 'transportation',
  PACKAGING = 'packaging',
  UTILITIES = 'utilities',
  MARKETING = 'marketing',
  SUPPLIES = 'supplies',
  OTHER = 'other',
}

@Schema({ timestamps: true, versionKey: false, collection: 'so_expenses' })
export class SoExpense {
  @Prop({ type: Types.ObjectId, ref: 'Branch', required: true, index: true })
  branch: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'SoWeeklyOrder' })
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

  @Prop({ type: Types.ObjectId, ref: 'Member', required: true })
  createdBy: Types.ObjectId;
}

export const SoExpenseSchema = SchemaFactory.createForClass(SoExpense);

SoExpenseSchema.index({ weeklyOrder: 1 });
SoExpenseSchema.index({ branch: 1, category: 1 });
