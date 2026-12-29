import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, FilterQuery, Types } from 'mongoose';
import { GcProduct, GcProductDocument } from './schemas/gc-product.schema';
import { CreateGcProductDto } from './dto/create-gc-product.dto';
import { UpdateGcProductDto } from './dto/update-gc-product.dto';
import { GcQueryDto } from './dto/gc-query.dto';
import { GcOrderItem, GcOrderItemDocument } from './schemas/gc-order-item.schema';
import { GcSalesEntry, GcSalesEntryDocument } from './schemas/gc-sales-entry.schema';
import { GcWeeklyOrder, GcWeeklyOrderDocument } from './schemas/gc-weekly-order.schema';

@Injectable()
export class GcProductService {
  constructor(
    @InjectModel(GcProduct.name) private productModel: Model<GcProductDocument>,
    @InjectModel(GcOrderItem.name) private orderItemModel: Model<GcOrderItemDocument>,
    @InjectModel(GcSalesEntry.name) private salesEntryModel: Model<GcSalesEntryDocument>,
    @InjectModel(GcWeeklyOrder.name) private weeklyOrderModel: Model<GcWeeklyOrderDocument>,
  ) {}

  async create(dto: CreateGcProductDto, user: any): Promise<GcProduct> {
    const product = new this.productModel({
      ...dto,
      branch: user.branch?._id || user.branch,
      createdBy: user._id,
    });
    return product.save();
  }

  async findAll(queryDto: GcQueryDto, user: any): Promise<any> {
    const { page = 1, limit = 20, search, sortBy = 'createdAt', sortOrder = 'desc' } = queryDto;
    const branchId = user.branch?._id || user.branch;
    const query: FilterQuery<GcProductDocument> = { branch: branchId };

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
        .lean().exec(),
      this.productModel.countDocuments(query).exec(),
    ]);

    return {
      items,
      pagination: { current: page, pages: Math.ceil(total / limit), count: items.length, total },
    };
  }

  async findAllActive(user: any): Promise<GcProduct[]> {
    const branchId = user.branch?._id || user.branch;
    return this.productModel
      .find({ branch: branchId, isActive: true })
      .sort({ name: 1 })
      .lean().exec();
  }

  async findWithStock(user: any): Promise<any[]> {
    const branchId = user.branch?._id || user.branch;

    const currentOrder = await this.weeklyOrderModel
      .findOne({ branch: branchId })
      .sort({ date: -1 })
      .lean().exec();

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

  async findOne(id: string): Promise<GcProduct> {
    const product = await this.productModel
      .findById(id)
      .populate('createdBy', 'firstName lastName')
      .lean().exec();
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    return product;
  }

  async update(id: string, dto: UpdateGcProductDto): Promise<GcProduct> {
    const product = await this.productModel.findByIdAndUpdate(id, dto, { new: true }).exec();
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    return product;
  }

  async softDelete(id: string): Promise<GcProduct> {
    const product = await this.productModel
      .findByIdAndUpdate(id, { isActive: false }, { new: true })
      .exec();
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    return product;
  }
}
