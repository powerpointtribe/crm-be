import {
  Injectable,
  Logger,
  Optional,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { Model, Types } from 'mongoose';
import { Product, ProductDocument } from './schemas/product.schema';
import { Order, OrderDocument, OrderStatus, PaymentStatus } from './schemas/order.schema';
import { Coupon, CouponDocument, DiscountType } from './schemas/coupon.schema';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { CreateOrderDto, OrderItemDto } from './dto/create-order.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { BulkUpdateOrderStatusDto } from './dto/bulk-update-order-status.dto';
import { CreateCouponDto } from './dto/create-coupon.dto';
import { UpdateCouponDto } from './dto/update-coupon.dto';
import { createPaginatedResult } from '../common/utils/pagination.util';
import { EmailProvider } from '../notifications/providers/email.provider';
import { Branch, BranchDocument } from '../branches/schemas/branch.schema';
import { DonationsService } from '../giving/services/donations.service';
import { Book, BookDocument } from '../library/schemas/book.schema';

@Injectable()
export class StoreService {
  private readonly logger = new Logger(StoreService.name);
  private readonly flutterwaveSecretKey: string;
  private readonly flutterwaveBaseUrl = 'https://api.flutterwave.com/v3';
  private readonly frontendUrl: string;
  /** Public website origin; website-channel orders return here after payment. */
  private readonly websiteUrl: string;
  private readonly googleSheetWebhookUrl: string;
  private readonly googleSheetSecret: string;

  constructor(
    @InjectModel(Product.name) private productModel: Model<ProductDocument>,
    @InjectModel(Order.name) private orderModel: Model<OrderDocument>,
    @InjectModel(Coupon.name) private couponModel: Model<CouponDocument>,
    @InjectModel(Branch.name) private branchModel: Model<BranchDocument>,
    private configService: ConfigService,
    private emailProvider: EmailProvider,
    // Flutterwave allows one webhook URL per account, so giving shares ours.
    @Optional() private donationsService?: DonationsService,
    // Library books that are for sale go through the same order flow.
    @Optional() @InjectModel(Book.name) private bookModel?: Model<BookDocument>,
  ) {
    this.flutterwaveSecretKey =
      this.configService.get<string>('FLUTTERWAVE_SECRET_KEY') || '';
    this.frontendUrl =
      this.configService.get<string>('FRONTEND_URL') || 'http://localhost:5173';
    this.websiteUrl = (this.configService.get<string>('WEBSITE_URL') || '').replace(
      /\/+$/,
      '',
    );
    this.googleSheetWebhookUrl =
      this.configService.get<string>('GOOGLE_SHEET_WEBHOOK_URL') || '';
    this.googleSheetSecret =
      this.configService.get<string>('GOOGLE_SHEET_SECRET') || '';
  }

  // ─── Product CRUD ──────────────────────────────────────────────

  private generateSlug(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  async createProduct(dto: CreateProductDto, userId: string) {
    const slug = dto.slug || this.generateSlug(dto.name);

    const existing = await this.productModel.findOne({ slug }).lean();
    if (existing) {
      throw new ConflictException(`A product with slug "${slug}" already exists`);
    }

    const product = await this.productModel.create({
      ...dto,
      slug,
      createdBy: new Types.ObjectId(userId),
    });

    return product;
  }

  async updateProduct(id: string, dto: UpdateProductDto) {
    const updateData: any = { ...dto };
    if (dto.name && !dto.slug) {
      updateData.slug = this.generateSlug(dto.name);
    }

    if (updateData.slug) {
      const existing = await this.productModel
        .findOne({ slug: updateData.slug, _id: { $ne: id } })
        .lean();
      if (existing) {
        throw new ConflictException(
          `A product with slug "${updateData.slug}" already exists`,
        );
      }
    }

    const product = await this.productModel.findByIdAndUpdate(id, updateData, {
      new: true,
    });
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  async deleteProduct(id: string) {
    const product = await this.productModel.findByIdAndDelete(id);
    if (!product) throw new NotFoundException('Product not found');
    return { deleted: true };
  }

  async getProducts(query: {
    page?: number;
    limit?: number;
    search?: string;
    isActive?: boolean;
    scopedProductIds?: Types.ObjectId[];
  }) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;
    const filter: any = {};

    if (query.scopedProductIds?.length) {
      filter._id = { $in: query.scopedProductIds };
    }
    if (query.isActive !== undefined) filter.isActive = query.isActive;
    if (query.search) {
      filter.$or = [
        { name: { $regex: query.search, $options: 'i' } },
        { description: { $regex: query.search, $options: 'i' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.productModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.productModel.countDocuments(filter),
    ]);

    return createPaginatedResult(data, total, page, limit);
  }

  async getProductById(id: string, scopedProductIds?: Types.ObjectId[]) {
    if (scopedProductIds?.length) {
      const ids = scopedProductIds.map((i) => i.toString());
      if (!ids.includes(id)) {
        throw new ForbiddenException('You do not have access to this product');
      }
    }
    const product = await this.productModel.findById(id).lean();
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  assertProductAccess(productId: string, scopedProductIds?: Types.ObjectId[]) {
    if (!scopedProductIds?.length) return;
    const ids = scopedProductIds.map((i) => i.toString());
    if (!ids.includes(productId)) {
      throw new ForbiddenException('You do not have access to this product');
    }
  }

  async getProductBySlug(slug: string) {
    const product = await this.productModel
      .findOne({ slug, isActive: true })
      .lean();
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  async getActiveProducts() {
    const products = await this.productModel
      .find({ isActive: true })
      .sort({ isFeatured: -1, createdAt: -1 })
      .limit(100)
      .lean();
    return products;
  }

  // ─── Coupon CRUD ───────────────────────────────────────────────

  async createCoupon(dto: CreateCouponDto, userId: string) {
    const existing = await this.couponModel
      .findOne({ code: dto.code.toUpperCase() })
      .lean();
    if (existing) {
      throw new ConflictException(`Coupon code "${dto.code}" already exists`);
    }

    const coupon = await this.couponModel.create({
      ...dto,
      code: dto.code.toUpperCase(),
      expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
      applicableProducts: dto.applicableProducts?.map(
        (id) => new Types.ObjectId(id),
      ),
      createdBy: new Types.ObjectId(userId),
    });

    return coupon;
  }

  async updateCoupon(id: string, dto: UpdateCouponDto) {
    const updateData: any = { ...dto };
    if (dto.code) updateData.code = dto.code.toUpperCase();
    if (dto.expiresAt) updateData.expiresAt = new Date(dto.expiresAt);
    if (dto.applicableProducts) {
      updateData.applicableProducts = dto.applicableProducts.map(
        (id) => new Types.ObjectId(id),
      );
    }

    if (updateData.code) {
      const existing = await this.couponModel
        .findOne({ code: updateData.code, _id: { $ne: id } })
        .lean();
      if (existing) {
        throw new ConflictException(
          `Coupon code "${updateData.code}" already exists`,
        );
      }
    }

    const coupon = await this.couponModel.findByIdAndUpdate(id, updateData, {
      new: true,
    });
    if (!coupon) throw new NotFoundException('Coupon not found');
    return coupon;
  }

  async deleteCoupon(id: string) {
    const coupon = await this.couponModel.findByIdAndDelete(id);
    if (!coupon) throw new NotFoundException('Coupon not found');
    return { deleted: true };
  }

  async getCoupons(query: { page?: number; limit?: number; isActive?: boolean }) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;
    const filter: any = {};

    if (query.isActive !== undefined) filter.isActive = query.isActive;

    const [data, total] = await Promise.all([
      this.couponModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      this.couponModel.countDocuments(filter),
    ]);

    return createPaginatedResult(data, total, page, limit);
  }

  async validateCoupon(
    code: string,
    orderSubtotal: number,
    productIds: string[],
    itemPrices?: { productId: string; totalPrice: number }[],
    applyToItemIndex?: number,
  ) {
    const coupon = await this.couponModel
      .findOne({ code: code.toUpperCase(), isActive: true })
      .lean();

    if (!coupon) {
      throw new BadRequestException('Invalid coupon code');
    }

    if (coupon.expiresAt && new Date(coupon.expiresAt) < new Date()) {
      throw new BadRequestException('Coupon has expired');
    }

    if (coupon.usageLimit && coupon.usageCount >= coupon.usageLimit) {
      throw new BadRequestException('Coupon usage limit reached');
    }

    if (coupon.minOrderAmount && orderSubtotal < coupon.minOrderAmount) {
      throw new BadRequestException(
        `Minimum order amount of ${coupon.minOrderAmount} required for this coupon`,
      );
    }

    if (coupon.applicableProducts && coupon.applicableProducts.length > 0) {
      const applicableSet = new Set(
        coupon.applicableProducts.map((id) => id.toString()),
      );
      const hasApplicable = productIds.some((id) => applicableSet.has(id));
      if (!hasApplicable) {
        throw new BadRequestException(
          'Coupon is not applicable to any products in this order',
        );
      }
    }

    let discountBase = orderSubtotal;

    if (coupon.maxApplicableItems && itemPrices?.length) {
      if (applyToItemIndex !== undefined && applyToItemIndex < itemPrices.length) {
        discountBase = itemPrices[applyToItemIndex].totalPrice;
      } else {
        const sorted = [...itemPrices]
          .sort((a, b) => b.totalPrice - a.totalPrice);
        discountBase = sorted
          .slice(0, coupon.maxApplicableItems)
          .reduce((sum, item) => sum + item.totalPrice, 0);
      }
    }

    let discountAmount: number;
    if (coupon.discountType === DiscountType.PERCENTAGE) {
      discountAmount = Math.round(discountBase * (coupon.discountValue / 100));
      if (coupon.maxDiscountAmount) {
        discountAmount = Math.min(discountAmount, coupon.maxDiscountAmount);
      }
    } else {
      discountAmount = Math.min(coupon.discountValue, discountBase);
    }

    return { coupon, discountAmount };
  }

  // ─── Orders ────────────────────────────────────────────────────

  private generateOrderNumber(): string {
    const now = new Date();
    const datePart = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const rand = Math.random().toString(36).substring(2, 8).toUpperCase();
    return `ORD-${datePart}-${rand}`;
  }

  /**
   * Prices cart lines from our own records (products and library books) and
   * checks they can be bought. Nothing the buyer sends about prices is used.
   */
  private async priceItems(items: OrderItemDto[]) {
    const orderItems: any[] = [];
    let subtotal = 0;

    for (const item of items) {
      if (item.book) {
        const line = await this.bookOrderLine(item.book, item.quantity);
        orderItems.push(line);
        subtotal += line.totalPrice;
        continue;
      }
      const product = await this.productModel.findById(item.product).lean();
      if (!product) {
        throw new NotFoundException(`Product ${item.product} not found`);
      }
      if (!product.isActive) {
        throw new BadRequestException(`Product "${product.name}" is not available`);
      }

      let itemImages: string[] = [];
      const sizeForLookup =
        item.size && /^Age:\s*/i.test(item.size) ? 'Standard' : item.size;
      if (sizeForLookup || item.colour) {
        const variant = product.variants.find(
          (v) =>
            (!sizeForLookup || v.size === sizeForLookup) &&
            (!item.colour || v.colour === item.colour),
        );
        if (!variant) {
          throw new BadRequestException(
            `Variant ${item.size || ''}/${item.colour || ''} not found for "${product.name}"`,
          );
        }
        if (variant.stock < item.quantity) {
          throw new BadRequestException(
            `Insufficient stock for "${product.name}" (${item.size}/${item.colour}). Available: ${variant.stock}`,
          );
        }
        const colourGroup = product.variants.find(
          (v) => v.colour === item.colour && v.images?.length,
        );
        itemImages = colourGroup?.images || product.images || [];
      } else {
        itemImages = product.images || [];
      }

      const unitPrice = product.price;
      const itemTotal = unitPrice * item.quantity;

      orderItems.push({
        product: new Types.ObjectId(item.product),
        productName: product.name,
        size: item.size,
        colour: item.colour,
        quantity: item.quantity,
        unitPrice,
        totalPrice: itemTotal,
        images: itemImages,
      });

      subtotal += itemTotal;
    }

    return { orderItems, subtotal };
  }

  /** What a coupon would take off this cart. The order works it out again when it is placed. */
  async quoteCoupon(code: string, items: OrderItemDto[]) {
    const { orderItems, subtotal } = await this.priceItems(items);
    const result = await this.validateCoupon(
      code,
      subtotal,
      orderItems.map((i) => String(i.product ?? i.book)),
      orderItems.map((i) => ({
        productId: String(i.product ?? i.book),
        totalPrice: i.totalPrice,
      })),
    );
    return { code: result.coupon.code, subtotal, discountAmount: result.discountAmount };
  }

  async createOrder(dto: CreateOrderDto) {
    const { orderItems, subtotal } = await this.priceItems(dto.items);

    let discountAmount = 0;
    let couponCode: string | undefined;

    if (dto.couponCode) {
      const productIds = dto.items.map((i) => (i.product ?? i.book) as string);
      const itemPrices = orderItems.map((item) => ({
        productId: String(item.product ?? item.book),
        totalPrice: item.totalPrice,
      }));
      const result = await this.validateCoupon(
        dto.couponCode,
        subtotal,
        productIds,
        itemPrices,
        dto.couponApplyToItemIndex,
      );
      discountAmount = result.discountAmount;
      couponCode = result.coupon.code;
    }

    const totalAmount = subtotal - discountAmount;
    const orderNumber = this.generateOrderNumber();
    const fulfilment = await this.resolveFulfilment(dto);

    const order = await this.orderModel.create({
      orderNumber,
      items: orderItems,
      delivery: dto.delivery,
      fulfilment,
      channel: dto.channel ?? 'crm',
      subtotal,
      discountAmount,
      couponCode,
      totalAmount,
      customerEmail: dto.customerEmail || dto.delivery.email,
      customerPhone: dto.customerPhone || dto.delivery.phone,
    });

    return order;
  }

  /**
   * One order line for a library book. A book can be ordered when its library
   * shows it on the website, has set a price, and has a copy on the shelf.
   */
  private async bookOrderLine(bookId: string, quantity: number) {
    const book = await this.bookModel
      ?.findOne({ _id: bookId, showOnWebsite: true, archived: { $ne: true } })
      .select('title author coverImage price availableQuantity')
      .lean();
    if (!book) throw new NotFoundException('That book is not available to order');
    if (!(typeof book.price === 'number' && book.price > 0)) {
      throw new BadRequestException(`"${book.title}" is not for sale`);
    }
    if (book.availableQuantity < quantity) {
      throw new BadRequestException(
        book.availableQuantity > 0
          ? `Only ${book.availableQuantity} ${book.availableQuantity === 1 ? 'copy' : 'copies'} of "${book.title}" left`
          : `"${book.title}" is out of stock`,
      );
    }
    return {
      book: book._id,
      productName: `${book.title} (${book.author})`,
      quantity,
      unitPrice: book.price,
      totalPrice: book.price * quantity,
      images: book.coverImage ? [book.coverImage] : [],
    };
  }

  /** Delivery (default) needs nothing extra; pickup needs an active campus. */
  private async resolveFulfilment(dto: CreateOrderDto) {
    if (dto.fulfilment?.method !== 'pickup') return { method: 'delivery' as const };
    const ref = dto.fulfilment.branch ?? '';
    const branch = await this.branchModel
      .findOne({
        isActive: true,
        ...(Types.ObjectId.isValid(ref) && /^[a-f\d]{24}$/i.test(ref)
          ? { _id: new Types.ObjectId(ref) }
          : { slug: ref.toLowerCase() }),
      })
      .select('name')
      .lean();
    if (!branch) {
      throw new BadRequestException('fulfilment.branch must be an active campus');
    }
    return {
      method: 'pickup' as const,
      branch: branch._id,
      branchName: branch.name,
    };
  }

  /**
   * Where Flutterwave sends the payer back. Website orders go to the website
   * (when WEBSITE_URL is set); everything else is unchanged.
   */
  private paymentReturnUrl(order: OrderDocument, productSlug?: string) {
    if (order.channel === 'website' && this.websiteUrl) {
      return `${this.websiteUrl}/shop/order?order=${encodeURIComponent(order.orderNumber)}`;
    }
    return `${this.frontendUrl}/store/payment/verify?order=${order.orderNumber}${productSlug ? `&product=${productSlug}` : ''}`;
  }

  async getOrders(query: {
    page?: number;
    limit?: number;
    status?: string;
    paymentStatus?: string;
    search?: string;
    scopedProductIds?: Types.ObjectId[];
  }) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;
    await this.expireStalePendingOrders();

    const filter: any = {};

    if (query.scopedProductIds?.length) {
      filter['items.product'] = { $in: query.scopedProductIds };
    }
    if (query.status) filter.status = query.status;
    if (query.paymentStatus) filter.paymentStatus = query.paymentStatus;
    if (query.search) {
      const q = query.search.trim();
      filter.$or = [
        { orderNumber: { $regex: q, $options: 'i' } },
        { 'delivery.fullName': { $regex: q, $options: 'i' } },
        { 'delivery.email': { $regex: q, $options: 'i' } },
        { 'delivery.phone': { $regex: q, $options: 'i' } },
        { customerEmail: { $regex: q, $options: 'i' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.orderModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      this.orderModel.countDocuments(filter),
    ]);

    return createPaginatedResult(data, total, page, limit);
  }

  async getCouponUsage(couponCode: string) {
    const orders = await this.orderModel
      .find({ couponCode: couponCode.toUpperCase(), paymentStatus: PaymentStatus.SUCCESSFUL })
      .select('orderNumber customerEmail delivery.fullName delivery.phone discountAmount totalAmount createdAt')
      .sort({ createdAt: -1 })
      .limit(1000)
      .lean();
    return orders;
  }

  async getOrderById(id: string) {
    const order = await this.orderModel.findById(id).lean();
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  async getOrderByNumber(orderNumber: string) {
    const order = await this.orderModel.findOne({ orderNumber }).lean();
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  async updateOrder(id: string, dto: UpdateOrderDto) {
    if ((dto as any).status === OrderStatus.PAID) {
      throw new BadRequestException(
        'Order status "paid" can only be set through payment verification',
      );
    }
    const order = await this.orderModel.findByIdAndUpdate(id, dto, {
      new: true,
    });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  async bulkUpdateOrderStatus(dto: BulkUpdateOrderStatusDto) {
    const results = { updated: 0, skipped: 0, errors: [] as string[] };

    for (const item of dto.orders) {
      if (item.status === OrderStatus.PAID) {
        results.errors.push(`${item.orderNumber}: Cannot set status to "paid" manually`);
        results.skipped++;
        continue;
      }

      const order = await this.orderModel.findOne({ orderNumber: item.orderNumber });
      if (!order) {
        results.errors.push(`${item.orderNumber}: Order not found`);
        results.skipped++;
        continue;
      }

      if (order.status === item.status) {
        results.skipped++;
        continue;
      }

      order.status = item.status;
      await order.save();
      results.updated++;
    }

    return results;
  }

  async getOrderStats() {
    const [totalOrders, revenue, statusBreakdown, itemsSold] =
      await Promise.all([
        this.orderModel.countDocuments({
          paymentStatus: PaymentStatus.SUCCESSFUL,
        }),
        this.orderModel.aggregate([
          { $match: { paymentStatus: PaymentStatus.SUCCESSFUL } },
          { $group: { _id: null, total: { $sum: '$totalAmount' } } },
        ]),
        this.orderModel.aggregate([
          { $group: { _id: '$status', count: { $sum: 1 } } },
          { $sort: { count: -1 } },
        ]),
        this.orderModel.aggregate([
          { $match: { paymentStatus: PaymentStatus.SUCCESSFUL } },
          { $unwind: '$items' },
          { $group: { _id: null, total: { $sum: '$items.quantity' } } },
        ]),
      ]);

    return {
      totalOrders,
      totalRevenue: revenue[0]?.total || 0,
      totalItemsSold: itemsSold[0]?.total || 0,
      statusBreakdown: statusBreakdown.map((s) => ({
        status: s._id,
        count: s.count,
      })),
    };
  }

  // ─── Flutterwave Payment ──────────────────────────────────────

  async initiatePayment(orderId: string) {
    const order = await this.orderModel.findById(orderId);
    if (!order) throw new NotFoundException('Order not found');
    if (order.paymentStatus === PaymentStatus.SUCCESSFUL) {
      throw new BadRequestException('Order has already been paid');
    }

    if (order.totalAmount <= 0) {
      order.paymentStatus = PaymentStatus.SUCCESSFUL;
      order.status = OrderStatus.PAID;
      order.paymentMeta = { method: 'coupon', note: 'Fully covered by coupon' };
      await order.save();
      await this.deductStock(order);
      await this.incrementCouponUsage(order);
      this.sendOrderConfirmationEmail(order).catch(() => {});
      this.pushOrderToGoogleSheet(order).catch(() => {});

      const firstProduct = order.items?.[0]?.product;
      const product = firstProduct
        ? await this.productModel.findById(firstProduct).select('slug').lean()
        : null;
      const redirectUrl = this.paymentReturnUrl(order, product?.slug);
      return { paymentLink: redirectUrl, txRef: 'coupon-' + order.orderNumber, freeOrder: true };
    }

    const firstProduct = order.items?.[0]?.product;
    const product = firstProduct
      ? await this.productModel.findById(firstProduct).select('slug').lean()
      : null;

    const txRef = `store-${order.orderNumber}-${Date.now()}`;
    const payload = {
      tx_ref: txRef,
      amount: order.totalAmount,
      currency: order.currency || 'NGN',
      redirect_url: this.paymentReturnUrl(order, product?.slug),
      customer: {
        email: order.customerEmail || order.delivery.email || 'customer@store.com',
        phone_number: order.customerPhone || order.delivery.phone,
        name: order.delivery.fullName,
      },
      customizations: {
        title: 'Store Order Payment',
        description: `Payment for order ${order.orderNumber}`,
      },
      payment_options: 'banktransfer,card,ussd',
      meta: {
        orderId: order._id.toString(),
        orderNumber: order.orderNumber,
      },
    };

    const response = await fetch(`${this.flutterwaveBaseUrl}/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.flutterwaveSecretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json();

    if (data.status !== 'success') {
      this.logger.error('Flutterwave payment initiation failed', data);
      throw new BadRequestException('Failed to initiate payment');
    }

    order.flutterwaveRef = txRef;
    await order.save();

    return { paymentLink: data.data.link, txRef };
  }

  async verifyPayment(transactionId: string) {
    const response = await fetch(
      `${this.flutterwaveBaseUrl}/transactions/${transactionId}/verify`,
      {
        headers: {
          Authorization: `Bearer ${this.flutterwaveSecretKey}`,
        },
      },
    );

    const data = await response.json();

    if (data.status !== 'success' || data.data.status !== 'successful') {
      return { verified: false, data: data.data };
    }

    const txRef = data.data.tx_ref;
    const order = await this.orderModel.findOne({ flutterwaveRef: txRef });

    if (!order) {
      this.logger.warn(`No order found for tx_ref: ${txRef}`);
      return { verified: false, message: 'Order not found' };
    }

    if (order.paymentStatus === PaymentStatus.SUCCESSFUL) {
      return { verified: true, message: 'Already verified', order };
    }

    if (data.data.amount < order.totalAmount) {
      this.logger.warn(
        `Amount mismatch: paid ${data.data.amount}, expected ${order.totalAmount}`,
      );
      return { verified: false, message: 'Amount mismatch' };
    }

    order.paymentStatus = PaymentStatus.SUCCESSFUL;
    order.status = OrderStatus.PAID;
    order.flutterwaveTransactionId = transactionId;
    order.paymentMeta = data.data;
    await order.save();

    await this.deductStock(order);
    await this.incrementCouponUsage(order);
    this.sendOrderConfirmationEmail(order).catch(() => {});
    this.pushOrderToGoogleSheet(order).catch(() => {});

    return { verified: true, order };
  }

  async verifyOrderPayment(orderId: string) {
    const order = await this.orderModel.findById(orderId);
    if (!order) throw new NotFoundException('Order not found');
    if (order.paymentStatus === PaymentStatus.SUCCESSFUL) {
      return { verified: true, message: 'Already verified', order };
    }
    if (!order.flutterwaveRef) {
      throw new BadRequestException('No payment initiated for this order');
    }

    const response = await fetch(
      `${this.flutterwaveBaseUrl}/transactions/verify_by_reference?tx_ref=${order.flutterwaveRef}`,
      { headers: { Authorization: `Bearer ${this.flutterwaveSecretKey}` } },
    );
    const data = await response.json();

    if (data.status !== 'success' || data.data?.status !== 'successful') {
      return { verified: false, message: 'Payment not found or not successful', data: data.data };
    }

    if (data.data.amount < order.totalAmount) {
      return {
        verified: false,
        message: `Amount mismatch: paid ${data.data.amount}, expected ${order.totalAmount}`,
      };
    }

    order.paymentStatus = PaymentStatus.SUCCESSFUL;
    order.status = OrderStatus.PAID;
    order.flutterwaveTransactionId = String(data.data.id);
    order.paymentMeta = data.data;
    await order.save();
    await this.deductStock(order);
    await this.incrementCouponUsage(order);
    this.sendOrderConfirmationEmail(order).catch(() => {});
    this.pushOrderToGoogleSheet(order).catch(() => {});

    return { verified: true, order };
  }

  async handleWebhook(payload: any, verifyHash: string) {
    const secretHash = this.configService.get<string>('FLUTTERWAVE_HASH');
    if (!secretHash || verifyHash !== secretHash) {
      this.logger.warn('Rejected webhook: missing or invalid hash');
      return { status: 'error' };
    }

    // Website donations (tx_ref PPTG-...) are settled by the giving module,
    // which re-verifies with Flutterwave. Store refs carry on as before.
    const txRef = payload?.data?.tx_ref;
    if (typeof txRef === 'string' && txRef.startsWith('PPTG-')) {
      if (this.donationsService) await this.donationsService.handleWebhook(payload);
      return { status: 'ok' };
    }

    if (payload.event === 'charge.completed' && payload.data.status === 'successful') {
      const txRef = payload.data.tx_ref;
      const order = await this.orderModel.findOne({ flutterwaveRef: txRef });

      if (order && order.paymentStatus !== PaymentStatus.SUCCESSFUL) {
        order.paymentStatus = PaymentStatus.SUCCESSFUL;
        order.status = OrderStatus.PAID;
        order.flutterwaveTransactionId = String(payload.data.id);
        order.paymentMeta = payload.data;
        await order.save();
        await this.deductStock(order);
        await this.incrementCouponUsage(order);
        this.sendOrderConfirmationEmail(order).catch(() => {});
        this.pushOrderToGoogleSheet(order).catch(() => {});
      }
    }

    return { status: 'ok' };
  }

  private async incrementCouponUsage(order: OrderDocument) {
    if (order.couponCode) {
      await this.couponModel.updateOne(
        { code: order.couponCode },
        { $inc: { usageCount: 1 } },
      );
    }
  }

  private async sendOrderConfirmationEmail(order: OrderDocument) {
    const email =
      order.customerEmail || order.delivery?.email;
    if (!email) {
      this.logger.warn(
        `No email for order ${order.orderNumber}, skipping confirmation`,
      );
      return;
    }

    const formatPrice = (amount: number) =>
      new Intl.NumberFormat('en-NG', {
        style: 'currency',
        currency: order.currency || 'NGN',
        minimumFractionDigits: 0,
      }).format(amount);

    const orderDate = new Date(
      order['createdAt'] || Date.now(),
    ).toLocaleDateString('en-NG', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });

    const itemCards = order.items
      .map((item) => {
        const img = item.images?.[0];
        const colourMatch = item.colour?.match(/^(.+?)\s*\(([^)]+)\)$/);
        const design = colourMatch ? colourMatch[1].trim() : item.colour || '';
        const color = colourMatch ? colourMatch[2].trim() : '';
        const meta = [design, color, item.size].filter(Boolean).join(' · ');
        return `
        <table style="width:100%;border-collapse:collapse;margin-bottom:8px" cellpadding="0" cellspacing="0">
          <tr>
            ${
              img
                ? `<td style="width:56px;padding:0 12px 0 0;vertical-align:top">
                <img src="${img}" alt="" width="52" height="52" style="border-radius:10px;object-fit:cover;display:block" />
              </td>`
                : ''
            }
            <td style="vertical-align:top;padding:2px 0">
              <p style="margin:0;font-size:13px;font-weight:600;color:#111827;line-height:1.3">${item.productName}</p>
              ${meta ? `<p style="margin:2px 0 0;font-size:11px;color:#9ca3af;letter-spacing:0.2px">${meta}</p>` : ''}
            </td>
            <td style="vertical-align:top;text-align:right;white-space:nowrap;padding:2px 0">
              <p style="margin:0;font-size:13px;font-weight:600;color:#111827">${formatPrice(item.totalPrice)}</p>
              <p style="margin:2px 0 0;font-size:11px;color:#9ca3af">Qty ${item.quantity}</p>
            </td>
          </tr>
        </table>`;
      })
      .join('');

    const discountRow =
      order.discountAmount > 0
        ? `<tr>
        <td style="padding:3px 0;font-size:12px;color:#059669">Discount</td>
        <td style="padding:3px 0;text-align:right;font-size:12px;color:#059669">-${formatPrice(order.discountAmount)}</td>
      </tr>`
        : '';

    const isPickup = order.fulfilment?.method === 'pickup';
    const deliveryParts = isPickup
      ? `Pickup at ${order.fulfilment?.branchName || 'your campus'}`
      : [order.delivery.address, order.delivery.city, order.delivery.state]
          .filter(Boolean)
          .join(', ');

    const html = `
    <div style="max-width:520px;margin:0 auto;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',sans-serif;background:#ffffff">
      <!-- Accent bar -->
      <div style="height:4px;background:linear-gradient(90deg,#6366f1,#8b5cf6,#a78bfa);border-radius:4px 4px 0 0"></div>

      <div style="padding:28px 24px 20px">
        <!-- Confirmation badge -->
        <table cellpadding="0" cellspacing="0" style="margin:0 auto 20px"><tr>
          <td style="background:#f0fdf4;border-radius:20px;padding:6px 16px">
            <span style="font-size:13px;font-weight:600;color:#15803d;letter-spacing:0.3px">&#10003; Payment Confirmed</span>
          </td>
        </tr></table>

        <p style="margin:0 0 4px;font-size:16px;font-weight:700;color:#111827;text-align:center">Thanks, ${order.delivery.fullName}!</p>
        <p style="margin:0 0 24px;font-size:13px;color:#9ca3af;text-align:center">Your order has been received and is being processed.</p>

        <!-- Order meta -->
        <table style="width:100%;border-collapse:collapse;margin-bottom:20px" cellpadding="0" cellspacing="0">
          <tr>
            <td style="padding:10px 12px;background:#f9fafb;border-radius:8px 0 0 8px;width:50%">
              <p style="margin:0;font-size:10px;text-transform:uppercase;letter-spacing:0.6px;color:#9ca3af;font-weight:600">Order</p>
              <p style="margin:3px 0 0;font-size:13px;font-weight:600;color:#111827;font-family:'SF Mono',Monaco,monospace,sans-serif">${order.orderNumber}</p>
            </td>
            <td style="padding:10px 12px;background:#f9fafb;border-radius:0 8px 8px 0;width:50%;text-align:right">
              <p style="margin:0;font-size:10px;text-transform:uppercase;letter-spacing:0.6px;color:#9ca3af;font-weight:600">Date</p>
              <p style="margin:3px 0 0;font-size:13px;font-weight:600;color:#111827">${orderDate}</p>
            </td>
          </tr>
        </table>

        <!-- Items -->
        <p style="margin:0 0 10px;font-size:10px;text-transform:uppercase;letter-spacing:0.8px;color:#9ca3af;font-weight:700">Items</p>
        ${itemCards}

        <!-- Divider + totals -->
        <div style="border-top:1px solid #f3f4f6;margin:14px 0 10px"></div>
        <table style="width:100%;border-collapse:collapse" cellpadding="0" cellspacing="0">
          <tr>
            <td style="padding:3px 0;font-size:12px;color:#6b7280">Subtotal</td>
            <td style="padding:3px 0;text-align:right;font-size:12px;color:#374151">${formatPrice(order.subtotal)}</td>
          </tr>
          ${discountRow}
        </table>
        <div style="border-top:1px solid #f3f4f6;margin:6px 0"></div>
        <table style="width:100%;border-collapse:collapse" cellpadding="0" cellspacing="0">
          <tr>
            <td style="padding:6px 0;font-size:15px;font-weight:700;color:#111827">Total</td>
            <td style="padding:6px 0;text-align:right;font-size:15px;font-weight:700;color:#111827">${formatPrice(order.totalAmount)}</td>
          </tr>
        </table>

        <!-- Delivery -->
        <div style="margin-top:20px;border:1px solid #f3f4f6;border-radius:8px;padding:14px 14px 12px">
          <p style="margin:0 0 8px;font-size:10px;text-transform:uppercase;letter-spacing:0.8px;color:#9ca3af;font-weight:700">${isPickup ? 'Pickup' : 'Delivery'}</p>
          <p style="margin:0;font-size:13px;color:#374151;line-height:1.6">
            ${order.delivery.fullName}<br/>
            ${order.delivery.phone}<br/>
            ${deliveryParts}
          </p>
          ${order.delivery.notes ? `<p style="margin:6px 0 0;font-size:11px;color:#9ca3af;font-style:italic">${order.delivery.notes}</p>` : ''}
        </div>
      </div>

      <!-- Footer -->
      <div style="padding:14px 24px 20px;text-align:center;border-top:1px solid #f9fafb">
        <p style="margin:0;font-size:11px;color:#d1d5db">Questions? Reply to this email.</p>
        <p style="margin:6px 0 0;font-size:10px;color:#e5e7eb">A vision of Dami Oguntunde Teaching Ministries</p>
      </div>
    </div>`;

    try {
      await this.emailProvider.sendEmail({
        to: email,
        subject: `Order Confirmed - ${order.orderNumber}`,
        html,
        from: this.configService.get<string>('STORE_EMAIL_FROM') || undefined,
      });
      this.logger.log(`Order confirmation email sent for ${order.orderNumber}`);
    } catch (err) {
      this.logger.error(
        `Failed to send confirmation email for ${order.orderNumber}`,
        err,
      );
    }
  }

  private async expireStalePendingOrders() {
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    await this.orderModel.updateMany(
      {
        status: OrderStatus.PENDING,
        paymentStatus: PaymentStatus.PENDING,
        createdAt: { $lt: tenMinutesAgo },
      },
      {
        $set: { status: OrderStatus.FAILED, paymentStatus: PaymentStatus.FAILED },
      },
    );
  }

  private async deductStock(order: OrderDocument) {
    for (const item of order.items) {
      if (item.book) {
        // A sold copy leaves the library: off the shelf and off the count.
        // The guard keeps the shelf from going below zero if the last copy
        // was lent or sold while this order was being paid for.
        const taken = await this.bookModel?.updateOne(
          { _id: item.book, availableQuantity: { $gte: item.quantity } },
          {
            $inc: {
              availableQuantity: -item.quantity,
              totalQuantity: -item.quantity,
              soldQuantity: item.quantity,
            },
          },
        );
        if (!taken?.modifiedCount) {
          this.logger.warn(
            `Order ${order.orderNumber}: paid for ${item.quantity} x "${item.productName}" but the shelf had fewer copies`,
          );
        }
        continue;
      }
      const sizeForQuery =
        item.size && /^Age:\s*/i.test(item.size) ? 'Standard' : item.size;
      if (sizeForQuery || item.colour) {
        await this.productModel.updateOne(
          {
            _id: item.product,
            'variants.size': sizeForQuery,
            'variants.colour': item.colour,
          },
          { $inc: { 'variants.$.stock': -item.quantity } },
        );
      }
    }
  }

  private formatOrderRowsForSheet(order: OrderDocument): Record<string, any>[] {
    const date = (order as any).createdAt
      ? new Date((order as any).createdAt).toISOString().slice(0, 10)
      : '';
    const address =
      order.fulfilment?.method === 'pickup'
        ? `Pickup: ${order.fulfilment.branchName || ''}`.trim()
        : (order.delivery?.address || '') +
          (order.delivery?.city ? ', ' + order.delivery.city : '') +
          (order.delivery?.state ? ', ' + order.delivery.state : '');

    return (order.items || []).map((item) => {
      const cm = item.colour?.match(/^(.+?)\s*\(([^)]+)\)$/);
      const design = cm ? cm[1].trim() : item.colour || '';
      const color = cm ? cm[2].trim() : '';
      const images = (item.images || []).join(', ');

      return {
        orderNumber: order.orderNumber,
        date,
        customerName: order.delivery?.fullName || '',
        email: order.delivery?.email || order.customerEmail || '',
        phone: order.delivery?.phone || order.customerPhone || '',
        address,
        product: item.productName,
        design,
        colour: color,
        size: item.size || '',
        qty: item.quantity,
        unitPrice: item.unitPrice,
        itemTotal: item.totalPrice,
        images,
        status: order.status,
        payment: order.paymentStatus,
        orderTotal: order.totalAmount,
      };
    });
  }

  private async postToGoogleSheet(payload: Record<string, any>) {
    const body = JSON.stringify(payload);
    const res = await fetch(this.googleSheetWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      redirect: 'follow',
    });
    if (!res.ok && res.status !== 302) {
      const text = await res.text().catch(() => '');
      this.logger.warn(`Google Sheet POST failed (${res.status}): ${text.substring(0, 200)}`);
    }
  }

  async pushOrderToGoogleSheet(order: OrderDocument) {
    if (!this.googleSheetWebhookUrl) return;
    try {
      const rows = this.formatOrderRowsForSheet(order);
      for (const row of rows) {
        await this.postToGoogleSheet({
          secret: this.googleSheetSecret,
          order: row,
        });
      }
    } catch (err) {
      this.logger.warn(`Failed to push order ${order.orderNumber} to Google Sheet: ${err}`);
    }
  }

  async syncAllOrdersToGoogleSheet() {
    if (!this.googleSheetWebhookUrl) {
      throw new BadRequestException('GOOGLE_SHEET_WEBHOOK_URL is not configured');
    }

    const orders = await this.orderModel
      .find({ paymentStatus: PaymentStatus.SUCCESSFUL })
      .sort({ createdAt: 1 })
      .limit(10000)
      .exec();

    const allRows: Record<string, any>[] = [];
    for (const o of orders) {
      allRows.push(...this.formatOrderRowsForSheet(o));
    }

    const batchSize = 50;
    let synced = 0;
    for (let i = 0; i < allRows.length; i += batchSize) {
      const batch = allRows.slice(i, i + batchSize);
      await this.postToGoogleSheet({
        secret: this.googleSheetSecret,
        action: 'bulk',
        orders: batch,
      });
      synced += batch.length;
    }

    return { synced, total: allRows.length };
  }

  async pushOrdersToGoogleSheetByNumbers(orderNumbers: string[]) {
    if (!this.googleSheetWebhookUrl) {
      throw new BadRequestException('GOOGLE_SHEET_WEBHOOK_URL is not configured');
    }

    const orders = await this.orderModel
      .find({ orderNumber: { $in: orderNumbers } })
      .sort({ createdAt: 1 })
      .limit(1000)
      .exec();

    if (!orders.length) {
      throw new NotFoundException('No orders found for the given order numbers');
    }

    const notFound = orderNumbers.filter(
      (n) => !orders.some((o) => o.orderNumber === n),
    );

    const allRows: Record<string, any>[] = [];
    for (const o of orders) {
      allRows.push(...this.formatOrderRowsForSheet(o));
    }

    for (const row of allRows) {
      await this.postToGoogleSheet({
        secret: this.googleSheetSecret,
        order: row,
      });
    }

    return {
      pushed: orders.length,
      rows: allRows.length,
      ...(notFound.length ? { notFound } : {}),
    };
  }
}
