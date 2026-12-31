import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { Branch, BranchSchema } from '../branches/schemas/branch.schema';
import { Member, MemberSchema } from '../members/schemas/member.schema';
import { RolesModule } from '../roles/roles.module';
import { LibraryController, LibraryPublicController } from './library.controller';
import { LibraryService } from './library.service';
import { BookCategory, BookCategorySchema } from './schemas/book-category.schema';
import { Book, BookSchema } from './schemas/book.schema';
import { Borrowing, BorrowingSchema } from './schemas/borrowing.schema';

@Module({
  imports: [
    RolesModule,
    AuditLogsModule,
    MongooseModule.forFeature([
      { name: Book.name, schema: BookSchema },
      { name: BookCategory.name, schema: BookCategorySchema },
      { name: Borrowing.name, schema: BorrowingSchema },
      { name: Member.name, schema: MemberSchema },
      { name: Branch.name, schema: BranchSchema },
    ]),
  ],
  controllers: [LibraryController, LibraryPublicController],
  providers: [LibraryService],
  exports: [LibraryService],
})
export class LibraryModule {}
