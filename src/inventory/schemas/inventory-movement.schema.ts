import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';
import {
  InventoryCondition,
  InventoryMovementType,
  InventoryWriteOffReason,
} from '../../common/enums/inventory.enum';

export type InventoryMovementDocument = InventoryMovement & Document & { _id: Types.ObjectId };

/** One line of the stock ledger. Written once, never edited (except how much of an issue has come back). */
@Schema({ timestamps: true, versionKey: false, collection: 'inventory_movements' })
export class InventoryMovement {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: true })
  branch: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'InventoryItem', required: true })
  item: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(InventoryMovementType), required: true })
  type: InventoryMovementType;

  /** How many units moved. Always positive; 0 only for a count that matched. */
  @Prop({ type: Number, required: true, min: 0 })
  quantity: number;

  /** Change to the on-hand number: positive in, negative out. */
  @Prop({ type: Number, required: true })
  delta: number;

  /** On hand after this movement. */
  @Prop({ type: Number, required: true })
  balanceAfter: number;

  /** Naira per unit at the time, and quantity × that. */
  @Prop({ type: Number, default: 0 })
  unitCost: number;

  @Prop({ type: Number, default: 0 })
  totalCost: number;

  @Prop({ type: String, enum: Object.values(InventoryWriteOffReason) })
  reason?: InventoryWriteOffReason;

  /** For a check: the condition the item was found in. */
  @Prop({ type: String, enum: Object.values(InventoryCondition) })
  condition?: InventoryCondition;

  @Prop({ type: String, trim: true })
  note?: string;

  /** Receipt, invoice or requisition number. */
  @Prop({ type: String, trim: true })
  reference?: string;

  @Prop({ type: String, trim: true })
  supplier?: string;

  // ── Issues ──
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  issuedTo?: Types.ObjectId;

  /** Who took it, when they are not a member on record. */
  @Prop({ type: String, trim: true })
  issuedToName?: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Group' })
  issuedToGroup?: Types.ObjectId;

  /** True when the units are expected back. */
  @Prop({ type: Boolean, default: false })
  returnable: boolean;

  @Prop({ type: Date })
  dueDate?: Date;

  /** How many of an issue have come back so far. */
  @Prop({ type: Number, default: 0, min: 0 })
  returnedQuantity: number;

  /** True while a returnable issue still has units out. */
  @Prop({ type: Boolean, default: false })
  open: boolean;

  // ── Returns ──
  /** The issue this return belongs to. */
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'InventoryMovement' })
  issue?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member', required: true })
  performedBy: Types.ObjectId;

  /** When it happened, which may be earlier than when it was recorded. */
  @Prop({ type: Date, required: true })
  date: Date;
}

export const InventoryMovementSchema = SchemaFactory.createForClass(InventoryMovement);
InventoryMovementSchema.index({ branch: 1, date: -1 });
InventoryMovementSchema.index({ item: 1, date: -1 });
InventoryMovementSchema.index({ branch: 1, open: 1, dueDate: 1 });
