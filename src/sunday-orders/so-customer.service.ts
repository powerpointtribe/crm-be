import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, FilterQuery } from 'mongoose';
import { SoCustomer, SoCustomerDocument } from './schemas/so-customer.schema';
import { SoDebt, SoDebtDocument, DebtStatus } from './schemas/so-debt.schema';
import { CreateSoCustomerDto } from './dto/create-so-customer.dto';
import { UpdateSoCustomerDto } from './dto/update-so-customer.dto';
import { SoQueryDto } from './dto/so-query.dto';

@Injectable()
export class SoCustomerService {
  constructor(
    @InjectModel(SoCustomer.name) private customerModel: Model<SoCustomerDocument>,
    @InjectModel(SoDebt.name) private debtModel: Model<SoDebtDocument>,
  ) {}

  async create(dto: CreateSoCustomerDto, user: any): Promise<SoCustomer> {
    const customer = new this.customerModel({
      ...dto,
      branch: user.branch?._id || user.branch,
      createdBy: user._id,
    });
    return customer.save();
  }

  async findAll(queryDto: SoQueryDto, user: any) {
    const { page = 1, limit = 20, search, sortBy = 'createdAt', sortOrder = 'desc' } = queryDto;
    const branchId = user.branch?._id || user.branch;
    const query: FilterQuery<SoCustomerDocument> = { branch: branchId };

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
        .exec(),
      this.customerModel.countDocuments(query).exec(),
    ]);

    return {
      items,
      pagination: { current: page, pages: Math.ceil(total / limit), count: items.length, total },
    };
  }

  async findOne(id: string): Promise<SoCustomer> {
    const customer = await this.customerModel
      .findById(id)
      .populate('createdBy', 'firstName lastName')
      .exec();
    if (!customer) {
      throw new NotFoundException('Customer not found');
    }
    return customer;
  }

  async update(id: string, dto: UpdateSoCustomerDto): Promise<SoCustomer> {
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
    const customer = await this.customerModel.findById(id).exec();
    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    return this.debtModel
      .find({ customer: id, status: { $ne: DebtStatus.PAID } })
      .populate('weeklyOrder', 'date')
      .sort({ dateCreated: -1 })
      .exec();
  }
}
