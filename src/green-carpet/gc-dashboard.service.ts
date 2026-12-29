import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { GcWeeklyOrder, GcWeeklyOrderDocument } from './schemas/gc-weekly-order.schema';
import { GcOrderItem, GcOrderItemDocument } from './schemas/gc-order-item.schema';
import { GcSalesEntry, GcSalesEntryDocument } from './schemas/gc-sales-entry.schema';
import { GcDebt, GcDebtDocument, DebtStatus } from './schemas/gc-debt.schema';
import { GcGiveaway, GcGiveawayDocument } from './schemas/gc-giveaway.schema';
import { GcExpense, GcExpenseDocument } from './schemas/gc-expense.schema';

@Injectable()
export class GcDashboardService {
  constructor(
    @InjectModel(GcWeeklyOrder.name) private weeklyOrderModel: Model<GcWeeklyOrderDocument>,
    @InjectModel(GcOrderItem.name) private orderItemModel: Model<GcOrderItemDocument>,
    @InjectModel(GcSalesEntry.name) private salesEntryModel: Model<GcSalesEntryDocument>,
    @InjectModel(GcDebt.name) private debtModel: Model<GcDebtDocument>,
    @InjectModel(GcGiveaway.name) private giveawayModel: Model<GcGiveawayDocument>,
    @InjectModel(GcExpense.name) private expenseModel: Model<GcExpenseDocument>,
  ) {}

  async getStats(user: any) {
    const branchId = user.branch?._id || user.branch;
    const branchObjId = new Types.ObjectId(branchId);

    const yearStart = new Date(new Date().getFullYear(), 0, 1);

    const ytdOrders = await this.weeklyOrderModel
      .find({ branch: branchObjId, date: { $gte: yearStart } })
      .distinct('_id')
      .exec();

    const ytdOrderItems = await this.orderItemModel
      .find({ weeklyOrder: { $in: ytdOrders } })
      .lean()
      .exec();

    const ytdSalesEntries = await this.salesEntryModel
      .find({ orderItem: { $in: ytdOrderItems.map((oi) => oi._id) } })
      .lean()
      .exec();

    let ytdRevenue = 0;
    for (const se of ytdSalesEntries) {
      ytdRevenue += se.quantitySold * se.actualSellPrice;
    }

    const currentOrder = await this.weeklyOrderModel
      .findOne({ branch: branchObjId })
      .sort({ date: -1 })
      .lean().exec();

    let currentWeekProfit = 0;
    if (currentOrder) {
      const currentItems = await this.orderItemModel
        .find({ weeklyOrder: currentOrder._id })
        .lean()
        .exec();

      const currentSales = await this.salesEntryModel
        .find({ orderItem: { $in: currentItems.map((ci) => ci._id) } })
        .lean()
        .exec();

      const salesByItem = new Map<string, any>();
      for (const se of currentSales) {
        salesByItem.set(se.orderItem.toString(), se);
      }

      let revenue = 0;
      let cost = 0;
      for (const item of currentItems) {
        const se = salesByItem.get(item._id.toString());
        if (se) {
          revenue += se.quantitySold * se.actualSellPrice;
          cost += se.quantitySold * item.costPrice;
        }
      }

      const [giveaways, expenses] = await Promise.all([
        this.giveawayModel.find({ weeklyOrder: currentOrder._id }).lean().exec(),
        this.expenseModel.find({ weeklyOrder: currentOrder._id }).lean().exec(),
      ]);

      const giveawayCost = giveaways.reduce((sum, g) => sum + g.quantity * g.costPrice, 0);
      const expenseTotal = expenses.reduce((sum, e) => sum + e.amount, 0);
      currentWeekProfit = revenue - cost - giveawayCost - expenseTotal;
    }

    const topSellingPipeline = [
      { $match: { weeklyOrder: { $in: ytdOrders.map((id) => new Types.ObjectId(id)) } } },
      {
        $lookup: {
          from: 'gc_sales_entries',
          localField: '_id',
          foreignField: 'orderItem',
          as: 'sales',
        },
      },
      { $unwind: { path: '$sales', preserveNullAndEmptyArrays: false } },
      {
        $group: {
          _id: '$product',
          totalQuantitySold: { $sum: '$sales.quantitySold' },
          totalRevenue: {
            $sum: { $multiply: ['$sales.quantitySold', '$sales.actualSellPrice'] },
          },
        },
      },
      { $sort: { totalQuantitySold: -1 as const } },
      { $limit: 5 },
      {
        $lookup: {
          from: 'gc_products',
          localField: '_id',
          foreignField: '_id',
          as: 'product',
        },
      },
      { $unwind: '$product' },
      {
        $project: {
          productName: '$product.name',
          totalQuantitySold: 1,
          totalRevenue: 1,
        },
      },
    ];

    const topSelling = await this.orderItemModel.aggregate(topSellingPipeline).exec();

    const outstandingDebt = await this.debtModel.aggregate([
      {
        $match: {
          branch: branchObjId,
          status: { $ne: DebtStatus.PAID },
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: { $subtract: ['$amount', '$amountPaid'] } },
          count: { $sum: 1 },
        },
      },
    ]);

    return {
      ytdRevenue,
      currentWeekProfit,
      topSellingItems: topSelling,
      outstandingDebt: outstandingDebt[0] || { total: 0, count: 0 },
    };
  }
}
