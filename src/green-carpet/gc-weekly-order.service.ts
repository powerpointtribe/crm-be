import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { GcWeeklyOrder, GcWeeklyOrderDocument } from './schemas/gc-weekly-order.schema';
import { GcOrderItem, GcOrderItemDocument } from './schemas/gc-order-item.schema';
import { GcSalesEntry, GcSalesEntryDocument } from './schemas/gc-sales-entry.schema';
import { GcDebt, GcDebtDocument } from './schemas/gc-debt.schema';
import { GcGiveaway, GcGiveawayDocument } from './schemas/gc-giveaway.schema';
import { GcExpense, GcExpenseDocument } from './schemas/gc-expense.schema';
import { CreateWeeklyOrderDto } from './dto/create-weekly-order.dto';
import { UpdateWeeklyOrderDto } from './dto/update-weekly-order.dto';
import { EnterSalesDto } from './dto/enter-sales.dto';
import { GcWeeklyOrderQueryDto } from './dto/gc-query.dto';

@Injectable()
export class GcWeeklyOrderService {
  constructor(
    @InjectModel(GcWeeklyOrder.name) private weeklyOrderModel: Model<GcWeeklyOrderDocument>,
    @InjectModel(GcOrderItem.name) private orderItemModel: Model<GcOrderItemDocument>,
    @InjectModel(GcSalesEntry.name) private salesEntryModel: Model<GcSalesEntryDocument>,
    @InjectModel(GcDebt.name) private debtModel: Model<GcDebtDocument>,
    @InjectModel(GcGiveaway.name) private giveawayModel: Model<GcGiveawayDocument>,
    @InjectModel(GcExpense.name) private expenseModel: Model<GcExpenseDocument>,
  ) {}

  async create(dto: CreateWeeklyOrderDto, user: any) {
    const branchId = user.branch?._id || user.branch;

    const existing = await this.weeklyOrderModel.findOne({
      branch: branchId,
      date: new Date(dto.date),
    });
    if (existing) {
      throw new BadRequestException('A weekly order already exists for this date');
    }

    const order = new this.weeklyOrderModel({
      branch: branchId,
      date: new Date(dto.date),
      notes: dto.notes,
      cashReceived: dto.cashReceived || 0,
      transferReceived: dto.transferReceived || 0,
      createdBy: user._id,
    });
    const savedOrder = await order.save();

    if (dto.items && dto.items.length > 0) {
      const itemDocs = dto.items.map((item) => ({
        weeklyOrder: savedOrder._id,
        product: new Types.ObjectId(item.product),
        quantity: item.quantity,
        costPrice: item.costPrice,
        sellPrice: item.sellPrice,
      }));
      await this.orderItemModel.insertMany(itemDocs);
    }

    return savedOrder;
  }

  async findAll(queryDto: GcWeeklyOrderQueryDto, user: any): Promise<any> {
    const { page = 1, limit = 20, dateFrom, dateTo } = queryDto;
    const branchId = user.branch?._id || user.branch;
    const query: any = { branch: branchId };

    if (dateFrom || dateTo) {
      query.date = {};
      if (dateFrom) query.date.$gte = new Date(dateFrom);
      if (dateTo) query.date.$lte = new Date(dateTo);
    }

    const [items, total] = await Promise.all([
      this.weeklyOrderModel
        .find(query)
        .populate('createdBy', 'firstName lastName')
        .sort({ date: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean().exec(),
      this.weeklyOrderModel.countDocuments(query).exec(),
    ]);

    return {
      items,
      pagination: { current: page, pages: Math.ceil(total / limit), count: items.length, total },
    };
  }

  async getCurrentWeek(user: any) {
    const branchId = user.branch?._id || user.branch;
    const order = await this.weeklyOrderModel
      .findOne({ branch: branchId })
      .sort({ date: -1 })
      .populate('createdBy', 'firstName lastName')
      .lean().exec();

    if (!order) {
      throw new NotFoundException('No weekly orders found');
    }

    return this.getOrderDetail(order._id.toString());
  }

  async copyFromPrevious(user: any) {
    const branchId = user.branch?._id || user.branch;

    const previousOrder = await this.weeklyOrderModel
      .findOne({ branch: branchId })
      .sort({ date: -1 })
      .lean().exec();

    if (!previousOrder) {
      throw new NotFoundException('No previous weekly order found to copy from');
    }

    const previousItems = await this.orderItemModel
      .find({ weeklyOrder: previousOrder._id })
      .lean().exec();

    const now = new Date();
    const dayOfWeek = now.getDay();
    const nextSunday = new Date(now);
    nextSunday.setDate(now.getDate() + (7 - dayOfWeek));
    nextSunday.setHours(0, 0, 0, 0);

    const existing = await this.weeklyOrderModel.findOne({
      branch: branchId,
      date: nextSunday,
    });
    if (existing) {
      throw new BadRequestException('A weekly order already exists for the upcoming Sunday');
    }

    const newOrder = new this.weeklyOrderModel({
      branch: branchId,
      date: nextSunday,
      createdBy: user._id,
    });
    const savedOrder = await newOrder.save();

    if (previousItems.length > 0) {
      const newItems = previousItems.map((item) => ({
        weeklyOrder: savedOrder._id,
        product: item.product,
        quantity: item.quantity,
        costPrice: item.costPrice,
        sellPrice: item.sellPrice,
      }));
      await this.orderItemModel.insertMany(newItems);
    }

    return savedOrder;
  }

  async getOrderDetail(id: string): Promise<any> {
    const order = await this.weeklyOrderModel
      .findById(id)
      .populate('createdBy', 'firstName lastName')
      .lean().exec();

    if (!order) {
      throw new NotFoundException('Weekly order not found');
    }

    const orderItems = await this.orderItemModel
      .find({ weeklyOrder: order._id })
      .populate('product', 'name')
      .lean()
      .exec();

    const salesEntries = await this.salesEntryModel
      .find({ orderItem: { $in: orderItems.map((oi) => oi._id) } })
      .lean()
      .exec();

    const salesByItem = new Map<string, any>();
    for (const se of salesEntries) {
      salesByItem.set(se.orderItem.toString(), se);
    }

    const [debts, giveaways, expenses] = await Promise.all([
      this.debtModel.find({ weeklyOrder: order._id }).populate('customer', 'name').lean().exec(),
      this.giveawayModel.find({ weeklyOrder: order._id }).populate('product', 'name').lean().exec(),
      this.expenseModel.find({ weeklyOrder: order._id }).lean().exec(),
    ]);

    let totalCost = 0;
    let totalRevenue = 0;
    let actualTotalCost = 0;
    let actualTotalRevenue = 0;

    const enrichedItems = orderItems.map((item) => {
      const itemTotalCost = item.quantity * item.costPrice;
      const itemTotalRevenue = item.quantity * item.sellPrice;
      totalCost += itemTotalCost;
      totalRevenue += itemTotalRevenue;

      const salesEntry = salesByItem.get(item._id.toString());
      let salesData = null;

      if (salesEntry) {
        const soldRevenue = salesEntry.quantitySold * salesEntry.actualSellPrice;
        const soldCost = salesEntry.quantitySold * item.costPrice;
        actualTotalRevenue += soldRevenue;
        actualTotalCost += soldCost;

        salesData = {
          ...salesEntry,
          totalRevenue: soldRevenue,
          totalCost: soldCost,
          quantityRemaining: item.quantity - salesEntry.quantitySold,
          sellThroughRate: item.quantity > 0
            ? Math.round((salesEntry.quantitySold / item.quantity) * 100 * 100) / 100
            : 0,
        };
      }

      return {
        ...item,
        totalCost: itemTotalCost,
        totalRevenue: itemTotalRevenue,
        totalProfit: itemTotalRevenue - itemTotalCost,
        profitPerUnit: item.sellPrice - item.costPrice,
        salesEntry: salesData,
      };
    });

    const totalGiveawayCost = giveaways.reduce((sum, g) => sum + g.quantity * g.costPrice, 0);
    const totalExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);
    const totalDebt = debts.reduce((sum, d) => sum + (d.amount - d.amountPaid), 0);
    const totalProfit = totalRevenue - totalCost;
    const actualTotalProfit = actualTotalRevenue - actualTotalCost;
    const totalPaymentsReceived = (order.cashReceived || 0) + (order.transferReceived || 0);
    const trueNetProfit = actualTotalProfit - totalGiveawayCost - totalExpenses;

    const totalSold = salesEntries.reduce((sum, se) => sum + se.quantitySold, 0);
    const totalOrdered = orderItems.reduce((sum, oi) => sum + oi.quantity, 0);
    const salesCompletionPercentage = totalOrdered > 0
      ? Math.round((totalSold / totalOrdered) * 100 * 100) / 100
      : 0;

    return {
      ...order.toObject(),
      items: enrichedItems,
      debts,
      giveaways,
      expenses,
      summary: {
        totalCost,
        totalRevenue,
        totalProfit,
        actualTotalCost,
        actualTotalRevenue,
        actualTotalProfit,
        totalGiveawayCost,
        totalExpenses,
        totalPaymentsReceived,
        totalDebt,
        trueNetProfit,
        salesCompletionPercentage,
      },
    };
  }

  async update(id: string, dto: UpdateWeeklyOrderDto) {
    const order = await this.weeklyOrderModel
      .findByIdAndUpdate(id, dto, { new: true })
      .exec();
    if (!order) {
      throw new NotFoundException('Weekly order not found');
    }
    return order;
  }

  async remove(id: string) {
    const order = await this.weeklyOrderModel.findById(id).lean().exec();
    if (!order) {
      throw new NotFoundException('Weekly order not found');
    }

    const orderItemIds = await this.orderItemModel
      .find({ weeklyOrder: order._id })
      .distinct('_id')
      .exec();

    await Promise.all([
      this.salesEntryModel.deleteMany({ orderItem: { $in: orderItemIds } }).exec(),
      this.orderItemModel.deleteMany({ weeklyOrder: order._id }).exec(),
      this.giveawayModel.deleteMany({ weeklyOrder: order._id }).exec(),
      this.expenseModel.deleteMany({ weeklyOrder: order._id }).exec(),
    ]);

    await this.weeklyOrderModel.findByIdAndDelete(id).exec();
    return { message: 'Weekly order deleted successfully' };
  }

  async enterSales(orderId: string, dto: EnterSalesDto) {
    const order = await this.weeklyOrderModel.findById(orderId).lean().exec();
    if (!order) {
      throw new NotFoundException('Weekly order not found');
    }

    const results: GcSalesEntryDocument[] = [];
    for (const entry of dto.entries) {
      const orderItem = await this.orderItemModel.findById(entry.orderItemId).lean().exec();
      if (!orderItem) {
        throw new BadRequestException(`Order item ${entry.orderItemId} not found`);
      }
      if (orderItem.weeklyOrder.toString() !== orderId) {
        throw new BadRequestException(
          `Order item ${entry.orderItemId} does not belong to this weekly order`,
        );
      }

      const existing = await this.salesEntryModel
        .findOne({ orderItem: entry.orderItemId })
        .lean().exec();

      if (existing) {
        existing.quantitySold = entry.quantitySold;
        existing.actualSellPrice = entry.actualSellPrice;
        existing.notes = entry.notes;
        results.push(await existing.save());
      } else {
        const salesEntry = new this.salesEntryModel({
          orderItem: new Types.ObjectId(entry.orderItemId),
          quantitySold: entry.quantitySold,
          actualSellPrice: entry.actualSellPrice,
          notes: entry.notes,
        });
        results.push(await salesEntry.save());
      }
    }

    return results;
  }

  async getSalesSummary(orderId: string) {
    const order = await this.weeklyOrderModel.findById(orderId).lean().exec();
    if (!order) {
      throw new NotFoundException('Weekly order not found');
    }

    const orderItems = await this.orderItemModel
      .find({ weeklyOrder: order._id })
      .populate('product', 'name')
      .lean()
      .exec();

    const salesEntries = await this.salesEntryModel
      .find({ orderItem: { $in: orderItems.map((oi) => oi._id) } })
      .lean()
      .exec();

    const salesByItem = new Map<string, any>();
    for (const se of salesEntries) {
      salesByItem.set(se.orderItem.toString(), se);
    }

    const summary = orderItems.map((item) => {
      const salesEntry = salesByItem.get(item._id.toString());
      return {
        orderItem: item,
        planned: {
          quantity: item.quantity,
          totalCost: item.quantity * item.costPrice,
          totalRevenue: item.quantity * item.sellPrice,
        },
        actual: salesEntry
          ? {
              quantitySold: salesEntry.quantitySold,
              actualSellPrice: salesEntry.actualSellPrice,
              totalRevenue: salesEntry.quantitySold * salesEntry.actualSellPrice,
              totalCost: salesEntry.quantitySold * item.costPrice,
              quantityRemaining: item.quantity - salesEntry.quantitySold,
              sellThroughRate: item.quantity > 0
                ? Math.round((salesEntry.quantitySold / item.quantity) * 100 * 100) / 100
                : 0,
            }
          : null,
      };
    });

    return summary;
  }
}
