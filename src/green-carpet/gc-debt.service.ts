import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { GcDebt, GcDebtDocument, DebtStatus } from './schemas/gc-debt.schema';
import { CreateGcDebtDto } from './dto/create-gc-debt.dto';
import { UpdateGcDebtDto } from './dto/update-gc-debt.dto';
import { MakeDebtPaymentDto } from './dto/make-debt-payment.dto';
import { GcDebtQueryDto } from './dto/gc-query.dto';

@Injectable()
export class GcDebtService {
  constructor(
    @InjectModel(GcDebt.name) private debtModel: Model<GcDebtDocument>,
  ) {}

  async create(dto: CreateGcDebtDto, user: any): Promise<GcDebt> {
    const debt = new this.debtModel({
      ...dto,
      customer: new Types.ObjectId(dto.customer),
      weeklyOrder: dto.weeklyOrder ? new Types.ObjectId(dto.weeklyOrder) : undefined,
      dateCreated: new Date(dto.dateCreated),
      branch: user.branch?._id || user.branch,
      createdBy: user._id,
    });
    return debt.save();
  }

  async findAll(queryDto: GcDebtQueryDto, user: any) {
    const { page = 1, limit = 20, search, status, customer } = queryDto;
    const branchId = user.branch?._id || user.branch;
    const query: any = { branch: branchId };

    if (status) query.status = status;
    if (customer) query.customer = new Types.ObjectId(customer);

    if (search) {
      query.description = { $regex: search, $options: 'i' };
    }

    const [items, total] = await Promise.all([
      this.debtModel
        .find(query)
        .populate('customer', 'name phone')
        .populate('weeklyOrder', 'date')
        .populate('createdBy', 'firstName lastName')
        .sort({ dateCreated: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean().exec(),
      this.debtModel.countDocuments(query).exec(),
    ]);

    return {
      items,
      pagination: { current: page, pages: Math.ceil(total / limit), count: items.length, total },
    };
  }

  async findOne(id: string): Promise<GcDebt> {
    const debt = await this.debtModel
      .findById(id)
      .populate('customer', 'name phone')
      .populate('weeklyOrder', 'date')
      .populate('createdBy', 'firstName lastName')
      .lean().exec();
    if (!debt) {
      throw new NotFoundException('Debt not found');
    }
    return debt;
  }

  async getOutstanding(user: any) {
    const branchId = user.branch?._id || user.branch;
    return this.debtModel
      .find({ branch: branchId, status: { $ne: DebtStatus.PAID } })
      .populate('customer', 'name phone')
      .populate('weeklyOrder', 'date')
      .sort({ dateCreated: -1 })
      .limit(100)
      .lean().exec();
  }

  async getSummary(user: any) {
    const branchId = user.branch?._id || user.branch;
    const result = await this.debtModel.aggregate([
      { $match: { branch: new Types.ObjectId(branchId) } },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          totalAmount: { $sum: '$amount' },
          totalPaid: { $sum: '$amountPaid' },
        },
      },
    ]);

    const summary: any = {
      outstanding: { count: 0, totalAmount: 0, totalPaid: 0 },
      partial: { count: 0, totalAmount: 0, totalPaid: 0 },
      paid: { count: 0, totalAmount: 0, totalPaid: 0 },
      totalOutstandingAmount: 0,
    };

    for (const r of result) {
      summary[r._id] = {
        count: r.count,
        totalAmount: r.totalAmount,
        totalPaid: r.totalPaid,
      };
    }

    summary.totalOutstandingAmount =
      (summary.outstanding.totalAmount - summary.outstanding.totalPaid) +
      (summary.partial.totalAmount - summary.partial.totalPaid);

    return summary;
  }

  async update(id: string, dto: UpdateGcDebtDto): Promise<GcDebt> {
    const debt = await this.debtModel.findById(id).lean().exec();
    if (!debt) {
      throw new NotFoundException('Debt not found');
    }
    Object.assign(debt, dto);
    if (dto.dateCreated) debt.dateCreated = new Date(dto.dateCreated);
    return debt.save();
  }

  async remove(id: string) {
    const debt = await this.debtModel.findByIdAndDelete(id).exec();
    if (!debt) {
      throw new NotFoundException('Debt not found');
    }
    return { message: 'Debt deleted successfully' };
  }

  async makePayment(id: string, dto: MakeDebtPaymentDto): Promise<GcDebt> {
    const debt = await this.debtModel.findById(id).lean().exec();
    if (!debt) {
      throw new NotFoundException('Debt not found');
    }

    if (debt.status === DebtStatus.PAID) {
      throw new BadRequestException('This debt has already been fully paid');
    }

    const outstanding = debt.amount - debt.amountPaid;
    if (dto.amount > outstanding) {
      throw new BadRequestException(
        `Payment amount (${dto.amount}) exceeds outstanding balance (${outstanding})`,
      );
    }

    debt.amountPaid += dto.amount;
    if (dto.notes) {
      debt.notes = debt.notes ? `${debt.notes}\nPayment: ${dto.notes}` : `Payment: ${dto.notes}`;
    }

    return debt.save();
  }
}
