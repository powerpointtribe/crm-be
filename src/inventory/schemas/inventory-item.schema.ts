import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';
import {
  InventoryCondition,
  InventoryItemKind,
  InventoryItemStatus,
  InventoryUnit,
} from '../../common/enums/inventory.enum';

export type InventoryItemDocument = InventoryItem & Document & { _id: Types.ObjectId };

@Schema({ timestamps: true, versionKey: false, collection: 'inventory_items' })
export class InventoryItem {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: true })
  branch: Types.ObjectId;

  @Prop({ required: true, trim: true })
  name: string;

  /** Short code such as ITM-0042, unique within a campus. Generated. */
  @Prop({ type: String, required: true })
  code: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'InventoryCategory', default: null })
  category?: Types.ObjectId | null;

  @Prop({ type: String, enum: Object.values(InventoryItemKind), required: true })
  kind: InventoryItemKind;

  @Prop({ type: String, enum: Object.values(InventoryUnit), default: InventoryUnit.PIECE })
  unit: InventoryUnit;

  /** On hand right now. Only movements change it. */
  @Prop({ type: Number, default: 0, min: 0 })
  quantity: number;

  /** Issued out and expected back. Only movements change it. */
  @Prop({ type: Number, default: 0, min: 0 })
  issuedQuantity: number;

  /** At or below this the item counts as low. 0 turns the warning off. */
  @Prop({ type: Number, default: 0, min: 0 })
  reorderLevel: number;

  /** Naira per unit. Receiving stock at a new price averages it in. */
  @Prop({ type: Number, default: 0, min: 0 })
  unitCost: number;

  @Prop({ type: String, trim: true })
  location?: string;

  /** The unit or district that looks after the item. */
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Group', default: null })
  assignedGroup?: Types.ObjectId | null;

  @Prop({ type: String, trim: true })
  supplier?: string;

  @Prop({ type: Date })
  purchaseDate?: Date;

  @Prop({ type: Date })
  expiryDate?: Date;

  @Prop({ type: String, trim: true })
  serialNumber?: string;

  @Prop({ type: String, enum: Object.values(InventoryCondition), default: InventoryCondition.GOOD })
  condition: InventoryCondition;

  @Prop({ type: String })
  imageUrl?: string;

  @Prop({ type: String, trim: true })
  notes?: string;

  @Prop({
    type: String,
    enum: Object.values(InventoryItemStatus),
    default: InventoryItemStatus.ACTIVE,
  })
  status: InventoryItemStatus;

  @Prop({ type: Date })
  lastCountedAt?: Date;

  /** When someone last looked the item over and confirmed its condition. */
  @Prop({ type: Date })
  lastCheckedAt?: Date;

  /**
   * "Remind me to check this on …". One per item; `user` is who asked and who
   * gets the reminder. Cleared when the check is recorded.
   */
  @Prop({
    type: {
      _id: false,
      date: { type: Date, required: true },
      note: { type: String, trim: true },
      user: { type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true },
      setAt: { type: Date, required: true },
    },
    default: null,
  })
  checkReminder?: { date: Date; note?: string; user: Types.ObjectId; setAt: Date } | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true })
  createdBy: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  updatedBy?: Types.ObjectId;
}

export const InventoryItemSchema = SchemaFactory.createForClass(InventoryItem);
InventoryItemSchema.index({ branch: 1, code: 1 }, { unique: true });
InventoryItemSchema.index({ branch: 1, status: 1, name: 1 });
InventoryItemSchema.index({ branch: 1, category: 1 });
InventoryItemSchema.index({ branch: 1, expiryDate: 1 });
InventoryItemSchema.index({ 'checkReminder.user': 1, 'checkReminder.date': 1 }, { sparse: true });
