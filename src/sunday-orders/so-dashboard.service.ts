import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { SoWeeklyOrder, SoWeeklyOrderDocument } from './schemas/so-weekly-order.schema';
import { SoOrderItem, SoOrderItemDocument } from './schemas/so-order-item.schema';
import { SoSalesEntry, SoSalesEntryDocument } from './schemas/so-sales-entry.schema';
import { SoDebt, SoDebtDocument, DebtStatus } from './schemas/so-debt.schema';
import { SoGiveaway, SoGiveawayDocument } from './schemas/so-giveaway.schema';
import { SoExpense, SoExpenseDocument } from './schemas/so-expense.schema';

@Injectable()
export class SoDashboardService {
  constructor(
    @InjectModel(SoWeeklyOrder.name) private weeklyOrderModel: Model<SoWeeklyOrderDocument>,
    @InjectModel(SoOrderItem.name) private orderItemModel: Model<SoOrderItemDocument>,
    @InjectModel(SoSalesEntry.name) private salesEntryModel: Model<SoSalesEntryDocument>,
    @InjectModel(SoDebt.name) private debtModel: Model<SoDebtDocument>,
    @InjectModel(SoGiveaway.name) private giveawayModel: Model<SoGiveawayDocument>,
    @InjectModel(SoExpense.name) private expenseModel: Model<SoExpenseDocument>,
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
      .exec();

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
          from: 'so_sales_entries',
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
          from: 'so_products',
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
