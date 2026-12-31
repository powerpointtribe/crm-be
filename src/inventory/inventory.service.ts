import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';
import {
  InventoryItemKind,
  InventoryItemStatus,
  InventoryMovementType,
} from '../common/enums/inventory.enum';
import { toObjectId } from '../common/utils/object-id.util';
import {
  CreateItemDto,
  ListItemsDto,
  ListLoansDto,
  ListMovementsDto,
  RecordCheckDto,
  RecordMovementDto,
  SaveCategoryDto,
  SetCheckReminderDto,
  UpdateItemDto,
} from './dto/inventory.dto';
import {
  InventoryCategory,
  InventoryCategoryDocument,
} from './schemas/inventory-category.schema';
import { InventoryItem, InventoryItemDocument } from './schemas/inventory-item.schema';
import {
  InventoryMovement,
  InventoryMovementDocument,
} from './schemas/inventory-movement.schema';

/** Which campuses the caller may touch: their own, or any. */
export interface CampusScope {
  own?: string;
  all: boolean;
}

const DEFAULT_PAGE_SIZE = 10;
const EXPIRY_WINDOW_DAYS = 30;
const DAY = 86_400_000;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Low = a reorder level is set and stock has reached it, but some is left. */
const LOW_STOCK = {
  $and: [
    { $gt: ['$reorderLevel', 0] },
    { $gt: ['$quantity', 0] },
    { $lte: ['$quantity', '$reorderLevel'] },
  ],
};
/** Out = nothing on hand and nothing out on loan that could come back. */
const OUT_OF_STOCK = { $and: [{ $lte: ['$quantity', 0] }, { $lte: ['$issuedQuantity', 0] }] };

@Injectable()
export class InventoryService implements OnModuleInit {
  private readonly logger = new Logger(InventoryService.name);

  constructor(
    @InjectModel(InventoryCategory.name)
    private readonly categories: Model<InventoryCategoryDocument>,
    @InjectModel(InventoryItem.name)
    private readonly items: Model<InventoryItemDocument>,
    @InjectModel(InventoryMovement.name)
    private readonly movements: Model<InventoryMovementDocument>,
    private readonly audit: AuditLogsService,
  ) {}

  /**
   * The first version of this module put unique indexes on fields that no
   * longer exist (itemCode, barcode, category code). Left in place they would
   * reject the second item ever created, so bring the indexes in line with
   * the schemas on start-up.
   */
  async onModuleInit() {
    for (const model of [this.categories, this.items, this.movements] as Model<any>[]) {
      try {
        const dropped = await model.syncIndexes();
        if (dropped.length) {
          this.logger.log(`${model.collection.name}: dropped stale indexes ${dropped.join(', ')}`);
        }
      } catch (error: any) {
        this.logger.error(`Could not sync indexes on ${model.collection.name}: ${error?.message}`);
      }
    }
  }

  // ─── Access ───────────────────────────────────────────────

  private assertScope(branch: Types.ObjectId | string, scope: CampusScope, what: string) {
    if (!scope.all && String(branch) !== scope.own) {
      throw new NotFoundException(`${what} not found`);
    }
  }

  private async loadItem(id: string, scope: CampusScope) {
    const item = Types.ObjectId.isValid(id) ? await this.items.findById(id).exec() : null;
    if (!item) throw new NotFoundException('Item not found');
    this.assertScope(item.branch, scope, 'Item');
    return item;
  }

  private log(
    action: AuditAction,
    itemId: string,
    user: any,
    description: string,
    extra: Record<string, any> = {},
  ) {
    // Audit is a side effect: it must never hold up or fail the stock change.
    void this.audit
      .logAction(action, AuditEntity.INVENTORY_ITEM, itemId, user, { description, ...extra })
      .catch((error) => this.logger.warn(`Audit log failed: ${error?.message}`));
  }

  // ─── Categories ───────────────────────────────────────────

  async listCategories(campus: string): Promise<any[]> {
    const [categories, counts] = await Promise.all([
      this.categories.find({ branch: campus }).sort({ name: 1 }).lean().exec(),
      this.items.aggregate([
        { $match: { branch: toObjectId(campus), status: InventoryItemStatus.ACTIVE } },
        { $group: { _id: '$category', items: { $sum: 1 } } },
      ]),
    ]);
    const byId = new Map(counts.map((c) => [String(c._id), c.items]));
    return categories.map((c) => ({ ...c, itemCount: byId.get(String(c._id)) || 0 }));
  }

  async createCategory(campus: string, dto: SaveCategoryDto, user: any): Promise<any> {
    const name = dto.name.trim();
    try {
      return await this.categories.create({
        branch: campus,
        name,
        nameKey: name.toLowerCase(),
        description: dto.description?.trim() || undefined,
        color: dto.color || undefined,
        createdBy: user._id,
      });
    } catch (error: any) {
      if (error?.code === 11000) {
        throw new ConflictException(`This campus already has a category called "${name}"`);
      }
      throw error;
    }
  }

  async updateCategory(id: string, dto: Partial<SaveCategoryDto>, scope: CampusScope): Promise<any> {
    const category = Types.ObjectId.isValid(id) ? await this.categories.findById(id).exec() : null;
    if (!category) throw new NotFoundException('Category not found');
    this.assertScope(category.branch, scope, 'Category');

    if (dto.name !== undefined) {
      category.name = dto.name.trim();
      category.nameKey = category.name.toLowerCase();
    }
    if (dto.description !== undefined) category.description = dto.description.trim() || undefined;
    if (dto.color) category.color = dto.color;
    try {
      return await category.save();
    } catch (error: any) {
      if (error?.code === 11000) {
        throw new ConflictException(`This campus already has a category called "${category.name}"`);
      }
      throw error;
    }
  }

  async removeCategory(id: string, scope: CampusScope) {
    const category = Types.ObjectId.isValid(id) ? await this.categories.findById(id).exec() : null;
    if (!category) throw new NotFoundException('Category not found');
    this.assertScope(category.branch, scope, 'Category');

    const inUse = await this.items.countDocuments({ category: category._id });
    if (inUse > 0) {
      throw new BadRequestException(
        `${inUse} ${inUse === 1 ? 'item uses' : 'items use'} this category. Move them to another category first.`,
      );
    }
    await category.deleteOne();
  }

  private async assertCategory(categoryId: string | null | undefined, branch: any) {
    if (!categoryId) return;
    const found = await this.categories.exists({ _id: categoryId, branch });
    if (!found) throw new BadRequestException('That category does not belong to this campus');
  }

  // ─── Items ────────────────────────────────────────────────

  /** ITM-0001, ITM-0002 … per campus. */
  private async nextCode(campus: string) {
    const last = await this.items
      .findOne({ branch: campus, code: /^ITM-\d+$/ })
      .sort({ code: -1 })
      .collation({ locale: 'en', numericOrdering: true })
      .select('code')
      .lean()
      .exec();
    const n = last ? parseInt(last.code.slice(4), 10) + 1 : 1;
    return `ITM-${String(n).padStart(4, '0')}`;
  }

  async createItem(campus: string, dto: CreateItemDto, user: any) {
    await this.assertCategory(dto.category, campus);
    const { openingQuantity = 0, ...fields } = dto;

    let item: InventoryItemDocument | null = null;
    // Two people adding items at once can draw the same code; the unique index
    // rejects the second, which simply takes the next one.
    for (let attempt = 0; attempt < 5 && !item; attempt++) {
      try {
        item = await this.items.create({
          ...fields,
          name: fields.name.trim(),
          category: fields.category || null,
          assignedGroup: fields.assignedGroup || null,
          branch: campus,
          code: await this.nextCode(campus),
          quantity: 0,
          issuedQuantity: 0,
          createdBy: user._id,
        });
      } catch (error: any) {
        if (error?.code !== 11000) throw error;
      }
    }
    if (!item) throw new ConflictException('Could not give the item a code. Please try again.');

    this.log(AuditAction.INVENTORY_ITEM_CREATED, String(item._id), user, `Added item ${item.name} (${item.code})`);

    if (openingQuantity > 0) {
      await this.recordMovement(
        {
          item: String(item._id),
          type: InventoryMovementType.RECEIVE,
          quantity: openingQuantity,
          unitCost: fields.unitCost,
          supplier: fields.supplier,
          date: fields.purchaseDate,
          note: 'Opening stock',
        },
        { all: true },
        user,
      );
    }
    return this.getItem(String(item._id), { all: true });
  }

  async listItems(campus: string, query: ListItemsDto) {
    const page = query.page || 1;
    const limit = query.limit || DEFAULT_PAGE_SIZE;
    const filter: FilterQuery<InventoryItemDocument> = {
      branch: campus,
      status: query.status || InventoryItemStatus.ACTIVE,
    };
    if (query.category) filter.category = query.category;
    if (query.kind) filter.kind = query.kind;
    if (query.search?.trim()) {
      const rx = new RegExp(escapeRegex(query.search.trim()), 'i');
      filter.$or = [{ name: rx }, { code: rx }, { serialNumber: rx }, { location: rx }];
    }
    if (query.stock === 'low') filter.$expr = LOW_STOCK;
    if (query.stock === 'out') filter.$expr = OUT_OF_STOCK;
    if (query.stock === 'expiring') {
      filter.expiryDate = { $lte: new Date(Date.now() + EXPIRY_WINDOW_DAYS * DAY) };
      filter.quantity = { $gt: 0 };
    }
    if (query.stock === 'check') filter['checkReminder.date'] = { $lte: new Date() };

    const [data, total] = await Promise.all([
      this.items
        .find(filter)
        .populate('category', 'name color')
        .populate('assignedGroup', 'name type')
        .sort({ name: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.items.countDocuments(filter),
    ]);
    return { data, total, page, limit };
  }

  /** Every active item of a campus, for a spreadsheet download. */
  async exportItems(campus: string) {
    return this.items
      .find({ branch: campus, status: InventoryItemStatus.ACTIVE })
      .populate('category', 'name')
      .populate('assignedGroup', 'name')
      .sort({ name: 1 })
      .limit(5000)
      .lean()
      .exec();
  }

  async getItem(id: string, scope: CampusScope): Promise<any> {
    const item = await this.loadItem(id, scope);
    await item.populate([
      { path: 'category', select: 'name color' },
      { path: 'assignedGroup', select: 'name type' },
      { path: 'createdBy', select: 'firstName lastName' },
      { path: 'checkReminder.user', select: 'firstName lastName' },
    ]);
    return item.toObject();
  }

  async updateItem(id: string, dto: UpdateItemDto, scope: CampusScope, user: any) {
    const item = await this.loadItem(id, scope);
    // Stock is not editable here; a count is recorded as an "adjust" movement.
    const { openingQuantity: _ignored, ...changes } = dto;

    if (changes.category) await this.assertCategory(changes.category, item.branch);
    if (changes.kind && changes.kind !== item.kind && item.issuedQuantity > 0) {
      throw new BadRequestException('Get everything back from loan before changing the item type');
    }
    if (changes.status === InventoryItemStatus.ARCHIVED && item.issuedQuantity > 0) {
      throw new BadRequestException('Some of this item is still out on loan. Record the returns first.');
    }

    for (const [key, value] of Object.entries(changes)) {
      if (value === undefined) continue;
      (item as any)[key] = value === '' ? (key === 'category' || key === 'assignedGroup' ? null : undefined) : value;
    }
    if (changes.name) item.name = changes.name.trim();
    item.updatedBy = user._id;
    await item.save();

    this.log(AuditAction.INVENTORY_ITEM_UPDATED, String(item._id), user, `Updated item ${item.name} (${item.code})`, {
      metadata: { fields: Object.keys(changes) },
    });
    return this.getItem(id, scope);
  }

  /** Deletes an item that never moved; otherwise archives it so its history stays. */
  async removeItem(id: string, scope: CampusScope, user: any) {
    const item = await this.loadItem(id, scope);
    if (item.issuedQuantity > 0) {
      throw new BadRequestException('Some of this item is still out on loan. Record the returns first.');
    }
    const hasHistory = await this.movements.exists({ item: item._id });
    if (hasHistory) {
      item.status = InventoryItemStatus.ARCHIVED;
      item.updatedBy = user._id;
      await item.save();
    } else {
      await item.deleteOne();
    }
    this.log(
      AuditAction.INVENTORY_ITEM_DELETED,
      String(item._id),
      user,
      `${hasHistory ? 'Archived' : 'Deleted'} item ${item.name} (${item.code})`,
    );
    return { archived: !!hasHistory };
  }

  // ─── Check reminders ──────────────────────────────────────

  /** A reminder day: midnight UTC of the date given, which must not be past. */
  private reminderDay(value: string) {
    const date = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) throw new BadRequestException('That is not a valid date');
    // A day of slack so "today" is today in every timezone the church works in.
    if (date.getTime() < Date.now() - 2 * DAY) {
      throw new BadRequestException('Pick today or a later day for the reminder');
    }
    return date;
  }

  /** "Remind me to check this on …". Replaces any reminder already on the item. */
  async setCheckReminder(id: string, dto: SetCheckReminderDto, scope: CampusScope, user: any) {
    const item = await this.loadItem(id, scope);
    if (item.status !== InventoryItemStatus.ACTIVE) {
      throw new BadRequestException('This item is archived. Restore it first.');
    }
    item.checkReminder = {
      date: this.reminderDay(dto.date),
      note: dto.note?.trim() || undefined,
      user: user._id,
      setAt: new Date(),
    };
    await item.save();
    return this.getItem(id, scope);
  }

  async clearCheckReminder(id: string, scope: CampusScope) {
    const item = await this.loadItem(id, scope);
    item.checkReminder = null;
    await item.save();
    return this.getItem(id, scope);
  }

  /**
   * Records that the item was looked over. The check goes into the item's
   * history, the reminder is cleared, and a new one is set if asked for.
   */
  async recordCheck(id: string, dto: RecordCheckDto, scope: CampusScope, user: any) {
    const item = await this.loadItem(id, scope);
    if (item.status !== InventoryItemStatus.ACTIVE) {
      throw new BadRequestException('This item is archived. Restore it first.');
    }
    const next = dto.nextDate ? this.reminderDay(dto.nextDate) : null;
    const now = new Date();
    const before = item.condition;
    if (dto.condition) item.condition = dto.condition;
    item.lastCheckedAt = now;
    item.checkReminder = next
      ? { date: next, note: item.checkReminder?.note, user: user._id, setAt: now }
      : null;
    item.updatedBy = user._id;
    await item.save();

    await this.movements.create({
      branch: item.branch,
      item: item._id,
      type: InventoryMovementType.CHECK,
      quantity: 0,
      delta: 0,
      balanceAfter: item.quantity,
      unitCost: item.unitCost,
      totalCost: 0,
      condition: item.condition,
      note: dto.note?.trim() || undefined,
      performedBy: user._id,
      date: now,
    });

    this.log(AuditAction.INVENTORY_ITEM_UPDATED, String(item._id), user, `Checked ${item.name} (${item.code})`, {
      oldValues: { condition: before },
      newValues: { condition: item.condition },
    });
    return this.getItem(id, scope);
  }

  // ─── Summary ──────────────────────────────────────────────

  async summary(campus: string) {
    const branch = toObjectId(campus);
    const now = new Date();
    const soon = new Date(now.getTime() + EXPIRY_WINDOW_DAYS * DAY);
    const since = new Date(now.getTime() - 30 * DAY);

    const [[stock], loans, activity] = await Promise.all([
      this.items.aggregate([
        { $match: { branch, status: InventoryItemStatus.ACTIVE } },
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  items: { $sum: 1 },
                  value: {
                    $sum: { $multiply: [{ $add: ['$quantity', '$issuedQuantity'] }, '$unitCost'] },
                  },
                  low: { $sum: { $cond: [LOW_STOCK, 1, 0] } },
                  out: { $sum: { $cond: [OUT_OF_STOCK, 1, 0] } },
                  onLoan: { $sum: '$issuedQuantity' },
                  checksDue: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $ne: [{ $ifNull: ['$checkReminder.date', null] }, null] },
                            { $lte: ['$checkReminder.date', now] },
                          ],
                        },
                        1,
                        0,
                      ],
                    },
                  },
                  expiring: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $gt: ['$quantity', 0] },
                            { $ne: [{ $ifNull: ['$expiryDate', null] }, null] },
                            { $lte: ['$expiryDate', soon] },
                          ],
                        },
                        1,
                        0,
                      ],
                    },
                  },
                },
              },
            ],
            byCategory: [
              {
                $group: {
                  _id: '$category',
                  items: { $sum: 1 },
                  value: {
                    $sum: { $multiply: [{ $add: ['$quantity', '$issuedQuantity'] }, '$unitCost'] },
                  },
                },
              },
              {
                $lookup: {
                  from: 'inventory_categories',
                  localField: '_id',
                  foreignField: '_id',
                  as: 'category',
                },
              },
              {
                $project: {
                  items: 1,
                  value: 1,
                  name: { $ifNull: [{ $first: '$category.name' }, 'Uncategorised'] },
                  color: { $ifNull: [{ $first: '$category.color' }, '#9CA3AF'] },
                },
              },
              { $sort: { value: -1, items: -1 } },
            ],
          },
        },
      ]),
      this.movements.aggregate([
        { $match: { branch, open: true } },
        {
          $group: {
            _id: null,
            open: { $sum: 1 },
            overdue: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $ne: [{ $ifNull: ['$dueDate', null] }, null] },
                      { $lt: ['$dueDate', now] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
      this.movements.aggregate([
        { $match: { branch, date: { $gte: since } } },
        { $group: { _id: '$type', count: { $sum: 1 }, quantity: { $sum: '$quantity' }, cost: { $sum: '$totalCost' } } },
      ]),
    ]);

    const totals = stock?.totals?.[0] || {};
    const byType = Object.fromEntries(activity.map((a) => [a._id, a]));
    return {
      items: totals.items || 0,
      /** Naira value of everything owned: on hand plus out on loan. */
      value: Math.round(totals.value || 0),
      low: totals.low || 0,
      out: totals.out || 0,
      expiring: totals.expiring || 0,
      checksDue: totals.checksDue || 0,
      unitsOnLoan: totals.onLoan || 0,
      openLoans: loans[0]?.open || 0,
      overdueLoans: loans[0]?.overdue || 0,
      byCategory: stock?.byCategory || [],
      last30Days: {
        received: byType[InventoryMovementType.RECEIVE]?.quantity || 0,
        spent: Math.round(byType[InventoryMovementType.RECEIVE]?.cost || 0),
        issued: byType[InventoryMovementType.ISSUE]?.quantity || 0,
        returned: byType[InventoryMovementType.RETURN]?.quantity || 0,
        writtenOff: byType[InventoryMovementType.WRITE_OFF]?.quantity || 0,
        writtenOffValue: Math.round(byType[InventoryMovementType.WRITE_OFF]?.cost || 0),
      },
    };
  }

  // ─── Movements ────────────────────────────────────────────

  /**
   * Records one stock movement and changes the item's numbers with it.
   *
   * The item is changed with a single conditional update, so two people issuing
   * the last unit at the same moment cannot both succeed and stock can never go
   * below zero. If the ledger line then fails to save, the change is undone.
   */
  async recordMovement(dto: RecordMovementDto, scope: CampusScope, user: any): Promise<any> {
    const item = await this.loadItem(dto.item, scope);
    if (item.status !== InventoryItemStatus.ACTIVE) {
      throw new BadRequestException('This item is archived. Restore it before recording stock.');
    }

    const date = dto.date ? new Date(dto.date) : new Date();
    if (date.getTime() > Date.now() + DAY) {
      throw new BadRequestException('The date cannot be in the future');
    }
    if (dto.type === InventoryMovementType.CHECK) {
      throw new BadRequestException('Record a check from the item itself');
    }
    const q = dto.quantity;
    if (dto.type !== InventoryMovementType.ADJUST && !(q > 0)) {
      throw new BadRequestException('Quantity must be more than zero');
    }

    const id = item._id;
    const unit = q === 1 ? item.unit : `${item.unit}s`;
    let updated: InventoryItemDocument | null = null;
    let delta = 0;
    let loanDelta = 0;
    let issue: InventoryMovementDocument | null = null;
    const line: Partial<InventoryMovement> = {
      unitCost: item.unitCost,
      note: dto.note?.trim() || undefined,
      reference: dto.reference?.trim() || undefined,
    };

    /** Takes `n` units off an open loan, or says how many are really still out. */
    const settleLoan = async (issueId: string | undefined, n: number) => {
      const found =
        issueId && Types.ObjectId.isValid(issueId)
          ? await this.movements.findOne({ _id: issueId, item: id, type: InventoryMovementType.ISSUE, returnable: true })
          : null;
      if (!found) throw new BadRequestException('Choose which loan this is for');
      const settled = await this.movements.findOneAndUpdate(
        { _id: found._id, open: true, $expr: { $gte: [{ $subtract: ['$quantity', '$returnedQuantity'] }, n] } },
        [
          { $set: { returnedQuantity: { $add: ['$returnedQuantity', n] } } },
          { $set: { open: { $lt: ['$returnedQuantity', '$quantity'] } } },
        ],
        { new: true },
      );
      if (!settled) {
        const left = found.quantity - found.returnedQuantity;
        throw new BadRequestException(
          left > 0 ? `Only ${left} of that loan ${left === 1 ? 'is' : 'are'} still out` : 'That loan has already been returned in full',
        );
      }
      return settled;
    };
    const reopenLoan = (n: number) =>
      issue
        ? this.movements.updateOne({ _id: issue._id }, { $inc: { returnedQuantity: -n }, $set: { open: true } })
        : Promise.resolve();

    switch (dto.type) {
      case InventoryMovementType.RECEIVE: {
        delta = q;
        line.supplier = dto.supplier?.trim() || undefined;
        if (dto.unitCost != null) {
          line.unitCost = dto.unitCost;
          // Average the new price into what is already held.
          updated = await this.items.findOneAndUpdate(
            { _id: id },
            [
              {
                $set: {
                  unitCost: {
                    $round: [
                      {
                        $divide: [
                          {
                            $add: [
                              { $multiply: [{ $add: ['$quantity', '$issuedQuantity'] }, '$unitCost'] },
                              q * dto.unitCost,
                            ],
                          },
                          { $add: ['$quantity', '$issuedQuantity', q] },
                        ],
                      },
                      2,
                    ],
                  },
                  quantity: { $add: ['$quantity', q] },
                  updatedBy: user._id,
                },
              },
            ],
            { new: true },
          );
        } else {
          updated = await this.items.findOneAndUpdate(
            { _id: id },
            { $inc: { quantity: q }, $set: { updatedBy: user._id } },
            { new: true },
          );
        }
        break;
      }

      case InventoryMovementType.ISSUE: {
        if (!dto.issuedTo && !dto.issuedToGroup && !dto.issuedToName?.trim()) {
          throw new BadRequestException('Say who is taking it: a member, a group or a name');
        }
        const returnable = dto.returnable ?? item.kind === InventoryItemKind.ASSET;
        delta = -q;
        loanDelta = returnable ? q : 0;
        Object.assign(line, {
          issuedTo: dto.issuedTo || undefined,
          issuedToGroup: dto.issuedToGroup || undefined,
          issuedToName: dto.issuedToName?.trim() || undefined,
          returnable,
          open: returnable,
          dueDate: returnable && dto.dueDate ? new Date(dto.dueDate) : undefined,
        });
        updated = await this.items.findOneAndUpdate(
          { _id: id, quantity: { $gte: q } },
          { $inc: { quantity: -q, issuedQuantity: loanDelta }, $set: { updatedBy: user._id } },
          { new: true },
        );
        if (!updated) {
          throw new BadRequestException(`Only ${item.quantity} on hand, so ${q} ${unit} cannot be issued`);
        }
        break;
      }

      case InventoryMovementType.RETURN: {
        issue = await settleLoan(dto.issue, q);
        delta = q;
        loanDelta = -q;
        line.issue = issue._id;
        line.issuedTo = issue.issuedTo;
        line.issuedToGroup = issue.issuedToGroup;
        line.issuedToName = issue.issuedToName;
        updated = await this.items.findOneAndUpdate(
          { _id: id },
          [
            {
              $set: {
                quantity: { $add: ['$quantity', q] },
                issuedQuantity: { $max: [0, { $subtract: ['$issuedQuantity', q] }] },
                updatedBy: user._id,
              },
            },
          ],
          { new: true },
        );
        break;
      }

      case InventoryMovementType.WRITE_OFF: {
        if (!dto.reason) throw new BadRequestException('Say why it is being written off');
        line.reason = dto.reason;
        if (dto.issue) {
          // Lost or broken while out on loan: it never comes back to the shelf.
          issue = await settleLoan(dto.issue, q);
          loanDelta = -q;
          line.issue = issue._id;
          line.issuedTo = issue.issuedTo;
          line.issuedToGroup = issue.issuedToGroup;
          line.issuedToName = issue.issuedToName;
          updated = await this.items.findOneAndUpdate(
            { _id: id },
            [
              {
                $set: {
                  issuedQuantity: { $max: [0, { $subtract: ['$issuedQuantity', q] }] },
                  updatedBy: user._id,
                },
              },
            ],
            { new: true },
          );
        } else {
          delta = -q;
          updated = await this.items.findOneAndUpdate(
            { _id: id, quantity: { $gte: q } },
            { $inc: { quantity: -q }, $set: { updatedBy: user._id } },
            { new: true },
          );
          if (!updated) {
            throw new BadRequestException(`Only ${item.quantity} on hand, so ${q} ${unit} cannot be written off`);
          }
        }
        break;
      }

      case InventoryMovementType.ADJUST: {
        // `quantity` is what was counted. Read the old number in the same step.
        const before = await this.items.findOneAndUpdate(
          { _id: id },
          { $set: { quantity: q, lastCountedAt: date, updatedBy: user._id } },
          { new: false },
        );
        if (before) {
          delta = q - before.quantity;
          updated = before;
          updated.quantity = q;
        }
        break;
      }
    }

    if (!updated) {
      await reopenLoan(q);
      throw new NotFoundException('Item not found');
    }

    const moved = dto.type === InventoryMovementType.ADJUST ? Math.abs(delta) : q;
    try {
      const movement = await this.movements.create({
        ...line,
        branch: item.branch,
        item: id,
        type: dto.type,
        quantity: moved,
        delta,
        balanceAfter: updated.quantity,
        totalCost: Math.round(moved * (line.unitCost || 0) * 100) / 100,
        performedBy: user._id,
        date,
      });

      const verb: Record<InventoryMovementType, string> = {
        [InventoryMovementType.RECEIVE]: `Received ${q}`,
        [InventoryMovementType.ISSUE]: `Issued ${q}`,
        [InventoryMovementType.RETURN]: `Returned ${q}`,
        [InventoryMovementType.WRITE_OFF]: `Wrote off ${q}`,
        [InventoryMovementType.ADJUST]: `Counted ${q} (${delta >= 0 ? '+' : ''}${delta})`,
        [InventoryMovementType.CHECK]: 'Checked',
      };
      this.log(
        delta >= 0 ? AuditAction.INVENTORY_STOCK_ADDED : AuditAction.INVENTORY_STOCK_REMOVED,
        String(id),
        user,
        `${verb[dto.type]} · ${item.name} (${item.code})`,
        { oldValues: { quantity: updated.quantity - delta }, newValues: { quantity: updated.quantity }, metadata: { movementId: String(movement._id), type: dto.type } },
      );
      return movement.toObject();
    } catch (error: any) {
      this.logger.error(`Movement not saved for item ${id}; undoing stock change: ${error?.message}`);
      await this.items
        .updateOne({ _id: id }, { $inc: { quantity: -delta, issuedQuantity: -loanDelta } })
        .catch((undo) => this.logger.error(`Undo failed for item ${id}: ${undo?.message}`));
      await Promise.resolve(reopenLoan(q)).catch(() => undefined);
      throw error;
    }
  }

  private readonly movementPopulate = [
    { path: 'item', select: 'name code unit kind' },
    { path: 'performedBy', select: 'firstName lastName' },
    { path: 'issuedTo', select: 'firstName lastName phone' },
    { path: 'issuedToGroup', select: 'name type' },
  ];

  async listMovements(campus: string, query: ListMovementsDto) {
    const page = query.page || 1;
    const limit = query.limit || DEFAULT_PAGE_SIZE;
    const filter: FilterQuery<InventoryMovementDocument> = { branch: campus };
    if (query.item) filter.item = query.item;
    if (query.type) filter.type = query.type;
    if (query.from || query.to) {
      filter.date = {};
      if (query.from) filter.date.$gte = new Date(query.from);
      if (query.to) filter.date.$lte = new Date(new Date(query.to).getTime() + DAY - 1);
    }
    const [data, total] = await Promise.all([
      this.movements
        .find(filter)
        .populate(this.movementPopulate)
        .sort({ date: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.movements.countDocuments(filter),
    ]);
    return { data, total, page, limit };
  }

  /** Issues that still have units out, oldest first. */
  async listLoans(campus: string, query: ListLoansDto) {
    const page = query.page || 1;
    const limit = query.limit || DEFAULT_PAGE_SIZE;
    const filter: FilterQuery<InventoryMovementDocument> = { branch: campus, open: true };
    if (query.item) filter.item = query.item;
    if (query.only === 'overdue') filter.dueDate = { $lt: new Date() };
    const [data, total] = await Promise.all([
      this.movements
        .find(filter)
        .populate(this.movementPopulate)
        .sort({ date: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.movements.countDocuments(filter),
    ]);
    return { data, total, page, limit };
  }
}
