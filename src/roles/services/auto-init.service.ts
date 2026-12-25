import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { RolesSeederService } from './roles-seeder.service';
import { RolesService } from './roles.service';
import { EndpointDiscoveryService } from './endpoint-discovery.service';
import { MembersService } from '../../members/members.service';
import {
  UserInvitation,
  UserInvitationDocument,
  InvitationStatus,
} from '../../user-invitations/schemas/user-invitation.schema';
import { Branch, BranchDocument } from '../../branches/schemas/branch.schema';
import * as bcrypt from 'bcryptjs';

@Injectable()
export class AutoInitService implements OnModuleInit {
  private readonly logger = new Logger(AutoInitService.name);
  private initializationInProgress = false;

  constructor(
    private readonly rolesSeederService: RolesSeederService,
    private readonly rolesService: RolesService,
    private readonly endpointDiscoveryService: EndpointDiscoveryService,
    private readonly membersService: MembersService,
    private readonly configService: ConfigService,
    @InjectModel(UserInvitation.name)
    private readonly invitationModel: Model<UserInvitationDocument>,
    @InjectModel(Branch.name)
    private readonly branchModel: Model<BranchDocument>,
  ) {}

  async onModuleInit() {
    const autoInit = this.configService.get<string>(
      'AUTO_INIT_SUPER_ADMIN',
      'true',
    );

    if (autoInit !== 'true') {
      this.logger.log('Auto-initialization is disabled');
      return;
    }

    if (this.initializationInProgress) {
      return;
    }

    this.initializationInProgress = true;
    setImmediate(() => {
      this.initializeIfNeeded()
        .catch((error) => {
          this.logger.error('Auto-initialization failed:', error.message);
        })
        .finally(() => {
          this.initializationInProgress = false;
        });
    });
  }

  /** Full idempotent bootstrap. Also called directly by `npm run seed:admin`. */
  async initializeIfNeeded(): Promise<void> {
    try {
      const stats = await this.rolesSeederService.getStats();
      const isFirstRun =
        stats.permissions.total === 0 || stats.roles.total === 0;

      if (isFirstRun) {
        this.logger.log('First run detected — full seed');
        await this.rolesSeederService.seedPermissions();
        await this.rolesSeederService.seedRoles();
      }

      // Lightweight: register permissions for any newly added endpoints
      const report =
        await this.endpointDiscoveryService.discoverAndRegisterPermissions();
      if (report.newPermissionsCreated > 0) {
        this.logger.log(
          `Registered ${report.newPermissionsCreated} new permissions`,
        );
        // New permissions exist — update system roles so they pick them up
        await this.rolesSeederService.seedRoles();
      }

      // Keep Super Admin in sync with all permissions
      await this.endpointDiscoveryService.updateSuperAdminPermissions();

      await this.ensureSuperAdmin();

      this.logger.log(
        `Init done — Permissions: ${(await this.rolesSeederService.getStats()).permissions.total}, ` +
          `Roles: ${(await this.rolesSeederService.getStats()).roles.total}`,
      );
    } catch (error) {
      this.logger.error('Initialization failed:', error.message);
      throw error;
    }
  }

  private async ensureSuperAdmin(): Promise<void> {
    try {
      const adminEmail = this.configService.get<string>(
        'SUPER_ADMIN_EMAIL',
        'admin@church.com',
      );
      const adminPassword = this.configService.get<string>(
        'SUPER_ADMIN_PASSWORD',
      );

      let adminUser = await this.membersService.findByEmail(adminEmail);

      // Only create on first run
      if (!adminUser && adminPassword) {
        let defaultBranch = await this.branchModel.findOne({ isActive: true });

        if (!defaultBranch) {
          defaultBranch = await this.branchModel.create({
            name: 'Anthony',
            slug: 'anthony',
            description: 'Main PPT campus',
            address: {
              street: '300 ikorodu Rood, anthony Bus stop',
              city: 'Lagos',
              state: 'Lagos',
              country: 'Nigeria',
            },
            isActive: true,
            isMainBranch: true,
          });
        }

        const hashedPassword = await bcrypt.hash(adminPassword, 10);
        adminUser = await this.membersService.create({
          email: adminEmail,
          password: hashedPassword,
          firstName: this.configService.get<string>(
            'SUPER_ADMIN_FIRST_NAME',
            'Super',
          ),
          lastName: this.configService.get<string>(
            'SUPER_ADMIN_LAST_NAME',
            'Admin',
          ),
          phone: '0000000000',
          dateOfBirth: '1990-01-01',
          gender: 'male',
          address: { state: 'Lagos' },
          branch: defaultBranch._id,
          isActive: true,
          accountType: 'operational',
        } as any);
        this.logger.log(`Created super admin member: ${adminEmail}`);
      }

      if (!adminUser) {
        return;
      }

      const superAdminRole = await this.rolesService.findBySlug('super-admin');
      if (!superAdminRole) {
        this.logger.error('Super admin role not found');
        return;
      }

      const roleId = (superAdminRole as any)._id;

      if (adminUser.role?.toString() !== roleId.toString()) {
        await this.membersService.update(adminUser._id.toString(), {
          role: roleId,
        } as any);
        this.logger.log(`Super admin role assigned to ${adminEmail}`);
      }

      const existingInvitation = await this.invitationModel.findOne({
        member: adminUser._id,
        status: { $in: [InvitationStatus.PENDING, InvitationStatus.ACCEPTED] },
      });

      if (!existingInvitation) {
        const defaultBranch = await this.branchModel.findOne({
          isActive: true,
        });

        await this.invitationModel.create({
          member: adminUser._id,
          role: roleId,
          branch: defaultBranch?._id,
          temporaryPassword: 'N/A',
          status: InvitationStatus.ACCEPTED,
          invitedBy: adminUser._id,
          expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
          acceptedAt: new Date(),
          emailSent: true,
        });
        this.logger.log(`Created accepted invitation for ${adminEmail}`);
      }
    } catch (error) {
      this.logger.error('Failed to ensure super admin:', error.message);
    }
  }
}
