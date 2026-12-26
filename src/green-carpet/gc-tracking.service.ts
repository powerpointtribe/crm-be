import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { GcGiveaway, GcGiveawayDocument } from './schemas/gc-giveaway.schema';
import { GcExpense, GcExpenseDocument, ExpenseCategory } from './schemas/gc-expense.schema';
import { CreateGcGiveawayDto } from './dto/create-gc-giveaway.dto';
import { UpdateGcGiveawayDto } from './dto/update-gc-giveaway.dto';
import { CreateGcExpenseDto } from './dto/create-gc-expense.dto';
import { UpdateGcExpenseDto } from './dto/update-gc-expense.dto';
import { GcQueryDto } from './dto/gc-query.dto';

@Injectable()
export class GcTrackingService {
  constructor(
    @InjectModel(GcGiveaway.name) private giveawayModel: Model<GcGiveawayDocument>,
    @InjectModel(GcExpense.name) private expenseModel: Model<GcExpenseDocument>,
  ) {}

  // --- Giveaways ---

  async createGiveaway(dto: CreateGcGiveawayDto, user: any): Promise<GcGiveaway> {
    const giveaway = new this.giveawayModel({
      ...dto,
      weeklyOrder: new Types.ObjectId(dto.weeklyOrder),
      product: new Types.ObjectId(dto.product),
      dateGiven: new Date(dto.dateGiven),
      branch: user.branch?._id || user.branch,
      createdBy: user._id,
    });
    return giveaway.save();
  }

  async findAllGiveaways(queryDto: GcQueryDto, user: any) {
    const { page = 1, limit = 20, search } = queryDto;
    const branchId = user.branch?._id || user.branch;
    const query: any = { branch: branchId };

    if (search) {
      query.recipient = { $regex: search, $options: 'i' };
    }

    const [items, total] = await Promise.all([
      this.giveawayModel
        .find(query)
        .populate('product', 'name')
        .populate('weeklyOrder', 'date')
        .populate('createdBy', 'firstName lastName')
        .sort({ dateGiven: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean().exec(),
      this.giveawayModel.countDocuments(query).exec(),
    ]);

    return {
      items,
      pagination: { current: page, pages: Math.ceil(total / limit), count: items.length, total },
    };
  }

  async findGiveawaysByOrder(orderId: string) {
    return this.giveawayModel
      .find({ weeklyOrder: new Types.ObjectId(orderId) })
      .populate('product', 'name')
      .populate('createdBy', 'firstName lastName')
      .sort({ dateGiven: -1 })
      .lean().exec();
  }

  async findOneGiveaway(id: string): Promise<GcGiveaway> {
    const giveaway = await this.giveawayModel
      .findById(id)
      .populate('product', 'name')
      .populate('weeklyOrder', 'date')
      .populate('createdBy', 'firstName lastName')
      .lean().exec();
    if (!giveaway) {
      throw new NotFoundException('Giveaway not found');
    }
    return giveaway;
  }

  async updateGiveaway(id: string, dto: UpdateGcGiveawayDto): Promise<GcGiveaway> {
    const update: any = { ...dto };
    if (dto.weeklyOrder) update.weeklyOrder = new Types.ObjectId(dto.weeklyOrder);
    if (dto.product) update.product = new Types.ObjectId(dto.product);
    if (dto.dateGiven) update.dateGiven = new Date(dto.dateGiven);

    const giveaway = await this.giveawayModel
      .findByIdAndUpdate(id, update, { new: true })
      .exec();
    if (!giveaway) {
      throw new NotFoundException('Giveaway not found');
    }
    return giveaway;
  }

  async removeGiveaway(id: string) {
    const giveaway = await this.giveawayModel.findByIdAndDelete(id).exec();
    if (!giveaway) {
      throw new NotFoundException('Giveaway not found');
    }
    return { message: 'Giveaway deleted successfully' };
  }

  // --- Expenses ---

  async createExpense(dto: CreateGcExpenseDto, user: any): Promise<GcExpense> {
    const expense = new this.expenseModel({
      ...dto,
      weeklyOrder: dto.weeklyOrder ? new Types.ObjectId(dto.weeklyOrder) : undefined,
      date: new Date(dto.date),
      branch: user.branch?._id || user.branch,
      createdBy: user._id,
    });
    return expense.save();
  }

  async findAllExpenses(queryDto: GcQueryDto, user: any) {
    const { page = 1, limit = 20, search } = queryDto;
    const branchId = user.branch?._id || user.branch;
    const query: any = { branch: branchId };

    if (search) {
      query.description = { $regex: search, $options: 'i' };
    }

    const [items, total] = await Promise.all([
      this.expenseModel
        .find(query)
        .populate('weeklyOrder', 'date')
        .populate('createdBy', 'firstName lastName')
        .sort({ date: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean().exec(),
      this.expenseModel.countDocuments(query).exec(),
    ]);

    return {
      items,
      pagination: { current: page, pages: Math.ceil(total / limit), count: items.length, total },
    };
  }

  async findExpensesByOrder(orderId: string) {
    return this.expenseModel
      .find({ weeklyOrder: new Types.ObjectId(orderId) })
      .populate('createdBy', 'firstName lastName')
      .sort({ date: -1 })
      .lean().exec();
  }

  async getExpenseCategories() {
    return Object.values(ExpenseCategory);
  }

  async findOneExpense(id: string): Promise<GcExpense> {
    const expense = await this.expenseModel
      .findById(id)
      .populate('weeklyOrder', 'date')
      .populate('createdBy', 'firstName lastName')
      .lean().exec();
    if (!expense) {
      throw new NotFoundException('Expense not found');
    }
    return expense;
  }

  async updateExpense(id: string, dto: UpdateGcExpenseDto): Promise<GcExpense> {
    const update: any = { ...dto };
    if (dto.weeklyOrder) update.weeklyOrder = new Types.ObjectId(dto.weeklyOrder);
    if (dto.date) update.date = new Date(dto.date);

    const expense = await this.expenseModel
      .findByIdAndUpdate(id, update, { new: true })
      .exec();
    if (!expense) {
      throw new NotFoundException('Expense not found');
    }
    return expense;
  }

  async removeExpense(id: string) {
    const expense = await this.expenseModel.findByIdAndDelete(id).exec();
    if (!expense) {
      throw new NotFoundException('Expense not found');
    }
    return { message: 'Expense deleted successfully' };
  }
}
