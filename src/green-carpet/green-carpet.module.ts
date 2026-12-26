import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { GcProduct, GcProductSchema } from './schemas/gc-product.schema';
import { GcWeeklyOrder, GcWeeklyOrderSchema } from './schemas/gc-weekly-order.schema';
import { GcOrderItem, GcOrderItemSchema } from './schemas/gc-order-item.schema';
import { GcSalesEntry, GcSalesEntrySchema } from './schemas/gc-sales-entry.schema';
import { GcCustomerOrder, GcCustomerOrderSchema } from './schemas/gc-customer-order.schema';
import { GcCustomer, GcCustomerSchema } from './schemas/gc-customer.schema';
import { GcDebt, GcDebtSchema } from './schemas/gc-debt.schema';
import { GcGiveaway, GcGiveawaySchema } from './schemas/gc-giveaway.schema';
import { GcExpense, GcExpenseSchema } from './schemas/gc-expense.schema';
import { GcProductController } from './gc-product.controller';
import { GcProductService } from './gc-product.service';
import { GcWeeklyOrderController } from './gc-weekly-order.controller';
import { GcWeeklyOrderService } from './gc-weekly-order.service';
import { GcCustomerOrderController } from './gc-customer-order.controller';
import { GcCustomerOrderService } from './gc-customer-order.service';
import { GcCustomerController } from './gc-customer.controller';
import { GcCustomerService } from './gc-customer.service';
import { GcDebtController } from './gc-debt.controller';
import { GcDebtService } from './gc-debt.service';
import { GcTrackingController } from './gc-tracking.controller';
import { GcTrackingService } from './gc-tracking.service';
import { GcDashboardController } from './gc-dashboard.controller';
import { GcDashboardService } from './gc-dashboard.service';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { CommonModule } from '../common/common.module';
import { RolesModule } from '../roles/roles.module';

@Module({
  imports: [
    RolesModule,
    MongooseModule.forFeature([
      { name: GcProduct.name, schema: GcProductSchema },
      { name: GcWeeklyOrder.name, schema: GcWeeklyOrderSchema },
      { name: GcOrderItem.name, schema: GcOrderItemSchema },
      { name: GcSalesEntry.name, schema: GcSalesEntrySchema },
      { name: GcCustomerOrder.name, schema: GcCustomerOrderSchema },
      { name: GcCustomer.name, schema: GcCustomerSchema },
      { name: GcDebt.name, schema: GcDebtSchema },
      { name: GcGiveaway.name, schema: GcGiveawaySchema },
      { name: GcExpense.name, schema: GcExpenseSchema },
    ]),
    AuditLogsModule,
    CommonModule,
  ],
  controllers: [
    GcProductController,
    GcWeeklyOrderController,
    GcCustomerOrderController,
    GcCustomerController,
    GcDebtController,
    GcTrackingController,
    GcDashboardController,
  ],
  providers: [
    GcProductService,
    GcWeeklyOrderService,
    GcCustomerOrderService,
    GcCustomerService,
    GcDebtService,
    GcTrackingService,
    GcDashboardService,
  ],
  exports: [
    GcProductService,
    GcWeeklyOrderService,
    GcCustomerOrderService,
    GcCustomerService,
    GcDebtService,
    GcTrackingService,
    GcDashboardService,
  ],
})
export class GreenCarpetModule {}
