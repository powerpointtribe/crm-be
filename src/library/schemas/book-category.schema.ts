import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type BookCategoryDocument = BookCategory & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'bookcategories' })
export class BookCategory {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: true })
  branch: Types.ObjectId;

  @Prop({ required: true, trim: true })
  name: string;

  /** Lower-cased name: "Faith" and "faith" are the same category. */
  @Prop({ type: String, required: true })
  nameKey: string;

  @Prop({ type: String, trim: true })
  description?: string;

  @Prop({ type: String, default: '#13A89E' })
  color: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  createdBy?: Types.ObjectId;
}

export const BookCategorySchema = SchemaFactory.createForClass(BookCategory);
BookCategorySchema.index({ branch: 1, nameKey: 1 }, { unique: true });
