import { Module } from '@nestjs/common';
import { DbBackupService } from './db-backup.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [NotificationsModule],
  providers: [DbBackupService],
  exports: [DbBackupService],
})
export class DbBackupModule {}
