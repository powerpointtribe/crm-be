import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { SoGiveaway, SoGiveawayDocument } from './schemas/so-giveaway.schema';
import { SoExpense, SoExpenseDocument, ExpenseCategory } from './schemas/so-expense.schema';
import { CreateSoGiveawayDto } from './dto/create-so-giveaway.dto';
import { UpdateSoGiveawayDto } from './dto/update-so-giveaway.dto';
import { CreateSoExpenseDto } from './dto/create-so-expense.dto';
import { UpdateSoExpenseDto } from './dto/update-so-expense.dto';
import { SoQueryDto } from './dto/so-query.dto';

@Injectable()
export class SoTrackingService {
  constructor(
    @InjectModel(SoGiveaway.name) private giveawayModel: Model<SoGiveawayDocument>,
    @InjectModel(SoExpense.name) private expenseModel: Model<SoExpenseDocument>,
  ) {}

  // --- Giveaways ---

  async createGiveaway(dto: CreateSoGiveawayDto, user: any): Promise<SoGiveaway> {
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

  async findAllGiveaways(queryDto: SoQueryDto, user: any) {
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
        .exec(),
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
      .exec();
  }

  async findOneGiveaway(id: string): Promise<SoGiveaway> {
    const giveaway = await this.giveawayModel
      .findById(id)
      .populate('product', 'name')
      .populate('weeklyOrder', 'date')
      .populate('createdBy', 'firstName lastName')
      .exec();
    if (!giveaway) {
      throw new NotFoundException('Giveaway not found');
    }
    return giveaway;
  }

  async updateGiveaway(id: string, dto: UpdateSoGiveawayDto): Promise<SoGiveaway> {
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

  async createExpense(dto: CreateSoExpenseDto, user: any): Promise<SoExpense> {
    const expense = new this.expenseModel({
      ...dto,
      weeklyOrder: dto.weeklyOrder ? new Types.ObjectId(dto.weeklyOrder) : undefined,
      date: new Date(dto.date),
      branch: user.branch?._id || user.branch,
      createdBy: user._id,
    });
    return expense.save();
  }

  async findAllExpenses(queryDto: SoQueryDto, user: any) {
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
        .exec(),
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
      .exec();
  }

  async getExpenseCategories() {
    return Object.values(ExpenseCategory);
  }

  async findOneExpense(id: string): Promise<SoExpense> {
    const expense = await this.expenseModel
      .findById(id)
      .populate('weeklyOrder', 'date')
      .populate('createdBy', 'firstName lastName')
      .exec();
    if (!expense) {
      throw new NotFoundException('Expense not found');
    }
    return expense;
  }

  async updateExpense(id: string, dto: UpdateSoExpenseDto): Promise<SoExpense> {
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
