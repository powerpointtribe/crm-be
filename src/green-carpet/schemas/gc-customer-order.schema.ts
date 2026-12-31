import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types, Schema as MongooseSchema } from 'mongoose';

export type GcCustomerOrderDocument = GcCustomerOrder & Document & { _id: Types.ObjectId };

export enum PaymentMethod {
  PAY_ON_COLLECTION = 'pay_on_collection',
  PAY_NOW = 'pay_now',
}

export enum CustomerOrderStatus {
  PENDING = 'pending',
  PREPARING = 'preparing',
  READY = 'ready',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
}

@Schema({ _id: false })
class CustomerOrderItem {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'GcProduct' })
  product: Types.ObjectId;

  @Prop({ type: Number, required: true })
  quantity: number;

  @Prop({ type: Number, required: true })
  unitPrice: number;

  @Prop({ type: String, required: true })
  productName: string;
}

@Schema({ timestamps: true, versionKey: false, collection: 'gc_customer_orders' })
export class GcCustomerOrder {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Branch', required: true, index: true })
  branch: Types.ObjectId;

  @Prop({ type: String, unique: true, required: true })
  orderReference: string;

  @Prop({ required: true, trim: true })
  customerName: string;

  @Prop({ trim: true })
  phoneNumber?: string;

  @Prop({ type: Date, required: true })
  orderDate: Date;

  @Prop({ type: Number, required: true, min: 0 })
  totalAmount: number;

  @Prop({ type: String, enum: Object.values(PaymentMethod), required: true })
  paymentMethod: PaymentMethod;

  @Prop({
    type: String,
    enum: Object.values(CustomerOrderStatus),
    default: CustomerOrderStatus.PENDING,
  })
  status: CustomerOrderStatus;

  @Prop({ type: [CustomerOrderItem], default: [] })
  items: CustomerOrderItem[];

  @Prop({ type: String })
  collectionNotes?: string;

  @Prop({ type: Date })
  collectedAt?: Date;

  @Prop({ type: String })
  collectedBy?: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Member' })
  createdBy?: Types.ObjectId;
}

export const GcCustomerOrderSchema = SchemaFactory.createForClass(GcCustomerOrder);

GcCustomerOrderSchema.index({ branch: 1, orderDate: -1 });
GcCustomerOrderSchema.index({ branch: 1, status: 1 });
GcCustomerOrderSchema.index({ orderReference: 1 });
