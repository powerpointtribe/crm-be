import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  GcCustomerOrder,
  GcCustomerOrderDocument,
  CustomerOrderStatus,
} from './schemas/gc-customer-order.schema';
import { GcOrderItem, GcOrderItemDocument } from './schemas/gc-order-item.schema';
import { GcSalesEntry, GcSalesEntryDocument } from './schemas/gc-sales-entry.schema';
import { GcWeeklyOrder, GcWeeklyOrderDocument } from './schemas/gc-weekly-order.schema';
import { CreateCustomerOrderDto } from './dto/create-customer-order.dto';
import { UpdateCustomerOrderStatusDto } from './dto/update-customer-order-status.dto';
import { GcCustomerOrderQueryDto } from './dto/gc-query.dto';

@Injectable()
export class GcCustomerOrderService {
  constructor(
    @InjectModel(GcCustomerOrder.name) private customerOrderModel: Model<GcCustomerOrderDocument>,
    @InjectModel(GcWeeklyOrder.name) private weeklyOrderModel: Model<GcWeeklyOrderDocument>,
    @InjectModel(GcOrderItem.name) private orderItemModel: Model<GcOrderItemDocument>,
    @InjectModel(GcSalesEntry.name) private salesEntryModel: Model<GcSalesEntryDocument>,
  ) {}

  private generateOrderReference(): string {
    return `ORD-${Date.now()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  }

  async create(dto: CreateCustomerOrderDto, user: any) {
    const branchId = user.branch?._id || user.branch;

    const order = new this.customerOrderModel({
      branch: branchId,
      orderReference: this.generateOrderReference(),
      customerName: dto.customerName,
      phoneNumber: dto.phoneNumber,
      orderDate: new Date(dto.orderDate),
      totalAmount: dto.totalAmount,
      paymentMethod: dto.paymentMethod,
      items: dto.items.map((item) => ({
        product: new Types.ObjectId(item.product),
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        productName: item.productName,
      })),
      collectionNotes: dto.collectionNotes,
      createdBy: user._id,
    });

    return order.save();
  }

  async findAll(queryDto: GcCustomerOrderQueryDto, user: any) {
    const { page = 1, limit = 20, search, status, dateFrom, dateTo } = queryDto;
    const branchId = user.branch?._id || user.branch;
    const query: any = { branch: branchId };

    if (status) query.status = status;

    if (dateFrom || dateTo) {
      query.orderDate = {};
      if (dateFrom) query.orderDate.$gte = new Date(dateFrom);
      if (dateTo) query.orderDate.$lte = new Date(dateTo);
    }

    if (search) {
      query.$or = [
        { customerName: { $regex: search, $options: 'i' } },
        { orderReference: { $regex: search, $options: 'i' } },
        { phoneNumber: { $regex: search, $options: 'i' } },
      ];
    }

    const [items, total] = await Promise.all([
      this.customerOrderModel
        .find(query)
        .populate('createdBy', 'firstName lastName')
        .sort({ orderDate: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean().exec(),
      this.customerOrderModel.countDocuments(query).exec(),
    ]);

    return {
      items,
      pagination: { current: page, pages: Math.ceil(total / limit), count: items.length, total },
    };
  }

  async findOne(id: string) {
    const order = await this.customerOrderModel
      .findById(id)
      .populate('createdBy', 'firstName lastName')
      .lean().exec();
    if (!order) {
      throw new NotFoundException('Customer order not found');
    }
    return order;
  }

  async updateStatus(id: string, dto: UpdateCustomerOrderStatusDto) {
    const order = await this.customerOrderModel.findById(id).lean().exec();
    if (!order) {
      throw new NotFoundException('Customer order not found');
    }

    const validTransitions: Record<string, string[]> = {
      [CustomerOrderStatus.PENDING]: [CustomerOrderStatus.PREPARING, CustomerOrderStatus.CANCELLED],
      [CustomerOrderStatus.PREPARING]: [CustomerOrderStatus.READY, CustomerOrderStatus.CANCELLED],
      [CustomerOrderStatus.READY]: [CustomerOrderStatus.COMPLETED, CustomerOrderStatus.CANCELLED],
    };

    const allowed = validTransitions[order.status] || [];
    if (!allowed.includes(dto.status)) {
      throw new BadRequestException(
        `Cannot transition from '${order.status}' to '${dto.status}'`,
      );
    }

    order.status = dto.status;
    if (dto.status === CustomerOrderStatus.COMPLETED) {
      order.collectedAt = new Date();
      if (dto.collectedBy) {
        order.collectedBy = dto.collectedBy;
      }
    }

    return order.save();
  }

  async getStatusCounts(user: any) {
    const branchId = user.branch?._id || user.branch;
    const result = await this.customerOrderModel.aggregate([
      { $match: { branch: new Types.ObjectId(branchId) } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);

    const counts: Record<string, number> = {};
    for (const status of Object.values(CustomerOrderStatus)) {
      counts[status] = 0;
    }
    for (const r of result) {
      counts[r._id] = r.count;
    }
    return counts;
  }

  async getDailySummary(user: any) {
    const branchId = user.branch?._id || user.branch;
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);

    const orders = await this.customerOrderModel
      .find({
        branch: branchId,
        orderDate: { $gte: startOfDay, $lte: endOfDay },
      })
      .lean().exec();

    const totalOrders = orders.length;
    const totalAmount = orders.reduce((sum, o) => sum + o.totalAmount, 0);
    const statusBreakdown: Record<string, number> = {};
    for (const order of orders) {
      statusBreakdown[order.status] = (statusBreakdown[order.status] || 0) + 1;
    }

    return { totalOrders, totalAmount, statusBreakdown };
  }
}
