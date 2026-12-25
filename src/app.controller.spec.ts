import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DbBackupService } from './db-backup/db-backup.service';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        { provide: DbBackupService, useValue: {} },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('root', () => {
    it('should return API status info', () => {
      const result = appController.getHello();
      expect(result).toMatchObject({
        status: 'active',
        message: expect.stringContaining('Welcome'),
      });
    });
  });
});
