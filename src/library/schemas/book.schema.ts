import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type BookDocument = Book & Document & { _id: Types.ObjectId };

/** One title held by a campus library, in one or more copies. */
@Schema({ timestamps: true, versionKey: false, collection: 'books' })
export class Book {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: true })
  branch: Types.ObjectId;

  @Prop({ required: true, trim: true })
  title: string;

  @Prop({ required: true, trim: true })
  author: string;

  @Prop({ type: String, trim: true })
  isbn?: string;

  @Prop({ type: String, trim: true })
  description?: string;

  @Prop({ type: String, trim: true })
  coverImage?: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'BookCategory', default: null })
  category?: Types.ObjectId | null;

  @Prop({ type: String, trim: true })
  publisher?: string;

  @Prop({ type: Number, min: 0 })
  publishedYear?: number;

  /** Shelf or room where the copies are kept. */
  @Prop({ type: String, trim: true })
  location?: string;

  /** Copies the library owns. Losing a copy lowers it. */
  @Prop({ type: Number, default: 1, min: 0 })
  totalQuantity: number;

  /** Copies on the shelf right now. Only borrowing and returning change it. */
  @Prop({ type: Number, default: 1, min: 0 })
  availableQuantity: number;

  /** Copies sold through the website shop. Each sale also lowers both counts above. */
  @Prop({ type: Number, default: 0, min: 0 })
  soldQuantity: number;

  /** Naira. What a copy costs to buy or replace. Optional. */
  @Prop({ type: Number, min: 0 })
  price?: number;

  /** Listed on the public website's book shelf. */
  @Prop({ type: Boolean, default: false })
  showOnWebsite: boolean;

  /** Hidden from the library but kept, because it has a borrowing history. */
  @Prop({ type: Boolean, default: false })
  archived: boolean;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  createdBy?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  updatedBy?: Types.ObjectId;
}

export const BookSchema = SchemaFactory.createForClass(Book);
BookSchema.index({ branch: 1, archived: 1, title: 1 });
BookSchema.index({ branch: 1, category: 1 });
BookSchema.index({ showOnWebsite: 1, archived: 1, title: 1 });
