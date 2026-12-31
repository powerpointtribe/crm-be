import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type BorrowingDocument = Borrowing & Document & { _id: Types.ObjectId };

/**
 * A loan is out (`borrowed`), back (`returned`) or gone (`lost`).
 * "Overdue" is not stored: it is a loan still out past its due date.
 */
export enum BorrowingStatus {
  BORROWED = 'borrowed',
  RETURNED = 'returned',
  LOST = 'lost',
}

/** One copy of a book lent to one member. */
@Schema({ timestamps: true, versionKey: false, collection: 'borrowings' })
export class Borrowing {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: true })
  branch: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Book', required: true })
  book: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true })
  member: Types.ObjectId;

  @Prop({ type: Date, required: true })
  borrowDate: Date;

  @Prop({ type: Date, required: true })
  dueDate: Date;

  @Prop({ type: Date })
  returnDate?: Date;

  @Prop({ type: String, enum: Object.values(BorrowingStatus), default: BorrowingStatus.BORROWED })
  status: BorrowingStatus;

  /** How many times the due date was pushed back. */
  @Prop({ type: Number, default: 0 })
  renewals: number;

  @Prop({ type: String, trim: true })
  notes?: string;

  @Prop({ type: String, trim: true })
  returnNote?: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true })
  issuedBy: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  returnedTo?: Types.ObjectId;
}

export const BorrowingSchema = SchemaFactory.createForClass(Borrowing);
BorrowingSchema.index({ branch: 1, status: 1, dueDate: 1 });
BorrowingSchema.index({ branch: 1, borrowDate: -1 });
BorrowingSchema.index({ member: 1, borrowDate: -1 });
BorrowingSchema.index({ book: 1, borrowDate: -1 });
// A member holds at most one copy of a title at a time.
BorrowingSchema.index(
  { book: 1, member: 1 },
  { unique: true, partialFilterExpression: { status: BorrowingStatus.BORROWED } },
);
