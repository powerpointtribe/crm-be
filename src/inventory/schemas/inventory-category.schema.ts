import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type InventoryCategoryDocument = InventoryCategory & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'inventory_categories' })
export class InventoryCategory {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: true })
  branch: Types.ObjectId;

  @Prop({ required: true, trim: true })
  name: string;

  /** Lower-cased name: makes "Sound" and "sound" the same category in a campus. */
  @Prop({ required: true })
  nameKey: string;

  @Prop({ trim: true })
  description?: string;

  @Prop({ type: String, default: '#13A89E' })
  color: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true })
  createdBy: Types.ObjectId;
}

export const InventoryCategorySchema = SchemaFactory.createForClass(InventoryCategory);
InventoryCategorySchema.index({ branch: 1, nameKey: 1 }, { unique: true });
