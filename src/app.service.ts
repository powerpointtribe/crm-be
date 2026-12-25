import { Injectable } from '@nestjs/common';
import { DbBackupService } from './db-backup/db-backup.service';

@Injectable()
export class AppService {
  constructor(private readonly dbBackupService: DbBackupService) {}

  getHello(): object {
    return {
      message: 'Welcome to Church Management System API',
      version: '1.0.0',
      documentation: '/api/docs',
      status: 'active',
      timestamp: new Date().toISOString(),
    };
  }

  getHealth(): object {
    return {
      status: 'OK',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      memory: process.memoryUsage(),
      backup: this.dbBackupService.getLastBackupInfo(),
    };
  }
}
