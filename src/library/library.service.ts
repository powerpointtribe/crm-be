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
import { Branch, BranchDocument } from '../branches/schemas/branch.schema';
import { AuditAction, AuditEntity } from '../common/enums/audit-action.enum';
import { toObjectId } from '../common/utils/object-id.util';
import { Member, MemberDocument } from '../members/schemas/member.schema';
import {
  BorrowDto,
  CreateBookDto,
  ListBooksDto,
  ListLoansDto,
  PublicBooksDto,
  RenewDto,
  ReturnDto,
  SaveBookCategoryDto,
  UpdateBookDto,
} from './dto/library.dto';
import { BookCategory, BookCategoryDocument } from './schemas/book-category.schema';
import { Book, BookDocument } from './schemas/book.schema';
import { Borrowing, BorrowingDocument, BorrowingStatus } from './schemas/borrowing.schema';

/** Which campuses the caller may touch: their own, or any. */
export interface CampusScope {
  own?: string;
  all: boolean;
}

const DEFAULT_PAGE_SIZE = 10;
const LOAN_DAYS = 14;
const MAX_LOAN_DAYS = 180;
const DUE_SOON_DAYS = 3;
const DAY = 86_400_000;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

@Injectable()
export class LibraryService implements OnModuleInit {
  private readonly logger = new Logger(LibraryService.name);

  constructor(
    @InjectModel(BookCategory.name) private readonly categories: Model<BookCategoryDocument>,
    @InjectModel(Book.name) private readonly books: Model<BookDocument>,
    @InjectModel(Borrowing.name) private readonly loans: Model<BorrowingDocument>,
    @InjectModel(Member.name) private readonly members: Model<MemberDocument>,
    @InjectModel(Branch.name) private readonly branches: Model<BranchDocument>,
    private readonly audit: AuditLogsService,
  ) {}

  /**
   * The first version of this module left indexes the schemas no longer
   * describe (a text index, a unique category name without the lower-cased
   * key). Bring the indexes in line with the schemas on start-up.
   */
  async onModuleInit() {
    for (const model of [this.categories, this.books, this.loans] as Model<any>[]) {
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

  private async loadBook(id: string, scope: CampusScope) {
    const book = Types.ObjectId.isValid(id) ? await this.books.findById(id).exec() : null;
    if (!book) throw new NotFoundException('Book not found');
    this.assertScope(book.branch, scope, 'Book');
    return book;
  }

  private async loadLoan(id: string, scope: CampusScope) {
    const loan = Types.ObjectId.isValid(id) ? await this.loans.findById(id).exec() : null;
    if (!loan) throw new NotFoundException('Loan not found');
    this.assertScope(loan.branch, scope, 'Loan');
    return loan;
  }

  private log(
    action: AuditAction,
    entity: AuditEntity,
    id: string,
    user: any,
    description: string,
    extra: Record<string, any> = {},
  ) {
    // Audit is a side effect: it must never hold up or fail the action.
    void this.audit
      .logAction(action, entity, id, user, { description, ...extra })
      .catch((error) => this.logger.warn(`Audit log failed: ${error?.message}`));
  }

  // ─── Categories ───────────────────────────────────────────

  async listCategories(campus: string): Promise<any[]> {
    const [categories, counts] = await Promise.all([
      this.categories.find({ branch: campus }).sort({ name: 1 }).lean().exec(),
      this.books.aggregate([
        { $match: { branch: toObjectId(campus), archived: { $ne: true } } },
        { $group: { _id: '$category', books: { $sum: 1 } } },
      ]),
    ]);
    const byId = new Map(counts.map((c) => [String(c._id), c.books]));
    return categories.map((c) => ({ ...c, bookCount: byId.get(String(c._id)) || 0 }));
  }

  async createCategory(campus: string, dto: SaveBookCategoryDto, user: any): Promise<any> {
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

  async updateCategory(id: string, dto: Partial<SaveBookCategoryDto>, scope: CampusScope): Promise<any> {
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

    const inUse = await this.books.countDocuments({ category: category._id });
    if (inUse > 0) {
      throw new BadRequestException(
        `${inUse} ${inUse === 1 ? 'book uses' : 'books use'} this category. Move them to another category first.`,
      );
    }
    await category.deleteOne();
  }

  private async assertCategory(categoryId: string | null | undefined, branch: any) {
    if (!categoryId) return;
    const found = await this.categories.exists({ _id: categoryId, branch });
    if (!found) throw new BadRequestException('That category does not belong to this campus');
  }

  // ─── Books ────────────────────────────────────────────────

  async createBook(campus: string, dto: CreateBookDto, user: any): Promise<any> {
    await this.assertCategory(dto.category, campus);
    const copies = dto.totalQuantity ?? 1;
    const book = await this.books.create({
      ...dto,
      title: dto.title.trim(),
      author: dto.author.trim(),
      category: dto.category || null,
      branch: campus,
      totalQuantity: copies,
      availableQuantity: copies,
      createdBy: user._id,
    });
    this.log(AuditAction.BOOK_CREATED, AuditEntity.BOOK, String(book._id), user, `Added book "${book.title}"`);
    return this.getBook(String(book._id), { all: true });
  }

  async listBooks(campus: string, query: ListBooksDto) {
    const page = query.page || 1;
    const limit = query.limit || DEFAULT_PAGE_SIZE;
    const filter: FilterQuery<BookDocument> = {
      branch: campus,
      archived: query.show === 'archived' ? true : { $ne: true },
    };
    if (query.category) filter.category = query.category;
    if (query.search?.trim()) {
      const rx = new RegExp(escapeRegex(query.search.trim()), 'i');
      filter.$or = [{ title: rx }, { author: rx }, { isbn: rx }];
    }
    if (query.show === 'available') filter.availableQuantity = { $gt: 0 };
    if (query.show === 'out') {
      filter.availableQuantity = { $lte: 0 };
      filter.totalQuantity = { $gt: 0 };
    }
    if (query.show === 'website') filter.showOnWebsite = true;

    const [data, total] = await Promise.all([
      this.books
        .find(filter)
        .populate('category', 'name color')
        .sort({ title: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.books.countDocuments(filter),
    ]);
    return { data, total, page, limit };
  }

  async getBook(id: string, scope: CampusScope): Promise<any> {
    const book = await this.loadBook(id, scope);
    await book.populate([
      { path: 'category', select: 'name color' },
      { path: 'createdBy', select: 'firstName lastName' },
    ]);
    const timesBorrowed = await this.loans.countDocuments({ book: book._id });
    return { ...book.toObject(), timesBorrowed };
  }

  async updateBook(id: string, dto: UpdateBookDto, scope: CampusScope, user: any): Promise<any> {
    const book = await this.loadBook(id, scope);
    const { totalQuantity, ...changes } = dto;

    if (changes.category) await this.assertCategory(changes.category, book.branch);
    const out = book.totalQuantity - book.availableQuantity;
    if (changes.archived === true && out > 0) {
      throw new BadRequestException(
        `${out} ${out === 1 ? 'copy is' : 'copies are'} still out. Record the returns first.`,
      );
    }

    const set: Record<string, any> = { updatedBy: user._id };
    const unset: Record<string, ''> = {};
    for (const [key, value] of Object.entries(changes)) {
      if (value === undefined) continue;
      if (value === '' || value === null) {
        if (key === 'category') set.category = null;
        else if (key !== 'title' && key !== 'author') unset[key] = '';
      } else {
        set[key] = typeof value === 'string' ? value.trim() : value;
      }
    }

    // Changing how many copies are owned moves the shelf count by the same
    // amount, in one step, so a borrow happening at the same moment is not lost.
    if (totalQuantity !== undefined && totalQuantity !== book.totalQuantity) {
      const resized = await this.books.findOneAndUpdate(
        {
          _id: book._id,
          $expr: { $gte: [totalQuantity, { $subtract: ['$totalQuantity', '$availableQuantity'] }] },
        },
        [
          {
            $set: {
              availableQuantity: {
                $subtract: [totalQuantity, { $subtract: ['$totalQuantity', '$availableQuantity'] }],
              },
              totalQuantity,
            },
          },
        ],
        { new: true },
      );
      if (!resized) {
        throw new BadRequestException(
          `${out} ${out === 1 ? 'copy is' : 'copies are'} out on loan, so the library cannot own fewer than that`,
        );
      }
    }

    const updated = await this.books.findOneAndUpdate(
      { _id: book._id },
      { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { new: true, runValidators: true },
    );
    if (!updated) throw new NotFoundException('Book not found');
    this.log(AuditAction.BOOK_UPDATED, AuditEntity.BOOK, String(book._id), user, `Updated book "${updated.title}"`, {
      metadata: { fields: Object.keys(dto) },
    });
    return this.getBook(id, scope);
  }

  /** Deletes a book that was never borrowed; otherwise archives it so its history stays. */
  async removeBook(id: string, scope: CampusScope, user: any) {
    const book = await this.loadBook(id, scope);
    const out = await this.loans.countDocuments({ book: book._id, status: BorrowingStatus.BORROWED });
    if (out > 0) {
      throw new BadRequestException(
        `${out} ${out === 1 ? 'copy is' : 'copies are'} still out. Record the returns first.`,
      );
    }
    const hasHistory = await this.loans.exists({ book: book._id });
    if (hasHistory) {
      book.archived = true;
      book.showOnWebsite = false;
      book.updatedBy = user._id;
      await book.save();
    } else {
      await book.deleteOne();
    }
    this.log(
      AuditAction.BOOK_DELETED,
      AuditEntity.BOOK,
      String(book._id),
      user,
      `${hasHistory ? 'Archived' : 'Deleted'} book "${book.title}"`,
    );
    return { archived: !!hasHistory };
  }

  // ─── Summary ──────────────────────────────────────────────

  async summary(campus: string) {
    const branch = toObjectId(campus);
    const now = new Date();
    const soon = new Date(now.getTime() + DUE_SOON_DAYS * DAY);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const [[shelf], [out], borrowedThisMonth, popular] = await Promise.all([
      this.books.aggregate([
        { $match: { branch, archived: { $ne: true } } },
        {
          $group: {
            _id: null,
            titles: { $sum: 1 },
            copies: { $sum: '$totalQuantity' },
            available: { $sum: '$availableQuantity' },
            onWebsite: { $sum: { $cond: ['$showOnWebsite', 1, 0] } },
            value: { $sum: { $multiply: ['$totalQuantity', { $ifNull: ['$price', 0] }] } },
          },
        },
      ]),
      this.loans.aggregate([
        { $match: { branch, status: BorrowingStatus.BORROWED } },
        {
          $group: {
            _id: null,
            out: { $sum: 1 },
            overdue: { $sum: { $cond: [{ $lt: ['$dueDate', now] }, 1, 0] } },
            dueSoon: {
              $sum: { $cond: [{ $and: [{ $gte: ['$dueDate', now] }, { $lte: ['$dueDate', soon] }] }, 1, 0] },
            },
          },
        },
      ]),
      this.loans.countDocuments({ branch, borrowDate: { $gte: monthStart } }),
      this.loans.aggregate([
        { $match: { branch } },
        { $group: { _id: '$book', times: { $sum: 1 } } },
        { $sort: { times: -1, _id: 1 } },
        { $limit: 5 },
        { $lookup: { from: 'books', localField: '_id', foreignField: '_id', as: 'book' } },
        { $unwind: '$book' },
        { $project: { times: 1, title: '$book.title', author: '$book.author' } },
      ]),
    ]);

    return {
      titles: shelf?.titles || 0,
      copies: shelf?.copies || 0,
      available: shelf?.available || 0,
      onWebsite: shelf?.onWebsite || 0,
      /** Naira value of every copy that has a price. */
      value: Math.round(shelf?.value || 0),
      out: out?.out || 0,
      overdue: out?.overdue || 0,
      dueSoon: out?.dueSoon || 0,
      borrowedThisMonth,
      popular,
    };
  }

  // ─── Loans ────────────────────────────────────────────────

  private readonly loanPopulate = [
    { path: 'book', select: 'title author coverImage location' },
    { path: 'member', select: 'firstName lastName phone email' },
    { path: 'issuedBy', select: 'firstName lastName' },
    { path: 'returnedTo', select: 'firstName lastName' },
  ];

  private dueDay(value: string | undefined, from: Date) {
    if (!value) return new Date(from.getTime() + LOAN_DAYS * DAY);
    // End of the chosen day, so a book due "today" is not overdue until tomorrow.
    const due = new Date(`${value.slice(0, 10)}T23:59:59.999Z`);
    if (Number.isNaN(due.getTime())) throw new BadRequestException('That is not a valid due date');
    if (due.getTime() < Date.now()) throw new BadRequestException('The due date must be today or later');
    if (due.getTime() > Date.now() + MAX_LOAN_DAYS * DAY) {
      throw new BadRequestException(`A book can be lent for at most ${MAX_LOAN_DAYS} days`);
    }
    return due;
  }

  /**
   * Lends one copy. The copy is taken off the shelf with a single conditional
   * update, so two librarians lending the last copy at the same moment cannot
   * both succeed. If the loan then fails to save, the copy goes back.
   */
  async borrow(dto: BorrowDto, scope: CampusScope, user: any): Promise<any> {
    const book = await this.loadBook(dto.book, scope);
    if (book.archived) throw new BadRequestException('This book is archived. Restore it before lending it.');

    const member = await this.members.findById(dto.member).select('firstName lastName').lean().exec();
    if (!member) throw new BadRequestException('Choose the member who is borrowing');

    const now = new Date();
    const dueDate = this.dueDay(dto.dueDate, now);

    const taken = await this.books.findOneAndUpdate(
      { _id: book._id, availableQuantity: { $gte: 1 } },
      { $inc: { availableQuantity: -1 } },
      { new: true },
    );
    if (!taken) throw new BadRequestException('Every copy of this book is out');

    try {
      const loan = await this.loans.create({
        branch: book.branch,
        book: book._id,
        member: member._id,
        borrowDate: now,
        dueDate,
        notes: dto.notes?.trim() || undefined,
        issuedBy: user._id,
      });
      this.log(
        AuditAction.BOOK_BORROWED,
        AuditEntity.BORROWING,
        String(loan._id),
        user,
        `Lent "${book.title}" to ${member.firstName} ${member.lastName}`,
      );
      return this.loans.findById(loan._id).populate(this.loanPopulate).lean().exec();
    } catch (error: any) {
      await this.books
        .updateOne({ _id: book._id }, { $inc: { availableQuantity: 1 } })
        .catch((undo) => this.logger.error(`Could not put back a copy of ${book._id}: ${undo?.message}`));
      if (error?.code === 11000) {
        throw new BadRequestException(`${member.firstName} already has a copy of this book`);
      }
      throw error;
    }
  }

  /** Closes a loan: the copy comes back, or is recorded as lost. */
  async returnLoan(id: string, dto: ReturnDto, scope: CampusScope, user: any): Promise<any> {
    const loan = await this.loadLoan(id, scope);
    const lost = dto.lost === true;

    // Only the first of two simultaneous returns gets through.
    const closed = await this.loans.findOneAndUpdate(
      { _id: loan._id, status: BorrowingStatus.BORROWED },
      {
        $set: {
          status: lost ? BorrowingStatus.LOST : BorrowingStatus.RETURNED,
          returnDate: new Date(),
          returnedTo: user._id,
          returnNote: dto.note?.trim() || undefined,
        },
      },
      { new: true },
    );
    if (!closed) {
      throw new BadRequestException(
        loan.status === BorrowingStatus.LOST ? 'This loan was already closed as lost' : 'This book has already been returned',
      );
    }

    // A returned copy goes back on the shelf; a lost one leaves the library.
    await this.books.updateOne(
      { _id: loan.book },
      lost
        ? [{ $set: { totalQuantity: { $max: [0, { $subtract: ['$totalQuantity', 1] }] } } }]
        : [{ $set: { availableQuantity: { $min: ['$totalQuantity', { $add: ['$availableQuantity', 1] }] } } }],
    );

    this.log(
      lost ? AuditAction.BOOK_LOST : AuditAction.BOOK_RETURNED,
      AuditEntity.BORROWING,
      String(loan._id),
      user,
      lost ? 'Recorded a borrowed book as lost' : 'Recorded a book return',
      { metadata: { book: String(loan.book), member: String(loan.member) } },
    );
    return this.loans.findById(loan._id).populate(this.loanPopulate).lean().exec();
  }

  /** Gives the member more time. */
  async renew(id: string, dto: RenewDto, scope: CampusScope, user: any): Promise<any> {
    const loan = await this.loadLoan(id, scope);
    const dueDate = this.dueDay(dto.dueDate, new Date());
    const renewed = await this.loans.findOneAndUpdate(
      { _id: loan._id, status: BorrowingStatus.BORROWED },
      { $set: { dueDate }, $inc: { renewals: 1 } },
      { new: true },
    );
    if (!renewed) throw new BadRequestException('Only a book that is still out can be renewed');
    this.log(AuditAction.BOOK_UPDATED, AuditEntity.BORROWING, String(loan._id), user, 'Extended a loan', {
      oldValues: { dueDate: loan.dueDate },
      newValues: { dueDate },
    });
    return this.loans.findById(loan._id).populate(this.loanPopulate).lean().exec();
  }

  async listLoans(campus: string, query: ListLoansDto) {
    const page = query.page || 1;
    const limit = query.limit || DEFAULT_PAGE_SIZE;
    const filter: FilterQuery<BorrowingDocument> = { branch: campus };
    if (query.book) filter.book = query.book;
    if (query.member) filter.member = query.member;
    if (query.status === 'out') filter.status = BorrowingStatus.BORROWED;
    if (query.status === 'overdue') {
      filter.status = BorrowingStatus.BORROWED;
      filter.dueDate = { $lt: new Date() };
    }
    if (query.status === 'returned') filter.status = BorrowingStatus.RETURNED;
    if (query.status === 'lost') filter.status = BorrowingStatus.LOST;

    if (query.search?.trim()) {
      const words = query.search.trim().split(/\s+/).slice(0, 3).map((w) => new RegExp(escapeRegex(w), 'i'));
      const whole = new RegExp(escapeRegex(query.search.trim()), 'i');
      const [books, members] = await Promise.all([
        this.books.find({ branch: campus, $or: [{ title: whole }, { author: whole }] }).select('_id').limit(200).lean(),
        this.members
          .find({ $and: words.map((rx) => ({ $or: [{ firstName: rx }, { lastName: rx }] })) })
          .select('_id')
          .limit(200)
          .lean(),
      ]);
      filter.$or = [{ book: { $in: books.map((b) => b._id) } }, { member: { $in: members.map((m) => m._id) } }];
    }

    // Books still out: the one due first comes first. History: newest first.
    const open = query.status === 'out' || query.status === 'overdue';
    const [data, total] = await Promise.all([
      this.loans
        .find(filter)
        .populate(this.loanPopulate)
        .sort(open ? { dueDate: 1, _id: 1 } : { borrowDate: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.loans.countDocuments(filter),
    ]);
    return { data, total, page, limit };
  }

  // ─── Public website ───────────────────────────────────────

  /**
   * The books a campus chose to show on the website. Only what a visitor
   * should see leaves here: no borrower, no shelf location, no staff names.
   */
  async publicBooks(query: PublicBooksDto) {
    const page = query.page || 1;
    const limit = query.limit || 12;
    const filter: FilterQuery<BookDocument> = { showOnWebsite: true, archived: { $ne: true } };

    if (query.campus?.trim()) {
      const campus = await this.branches.findOne({ slug: query.campus.trim().toLowerCase() }).select('_id').lean();
      if (!campus) return { data: [], total: 0, page, limit, categories: [] };
      filter.branch = campus._id;
    }

    const shelf = { ...filter };
    if (query.search?.trim()) {
      const rx = new RegExp(escapeRegex(query.search.trim()), 'i');
      filter.$or = [{ title: rx }, { author: rx }];
    }
    if (query.category?.trim()) {
      const named = await this.categories
        .find({ nameKey: query.category.trim().toLowerCase(), ...(filter.branch ? { branch: filter.branch } : {}) })
        .select('_id')
        .lean();
      filter.category = { $in: named.map((c) => c._id) };
    }

    const [rows, total, categoryIds] = await Promise.all([
      this.books
        .find(filter)
        .select('title author description coverImage category branch availableQuantity price publishedYear')
        .populate('category', 'name color')
        .populate('branch', 'name slug')
        .sort({ title: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.books.countDocuments(filter),
      this.books.distinct('category', shelf),
    ]);
    const categories = await this.categories
      .find({ _id: { $in: categoryIds.filter(Boolean) } })
      .select('name')
      .lean();

    return {
      data: rows.map((b: any) => ({
        id: String(b._id),
        title: b.title,
        author: b.author,
        description: b.description || null,
        coverImage: b.coverImage || null,
        category: b.category?.name || null,
        campus: b.branch ? { name: b.branch.name, slug: b.branch.slug } : null,
        available: b.availableQuantity > 0,
        price: typeof b.price === 'number' && b.price > 0 ? b.price : null,
        // For sale: the library set a price and a copy is on the shelf.
        orderable: b.availableQuantity > 0 && typeof b.price === 'number' && b.price > 0,
        copiesLeft: Math.min(b.availableQuantity, 10),
        publishedYear: b.publishedYear || null,
      })),
      total,
      page,
      limit,
      categories: [...new Set(categories.map((c) => c.name))].sort((a, b) => a.localeCompare(b)),
    };
  }
}
