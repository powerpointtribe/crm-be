import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { MongoClient, Document } from 'mongodb';
import { EmailProvider } from '../notifications/providers/email.provider';

@Injectable()
export class DbBackupService implements OnModuleInit {
  private readonly logger = new Logger(DbBackupService.name);
  private running = false;
  private lastBackupAt: Date | null = null;
  private lastBackupResult: 'success' | 'failed' | null = null;
  private lastBackupDetails: string | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly emailProvider: EmailProvider,
  ) {}

  async onModuleInit() {
    await this.loadLastBackupMeta().catch(() => {});
  }

  private async loadLastBackupMeta() {
    const targetUri = this.configService.get<string>('BACKUP_MONGODB_URI');
    if (!targetUri) return;

    const client = new MongoClient(targetUri, { serverSelectionTimeoutMS: 5000 });
    try {
      await client.connect();
      const dbName =
        this.configService.get<string>('PAID_DATABASE_NAME') ||
        this.configService.get<string>('DATABASE_NAME');
      const meta = await client
        .db(dbName)
        .collection('_backup_meta')
        .findOne({ _id: 'last_run' as any });
      if (meta) {
        this.lastBackupAt = meta.completedAt ? new Date(meta.completedAt) : null;
        this.lastBackupResult = meta.result ?? null;
        this.lastBackupDetails = meta.details ?? null;
      }
    } finally {
      await client.close().catch(() => {});
    }
  }

  private async saveBackupMeta(dst: MongoClient, dbName: string) {
    try {
      await dst.db(dbName).collection('_backup_meta').updateOne(
        { _id: 'last_run' as any },
        {
          $set: {
            completedAt: this.lastBackupAt,
            result: this.lastBackupResult,
            details: this.lastBackupDetails,
          },
        },
        { upsert: true },
      );
    } catch (e) {
      this.logger.warn(`Failed to save backup meta: ${e.message}`);
    }
  }

  getLastBackupInfo() {
    return {
      lastBackupAt: this.lastBackupAt?.toISOString() ?? null,
      lastBackupResult: this.lastBackupResult,
      lastBackupDetails: this.lastBackupDetails,
      isRunning: this.running,
      schedule: '0 2 */2 * *',
      enabled: !!this.configService.get<string>('BACKUP_MONGODB_URI'),
    };
  }

  @Cron('0 2 */2 * *')
  async handleBackup() {
    const targetUri = this.configService.get<string>('BACKUP_MONGODB_URI');
    if (!targetUri) return;

    if (this.running) {
      this.logger.warn('Backup already in progress, skipping');
      return;
    }

    this.running = true;
    this.logger.log('Starting database backup sync...');

    const sourceUri =
      this.configService.get<string>('PAID_MONGODB_URI') ||
      this.configService.get<string>('MONGODB_URI');
    const dbName = this.configService.get<string>('PAID_DATABASE_NAME') ||
      this.configService.get<string>('DATABASE_NAME');

    const src = new MongoClient(sourceUri as string, {
      serverSelectionTimeoutMS: 15000,
    });
    const dst = new MongoClient(targetUri as string, {
      serverSelectionTimeoutMS: 15000,
    });

    try {
      await src.connect();
      await dst.connect();
      this.logger.log('Connected to source and backup clusters');

      const srcDb = src.db(dbName);
      const dstDb = dst.db(dbName);
      const collections = await srcDb.listCollections().toArray();

      let totalDocs = 0;

      for (const colInfo of collections) {
        const name = colInfo.name;
        const srcCol = srcDb.collection(name);
        const dstCol = dstDb.collection(name);

        const count = await srcCol.countDocuments();
        if (count === 0) {
          try { await dstCol.drop(); } catch {}
          continue;
        }

        try { await dstCol.drop(); } catch {}

        const indexes = await srcCol.indexes();
        const customIndexes = indexes.filter((idx) => idx.name !== '_id_');
        if (customIndexes.length > 0) {
          try {
            await dstCol.createIndexes(
              customIndexes.map(({ key, ...opts }) => {
                const { v, ns, ...cleanOpts } = opts;
                return { key, ...cleanOpts };
              }),
            );
          } catch (e) {
            this.logger.warn(`Index creation failed for ${name}: ${e.message}`);
          }
        }

        let migrated = 0;
        const cursor = srcCol.find().batchSize(500);

        while (true) {
          const batch: Document[] = [];
          for (let i = 0; i < 500; i++) {
            const doc = await cursor.next();
            if (!doc) break;
            batch.push(doc);
          }
          if (batch.length === 0) break;

          await dstCol.insertMany(batch, { ordered: false });
          migrated += batch.length;
        }

        totalDocs += migrated;
      }

      const summary = `${collections.length} collections, ${totalDocs} docs`;
      this.logger.log(`Backup complete — ${summary}`);
      this.lastBackupAt = new Date();
      this.lastBackupResult = 'success';
      this.lastBackupDetails = summary;
      await this.saveBackupMeta(dst, dbName as string);
    } catch (err) {
      this.logger.error(`Backup failed: ${err.message}`, err.stack);
      this.lastBackupAt = new Date();
      this.lastBackupResult = 'failed';
      this.lastBackupDetails = err.message;
      await this.sendFailureNotification(err.message);
    } finally {
      this.running = false;
      await src.close().catch(() => {});
      await dst.close().catch(() => {});
    }
  }

  private async sendFailureNotification(errorMessage: string) {
    const adminEmail = this.configService.get<string>('SUPER_ADMIN_EMAIL');
    if (!adminEmail) return;

    const appName = this.configService.get<string>('APP_NAME', 'Church Management System');
    const timestamp = new Date().toLocaleString('en-NG', { timeZone: 'Africa/Lagos' });

    try {
      await this.emailProvider.sendEmail({
        to: adminEmail,
        subject: `[ALERT] Database Backup Failed — ${appName}`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #dc2626;">Database Backup Failed</h2>
            <p>The scheduled database backup sync failed at <strong>${timestamp}</strong>.</p>
            <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 16px; margin: 16px 0;">
              <p style="margin: 0; font-weight: 600; color: #991b1b;">Error Details:</p>
              <pre style="margin: 8px 0 0; white-space: pre-wrap; color: #7f1d1d;">${errorMessage}</pre>
            </div>
            <p>Please investigate and ensure backups are running correctly.</p>
            <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;" />
            <p style="color: #6b7280; font-size: 12px;">${appName} — Automated Backup Monitor</p>
          </div>
        `,
      });
      this.logger.log(`Backup failure notification sent to ${adminEmail}`);
    } catch (emailErr) {
      this.logger.error(`Failed to send backup failure notification: ${emailErr.message}`);
    }
  }
}
