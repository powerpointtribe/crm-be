import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, FilterQuery } from 'mongoose';
import { GcCustomer, GcCustomerDocument } from './schemas/gc-customer.schema';
import { GcDebt, GcDebtDocument, DebtStatus } from './schemas/gc-debt.schema';
import { CreateGcCustomerDto } from './dto/create-gc-customer.dto';
import { UpdateGcCustomerDto } from './dto/update-gc-customer.dto';
import { GcQueryDto } from './dto/gc-query.dto';

@Injectable()
export class GcCustomerService {
  constructor(
    @InjectModel(GcCustomer.name) private customerModel: Model<GcCustomerDocument>,
    @InjectModel(GcDebt.name) private debtModel: Model<GcDebtDocument>,
  ) {}

  async create(dto: CreateGcCustomerDto, user: any): Promise<GcCustomer> {
    const customer = new this.customerModel({
      ...dto,
      branch: user.branch?._id || user.branch,
      createdBy: user._id,
    });
    return customer.save();
  }

  async findAll(queryDto: GcQueryDto, user: any) {
    const { page = 1, limit = 20, search, sortBy = 'createdAt', sortOrder = 'desc' } = queryDto;
    const branchId = user.branch?._id || user.branch;
    const query: FilterQuery<GcCustomerDocument> = { branch: branchId };

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { phone: { $regex: search, $options: 'i' } },
      ];
    }

    const sortOptions: Record<string, 1 | -1> = { [sortBy]: sortOrder === 'desc' ? -1 : 1 };

    const [items, total] = await Promise.all([
      this.customerModel
        .find(query)
        .populate('createdBy', 'firstName lastName')
        .sort(sortOptions)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean().exec(),
      this.customerModel.countDocuments(query).exec(),
    ]);

    return {
      items,
      pagination: { current: page, pages: Math.ceil(total / limit), count: items.length, total },
    };
  }

  async findOne(id: string): Promise<GcCustomer> {
    const customer = await this.customerModel
      .findById(id)
      .populate('createdBy', 'firstName lastName')
      .lean().exec();
    if (!customer) {
      throw new NotFoundException('Customer not found');
    }
    return customer;
  }

  async update(id: string, dto: UpdateGcCustomerDto): Promise<GcCustomer> {
    const customer = await this.customerModel
      .findByIdAndUpdate(id, dto, { new: true })
      .exec();
    if (!customer) {
      throw new NotFoundException('Customer not found');
    }
    return customer;
  }

  async remove(id: string) {
    const customer = await this.customerModel.findByIdAndDelete(id).exec();
    if (!customer) {
      throw new NotFoundException('Customer not found');
    }
    return { message: 'Customer deleted successfully' };
  }

  async getCustomerDebts(id: string) {
    const customer = await this.customerModel.findById(id).lean().exec();
    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    return this.debtModel
      .find({ customer: id, status: { $ne: DebtStatus.PAID } })
      .populate('weeklyOrder', 'date')
      .sort({ dateCreated: -1 })
      .lean().exec();
  }
}
