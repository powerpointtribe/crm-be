import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, FilterQuery, Types } from 'mongoose';
import { SoProduct, SoProductDocument } from './schemas/so-product.schema';
import { CreateSoProductDto } from './dto/create-so-product.dto';
import { UpdateSoProductDto } from './dto/update-so-product.dto';
import { SoQueryDto } from './dto/so-query.dto';
import { SoOrderItem, SoOrderItemDocument } from './schemas/so-order-item.schema';
import { SoSalesEntry, SoSalesEntryDocument } from './schemas/so-sales-entry.schema';
import { SoWeeklyOrder, SoWeeklyOrderDocument } from './schemas/so-weekly-order.schema';

@Injectable()
export class SoProductService {
  constructor(
    @InjectModel(SoProduct.name) private productModel: Model<SoProductDocument>,
    @InjectModel(SoOrderItem.name) private orderItemModel: Model<SoOrderItemDocument>,
    @InjectModel(SoSalesEntry.name) private salesEntryModel: Model<SoSalesEntryDocument>,
    @InjectModel(SoWeeklyOrder.name) private weeklyOrderModel: Model<SoWeeklyOrderDocument>,
  ) {}

  async create(dto: CreateSoProductDto, user: any): Promise<SoProduct> {
    const product = new this.productModel({
      ...dto,
      branch: user.branch?._id || user.branch,
      createdBy: user._id,
    });
    return product.save();
  }

  async findAll(queryDto: SoQueryDto, user: any): Promise<any> {
    const { page = 1, limit = 20, search, sortBy = 'createdAt', sortOrder = 'desc' } = queryDto;
    const branchId = user.branch?._id || user.branch;
    const query: FilterQuery<SoProductDocument> = { branch: branchId };

    if (search) {
      query.name = { $regex: search, $options: 'i' };
    }

    const sortOptions: Record<string, 1 | -1> = { [sortBy]: sortOrder === 'desc' ? -1 : 1 };

    const [items, total] = await Promise.all([
      this.productModel
        .find(query)
        .populate('createdBy', 'firstName lastName')
        .sort(sortOptions)
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.productModel.countDocuments(query).exec(),
    ]);

    return {
      items,
      pagination: { current: page, pages: Math.ceil(total / limit), count: items.length, total },
    };
  }

  async findAllActive(user: any): Promise<SoProduct[]> {
    const branchId = user.branch?._id || user.branch;
    return this.productModel
      .find({ branch: branchId, isActive: true })
      .sort({ name: 1 })
      .exec();
  }

  async findWithStock(user: any): Promise<any[]> {
    const branchId = user.branch?._id || user.branch;

    const currentOrder = await this.weeklyOrderModel
      .findOne({ branch: branchId })
      .sort({ date: -1 })
      .exec();

    if (!currentOrder) {
      const products = await this.productModel
        .find({ branch: branchId, isActive: true })
        .sort({ name: 1 })
        .lean()
        .exec();
      return products.map((p) => ({ ...p, currentStock: 0, soldQuantity: 0, availableStock: 0 }));
    }

    const orderItems = await this.orderItemModel
      .find({ weeklyOrder: currentOrder._id })
      .lean()
      .exec();

    const salesEntries = await this.salesEntryModel
      .find({ orderItem: { $in: orderItems.map((oi) => oi._id) } })
      .lean()
      .exec();

    const salesByItem = new Map<string, number>();
    for (const se of salesEntries) {
      salesByItem.set(se.orderItem.toString(), se.quantitySold);
    }

    const products = await this.productModel
      .find({ branch: branchId, isActive: true })
      .sort({ name: 1 })
      .lean()
      .exec();

    return products.map((product) => {
      const item = orderItems.find((oi) => oi.product.toString() === product._id.toString());
      const totalQuantity = item ? item.quantity : 0;
      const soldQuantity = item ? (salesByItem.get(item._id.toString()) || 0) : 0;
      return {
        ...product,
        currentStock: totalQuantity,
        soldQuantity,
        availableStock: totalQuantity - soldQuantity,
      };
    });
  }

  async findOne(id: string): Promise<SoProduct> {
    const product = await this.productModel
      .findById(id)
      .populate('createdBy', 'firstName lastName')
      .exec();
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    return product;
  }

  async update(id: string, dto: UpdateSoProductDto): Promise<SoProduct> {
    const product = await this.productModel.findByIdAndUpdate(id, dto, { new: true }).exec();
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    return product;
  }

  async softDelete(id: string): Promise<SoProduct> {
    const product = await this.productModel
      .findByIdAndUpdate(id, { isActive: false }, { new: true })
      .exec();
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    return product;
  }
}
