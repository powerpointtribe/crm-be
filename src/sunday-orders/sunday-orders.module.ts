import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SoProduct, SoProductSchema } from './schemas/so-product.schema';
import { SoWeeklyOrder, SoWeeklyOrderSchema } from './schemas/so-weekly-order.schema';
import { SoOrderItem, SoOrderItemSchema } from './schemas/so-order-item.schema';
import { SoSalesEntry, SoSalesEntrySchema } from './schemas/so-sales-entry.schema';
import { SoCustomerOrder, SoCustomerOrderSchema } from './schemas/so-customer-order.schema';
import { SoCustomer, SoCustomerSchema } from './schemas/so-customer.schema';
import { SoDebt, SoDebtSchema } from './schemas/so-debt.schema';
import { SoGiveaway, SoGiveawaySchema } from './schemas/so-giveaway.schema';
import { SoExpense, SoExpenseSchema } from './schemas/so-expense.schema';
import { SoProductController } from './so-product.controller';
import { SoProductService } from './so-product.service';
import { SoWeeklyOrderController } from './so-weekly-order.controller';
import { SoWeeklyOrderService } from './so-weekly-order.service';
import { SoCustomerOrderController } from './so-customer-order.controller';
import { SoCustomerOrderService } from './so-customer-order.service';
import { SoCustomerController } from './so-customer.controller';
import { SoCustomerService } from './so-customer.service';
import { SoDebtController } from './so-debt.controller';
import { SoDebtService } from './so-debt.service';
import { SoTrackingController } from './so-tracking.controller';
import { SoTrackingService } from './so-tracking.service';
import { SoDashboardController } from './so-dashboard.controller';
import { SoDashboardService } from './so-dashboard.service';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { CommonModule } from '../common/common.module';
import { RolesModule } from '../roles/roles.module';

@Module({
  imports: [
    RolesModule,
    MongooseModule.forFeature([
      { name: SoProduct.name, schema: SoProductSchema },
      { name: SoWeeklyOrder.name, schema: SoWeeklyOrderSchema },
      { name: SoOrderItem.name, schema: SoOrderItemSchema },
      { name: SoSalesEntry.name, schema: SoSalesEntrySchema },
      { name: SoCustomerOrder.name, schema: SoCustomerOrderSchema },
      { name: SoCustomer.name, schema: SoCustomerSchema },
      { name: SoDebt.name, schema: SoDebtSchema },
      { name: SoGiveaway.name, schema: SoGiveawaySchema },
      { name: SoExpense.name, schema: SoExpenseSchema },
    ]),
    AuditLogsModule,
    CommonModule,
  ],
  controllers: [
    SoProductController,
    SoWeeklyOrderController,
    SoCustomerOrderController,
    SoCustomerController,
    SoDebtController,
    SoTrackingController,
    SoDashboardController,
  ],
  providers: [
    SoProductService,
    SoWeeklyOrderService,
    SoCustomerOrderService,
    SoCustomerService,
    SoDebtService,
    SoTrackingService,
    SoDashboardService,
  ],
  exports: [
    SoProductService,
    SoWeeklyOrderService,
    SoCustomerOrderService,
    SoCustomerService,
    SoDebtService,
    SoTrackingService,
    SoDashboardService,
  ],
})
export class SundayOrdersModule {}
