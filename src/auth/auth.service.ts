import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { MembersService } from '../members/members.service';
import { AccessControlService } from '../common/services/access-control.service';
import { UserPermissionsService } from '../roles/services/user-permissions.service';
import { getPermissionsForMembershipStatus } from '../roles/constants/membership-permissions.constant';
import { EmailProvider } from '../notifications/providers/email.provider';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { Member, MemberDocument } from '../members/schemas/member.schema';
import { CreateMemberDto } from '../members/dto/create-member.dto';
import { MembershipStatus } from '../common/enums/member-status.enum';
import { UserRole } from '../common/enums/user-roles.enums';
import { AccountType } from '../common/enums/account-type.enum';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { UserInvitation, UserInvitationDocument, InvitationStatus } from '../user-invitations/schemas/user-invitation.schema';
import { generateDefaultPassword } from '../common/utils/password-generator';

const GIS_PREVIEW_PURPOSE = 'gis-preview';

/**
 * Who may open the GIS preview, and the sample account each one becomes there.
 * Keyed by the SHA-256 of the tester's sign-in email so no staff addresses sit in the code.
 */
const GIS_PREVIEW_TESTERS: Record<string, string> = {
  '10d1d8f12f1873fbed70e63fe8bcfea2a9ac1f50c253d1bcf0c8e2e5c16bfe29': 'gis.superadmin@test.local',
  ed312d058267bcabda123e0e4e8a62e92395691bd40b4022c1fbcddbafb028fd: 'gis.gia-lead@test.local',
  aabdb8f6ac9475713263aad59e82de956b750c2de397024c0d76d03b40215262: 'gis.hobz-lead@test.local',
  a9a9dc4afd72990b1705beb05a3d64ef998bffd026c21717461e7fc2ca514f77: 'gis.admin@test.local',
  '7f5a72b30115268a15d8c045ab93b2e5e1adf21b68be0aa9c9c2733939772c80': 'gis.dir-discipleship@test.local',
  a1cf6a088d6dc37fb0c6e4d9c3a069cde90214e1dd516dccce6376478211f5e4: 'gis.dir-missions@test.local',
  '3617b1d29300d542cfa5c4970e172df049f703df6657f73622344c2446cde7c8': 'gis.district-pastor@test.local',
};

function gisTesterKey(email?: string) {
  return email ? createHash('sha256').update(email.trim().toLowerCase()).digest('hex') : null;
}

/** True only on the server that runs against the GIS sample database. */
function isGisPreviewServer() {
  return process.env.GIS_PREVIEW === 'true' || process.env.DATABASE_NAME === 'gis_test_data';
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private membersService: MembersService,
    private jwtService: JwtService,
    private accessControlService: AccessControlService,
    private userPermissionsService: UserPermissionsService,
    private emailProvider: EmailProvider,
    @InjectModel(UserInvitation.name)
    private invitationModel: Model<UserInvitationDocument>,
  ) {}

  async login(loginDto: LoginDto) {
    // The preview server has no password sign-in: testers come in from the live CRM with a ticket.
    if (isGisPreviewServer()) {
      throw new UnauthorizedException(
        'Password sign-in is turned off for the preview. Open it from the CRM dashboard.',
      );
    }

    const { email, password } = loginDto;

    // Find member by email (replaces user lookup)
    const member: MemberDocument | null =
      await this.membersService.findByEmail(email);
    if (!member) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // Check if member has a password set
    if (!member.password) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // Verify password
    const isPasswordValid = await bcrypt.compare(password, member.password);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // Check if account is active
    if (!member.isActive) {
      throw new UnauthorizedException('Account is deactivated');
    }

    // Check for valid invitation (PENDING or ACCEPTED) - required for platform access
    const invitation = await this.invitationModel.findOne({
      member: member._id,
      status: { $in: [InvitationStatus.PENDING, InvitationStatus.ACCEPTED] },
    });

    if (!invitation) {
      throw new UnauthorizedException({
        message: 'Access denied. You need an invitation to access this platform.',
        errorCode: 'INVITATION_REQUIRED',
      });
    }

    // Check if PENDING invitation has expired
    if (invitation.status === InvitationStatus.PENDING && new Date() > invitation.expiresAt) {
      invitation.status = InvitationStatus.EXPIRED;
      await invitation.save();
      throw new UnauthorizedException({
        message: 'Your invitation has expired. Please contact an administrator.',
        errorCode: 'INVITATION_EXPIRED',
      });
    }

    // Use the found invitation for the rest of the flow
    const pendingInvitation = invitation.status === InvitationStatus.PENDING ? invitation : null;

    let isFirstLogin = false;
    let requirePasswordChange = false;

    if (pendingInvitation) {
      // Mark invitation as accepted
      pendingInvitation.status = InvitationStatus.ACCEPTED;
      pendingInvitation.acceptedAt = new Date();
      await pendingInvitation.save();

      // Assign the role from the invitation to the member if not already assigned
      if (!member.role || member.role.toString() !== pendingInvitation.role.toString()) {
        member.role = pendingInvitation.role;
        await member.save();
      }

      isFirstLogin = true;
      requirePasswordChange = true;
    }

    // Check persistent mustChangePassword flag (survives across logins)
    if (member.mustChangePassword) {
      requirePasswordChange = true;
    }

    return this.issueSession(member, isFirstLogin, requirePasswordChange);
  }

  /** Builds the signed-in session (token, permissions, profile) for a member who has already been verified. */
  private async issueSession(
    member: MemberDocument,
    isFirstLogin: boolean,
    requirePasswordChange: boolean,
  ) {
    // Update last login
    await this.membersService.updateLastLogin(member._id.toString());

    // Get permissions for this member using permissions system
    let permissions: string[] = [];
    let accessibleModules: string[] = [];
    let roleInfo: { id: string; name: string; displayName: string; level: number } | null = null;

    if (member.role) {
      const userPermissions = await this.userPermissionsService.getUserPermissions(
        member.role,
      );
      permissions = userPermissions.permissions;
      accessibleModules = Object.keys(userPermissions.permissionsGrouped);
      roleInfo = userPermissions.role;
    } else {
      // If no role assigned, use legacy access control service
      accessibleModules =
        this.accessControlService.getAccessibleModules(member) as any;
      // Convert module names to basic view permissions for backward compatibility
      permissions = accessibleModules.map((module) => `${module}:view`);
    }

    // Merge permissions from additional roles
    if (member.additionalRoles?.length > 0) {
      for (const addRole of member.additionalRoles) {
        try {
          const addRoleId = (addRole as any)._id || addRole;
          const addPerms = await this.userPermissionsService.getUserPermissions(addRoleId);
          permissions.push(...addPerms.permissions);
          // Merge accessible modules from additional roles
          const addModules = Object.keys(addPerms.permissionsGrouped);
          accessibleModules.push(...addModules);
        } catch {
          // Skip inactive/deleted roles
        }
      }
      permissions = [...new Set(permissions)];
      accessibleModules = [...new Set(accessibleModules)];
    }

    // What the member's status grants (every LXL, for instance), exactly as the
    // permission guard grants it, so the app shows what the API will allow.
    ({ permissions, accessibleModules } = withMembershipPermissions(
      member.membershipStatus,
      permissions,
      accessibleModules,
    ));

    // Create JWT payload - minimal for smaller token size
    // Only sub (user ID) and role ID needed - permissions looked up from DB
    const payload = {
      sub: member._id,
      role: member.role?._id || member.role, // Extract just the ID, not the populated object
    };

    const access_token = this.jwtService.sign(payload);

    return {
      access_token,
      isFirstLogin,
      requirePasswordChange,
      member: {
        id: member._id,
        email: member.email,
        firstName: member.firstName,
        lastName: member.lastName,
        phone: member.phone,
        systemRoles: member.systemRoles,
        unitType: member.unitType,
        membershipStatus: member.membershipStatus,
        district: member.district,
        unit: member.unit,
        role: roleInfo,
        permissions,
        accessibleModules,
        accountType: (member as any).accountType || AccountType.MEMBER,
        lastVisitedRoute: member.lastVisitedRoute || null,
      },
    };
  }

  // ─── GIS preview (test environment) sign-in ──────────────────────────
  //
  // Testers switch from the live CRM into the GIS preview without typing a
  // password. The live server gives a signed-in tester a one-minute ticket;
  // the preview server (same code, same JWT secret, its own test database)
  // swaps that ticket for a session as the tester's sample account.

  /** Live server: a short-lived ticket for a signed-in tester. */
  issueGisPreviewTicket(member: { email?: string }) {
    const tester = gisTesterKey(member?.email);
    if (!tester || !GIS_PREVIEW_TESTERS[tester]) {
      throw new ForbiddenException('The GIS preview is not open to this account.');
    }
    return {
      ticket: this.jwtService.sign(
        { purpose: GIS_PREVIEW_PURPOSE, tester },
        { expiresIn: '60s' },
      ),
    };
  }

  /** Preview server only: swap a ticket for a session as the tester's sample account. */
  async exchangeGisPreviewTicket(ticket: string) {
    if (!isGisPreviewServer()) {
      throw new NotFoundException();
    }
    let payload: { purpose?: string; tester?: string };
    try {
      payload = this.jwtService.verify(ticket);
    } catch {
      throw new UnauthorizedException('This preview link has expired. Please try again.');
    }
    const testEmail =
      payload?.purpose === GIS_PREVIEW_PURPOSE && typeof payload.tester === 'string'
        ? GIS_PREVIEW_TESTERS[payload.tester]
        : undefined;
    if (!testEmail) {
      throw new UnauthorizedException('This preview link is not valid.');
    }
    const member = await this.membersService.findByEmail(testEmail);
    if (!member || !member.isActive) {
      throw new UnauthorizedException('The preview account is not available.');
    }
    return this.issueSession(member, false, false);
  }

  async register(registerDto: CreateMemberDto) {
    // Check if email is already registered
    const existingMember = await this.membersService.findByEmail(
      registerDto.email,
    );
    if (existingMember) {
      throw new ConflictException('Email already registered');
    }

    // Generate secure default password if not provided
    // User will be required to change password on first login
    const defaultPassword = generateDefaultPassword();
    const hashedPassword = await bcrypt.hash(
      registerDto.password || defaultPassword,
      10,
    );

    if (!registerDto.password) {
      this.logger.log(
        `Generated default password for ${registerDto.email} (password not logged for security)`,
      );
      // TODO: Send password to user via email
    }

    // Create new member with authentication capabilities
    const memberData = {
      ...registerDto,
      password: hashedPassword,
      // Set default values for new members
      systemRoles: ['member'], // Default role
      isActive: true,
    };

    const member = await this.membersService.create(memberData);

    // Get accessible modules for new member
    const accessibleModules =
      this.accessControlService.getAccessibleModules(member);

    // Create JWT payload - minimal for smaller token size
    const payload = {
      sub: member._id,
      role: member.role?._id || member.role,
    };

    const access_token = this.jwtService.sign(payload);

    return {
      access_token,
      member: {
        id: member._id,
        email: member.email,
        firstName: member.firstName,
        lastName: member.lastName,
        phone: member.phone,
        systemRoles: member.systemRoles,
        membershipStatus: member.membershipStatus,
        accessibleModules,
      },
    };
  }

  /**
   * Get current member's profile with access control context
   */
  async getProfile(memberId: string) {
    const member = await this.membersService.findById(memberId);
    if (!member) {
      throw new UnauthorizedException('Member not found');
    }

    let permissions: string[] = [];
    let accessibleModules: string[] = [];
    let roleInfo: { id: string; name: string; displayName: string; level: number } | null = null;

    if (member.role) {
      const userPermissions = await this.userPermissionsService.getUserPermissions(
        member.role,
      );
      permissions = userPermissions.permissions;
      accessibleModules = Object.keys(userPermissions.permissionsGrouped);
      roleInfo = userPermissions.role;
    } else {
      // If no role assigned, use legacy access control service
      accessibleModules =
        this.accessControlService.getAccessibleModules(member) as any;
      // Convert module names to basic view permissions for backward compatibility
      permissions = accessibleModules.map((module) => `${module}:view`);
    }

    // Merge permissions from additional roles
    if (member.additionalRoles?.length > 0) {
      for (const addRole of member.additionalRoles) {
        try {
          const addPerms =
            await this.userPermissionsService.getUserPermissions(addRole);
          permissions.push(...addPerms.permissions);
          const addModules = Object.keys(addPerms.permissionsGrouped);
          accessibleModules.push(...addModules);
        } catch {
          // Skip inactive/deleted roles
        }
      }
      permissions = [...new Set(permissions)];
      accessibleModules = [...new Set(accessibleModules)];
    }

    // What the member's status grants (every LXL, for instance), exactly as the
    // permission guard grants it, so the app shows what the API will allow.
    ({ permissions, accessibleModules } = withMembershipPermissions(
      member.membershipStatus,
      permissions,
      accessibleModules,
    ));

    return {
      ...member.toObject(),
      role: roleInfo,
      permissions,
      accessibleModules,
    };
  }

  async saveLastRoute(memberId: string, route: string) {
    await this.membersService.saveLastVisitedRoute(memberId, route);
  }

  /**
   * Update member's access-related fields (roles, unit, etc.)
   */
  async updateMemberAccess(
    memberId: string,
    updateData: {
      systemRoles?: string[];
      unitType?: string;
      unit?: string;
      district?: string;
    },
  ) {
    const member = await this.membersService.updateAccessFields(
      memberId,
      updateData,
    );

    // Refresh accessible modules after update
    const accessibleModules =
      this.accessControlService.getAccessibleModules(member);

    return {
      ...member.toObject(),
      accessibleModules,
    };
  }

  /**
   * Validate member has access to specific module
   */
  async validateModuleAccess(
    memberId: string,
    module: string,
  ): Promise<boolean> {
    const member = await this.membersService.findById(memberId);
    if (!member) {
      return false;
    }

    return this.accessControlService.canAccessModule(member, module as any);
  }

  /**
   * Get member's permissions summary
   */
  async getPermissionsSummary(memberId: string) {
    const member = await this.membersService.findById(memberId);
    if (!member) {
      throw new UnauthorizedException('Member not found');
    }

    let permissions: string[] = [];
    let accessibleModules: string[] = [];
    let roleInfo: { id: string; name: string; displayName: string; level: number } | null = null;

    if (member.role) {
      const userPermissions = await this.userPermissionsService.getUserPermissions(
        member.role,
      );
      permissions = userPermissions.permissions;
      accessibleModules = Object.keys(userPermissions.permissionsGrouped);
      roleInfo = userPermissions.role;
    } else {
      accessibleModules =
        this.accessControlService.getAccessibleModules(member) as any;
      permissions = accessibleModules.map((module) => `${module}:view`);
    }

    // Merge permissions from additional roles
    if (member.additionalRoles?.length > 0) {
      for (const addRole of member.additionalRoles) {
        try {
          const addPerms =
            await this.userPermissionsService.getUserPermissions(addRole);
          permissions.push(...addPerms.permissions);
          const addModules = Object.keys(addPerms.permissionsGrouped);
          accessibleModules.push(...addModules);
        } catch {
          // Skip inactive/deleted roles
        }
      }
      permissions = [...new Set(permissions)];
      accessibleModules = [...new Set(accessibleModules)];
    }

    // What the member's status grants (every LXL, for instance), exactly as the
    // permission guard grants it, so the app shows what the API will allow.
    ({ permissions, accessibleModules } = withMembershipPermissions(
      member.membershipStatus,
      permissions,
      accessibleModules,
    ));

    // Determine if member is a leader based on membershipStatus
    const leaderStatuses = [MembershipStatus.PASTOR, MembershipStatus.SENIOR_PASTOR, MembershipStatus.DIRECTOR];
    const isLeader = leaderStatuses.includes(member.membershipStatus) ||
      member.systemRoles?.includes(UserRole.ADMIN) ||
      member.systemRoles?.includes(UserRole.SUPER_ADMIN);

    return {
      memberId: member._id,
      name: `${member.firstName} ${member.lastName}`,
      systemRoles: member.systemRoles,
      unitType: member.unitType,
      membershipStatus: member.membershipStatus,
      role: roleInfo,
      permissions,
      accessibleModules,
      isLeader,
      accountType: (member as any).accountType || AccountType.MEMBER,
    };
  }

  // PASSWORD RESET METHODS

  /**
   * Generate a secure random reset token
   */
  private generateResetToken(): string {
    const crypto = require('crypto');
    return crypto.randomBytes(32).toString('hex');
  }

  /**
   * Generate password reset email HTML with reset link
   */
  private generatePasswordResetEmailHtml(firstName: string, resetLink: string): string {
    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Password Reset</title>
      </head>
      <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
          <h1 style="color: white; margin: 0; font-size: 24px;">Password Reset Request</h1>
        </div>
        <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
          <p style="font-size: 16px;">Hello <strong>${firstName}</strong>,</p>
          <p style="font-size: 16px;">We received a request to reset your password. Click the button below to create a new password:</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${resetLink}" style="display: inline-block; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; text-decoration: none; padding: 14px 32px; border-radius: 8px; font-size: 16px; font-weight: bold;">Reset Password</a>
          </div>
          <p style="font-size: 14px; color: #666;">Or copy and paste this link in your browser:</p>
          <p style="font-size: 12px; color: #667eea; word-break: break-all; background: #f8f9fa; padding: 10px; border-radius: 4px;">${resetLink}</p>
          <p style="font-size: 14px; color: #666; margin-top: 20px;">This link will expire in <strong>15 minutes</strong>.</p>
          <p style="font-size: 14px; color: #666;">If you did not request a password reset, please ignore this email or contact support if you have concerns.</p>
          <hr style="border: none; border-top: 1px solid #e0e0e0; margin: 25px 0;">
          <p style="font-size: 12px; color: #999; text-align: center;">
            This is an automated message from the Church Management System.<br>
            Please do not reply to this email.
          </p>
        </div>
      </body>
      </html>
    `;
  }

  async forgotPassword(forgotPasswordDto: ForgotPasswordDto) {
    try {
      const { email } = forgotPasswordDto;

      // Check if member exists
      const member = await this.membersService.findByEmail(email);
      if (!member) {
        // Don't reveal if email exists or not for security
        return {
          message: 'If the email exists, a password reset link has been sent.',
        };
      }

      // Generate secure reset token
      const resetToken = this.generateResetToken();

      // Store token in database (reusing the OTP fields)
      await this.membersService.setPasswordResetOtp(email, resetToken);

      // Build reset link
      const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
      const resetLink = `${frontendUrl}/reset-password?token=${resetToken}`;

      // Send password reset email
      try {
        await this.emailProvider.sendEmail({
          to: email,
          subject: 'Reset Your Password - Church Management System',
          html: this.generatePasswordResetEmailHtml(member.firstName, resetLink),
        });
        this.logger.log(`Password reset link email sent to ${email}`);
      } catch (emailError) {
        this.logger.error(`Failed to send password reset email to ${email}:`, emailError);
        // Don't throw - we still want to return success for security reasons
      }

      return {
        message: 'If the email exists, a password reset link has been sent.',
        // For development purposes only, include the reset link
        ...(process.env.NODE_ENV !== 'production' && { resetLink }),
      };
    } catch (error) {
      this.logger.error('Error in forgotPassword:', error);
      throw new BadRequestException('Failed to process password reset request');
    }
  }

  async verifyOtp(verifyOtpDto: VerifyOtpDto) {
    const { email, otp } = verifyOtpDto;

    const isValid = await this.membersService.verifyPasswordResetOtp(
      email,
      otp,
    );

    if (!isValid) {
      throw new UnauthorizedException('Invalid or expired OTP');
    }

    return {
      message: 'OTP verified successfully. You can now reset your password.',
      verified: true,
    };
  }

  async resetPassword(resetPasswordDto: ResetPasswordDto) {
    const { token, newPassword } = resetPasswordDto;

    try {
      await this.membersService.resetPasswordWithToken(token, newPassword);

      return {
        message:
          'Password reset successfully. You can now login with your new password.',
      };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      throw new BadRequestException('Failed to reset password');
    }
  }

  /**
   * Verify reset token validity
   */
  async verifyResetToken(token: string) {
    const result = await this.membersService.verifyResetToken(token);

    if (!result.valid) {
      throw new BadRequestException('Invalid or expired reset link');
    }

    return {
      valid: true,
      email: result.email,
    };
  }

  /**
   * Change password for authenticated member
   * Used for first login password change or regular password updates
   */
  async changePassword(
    memberId: string,
    changePasswordDto: ChangePasswordDto,
  ) {
    const { currentPassword, newPassword } = changePasswordDto;

    // Get member
    const member = await this.membersService.findById(memberId);
    if (!member) {
      throw new NotFoundException('Member not found');
    }

    // Verify current password
    const isPasswordValid = await bcrypt.compare(
      currentPassword,
      member.password,
    );
    if (!isPasswordValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(newPassword, 10);

    // Update password and clear mustChangePassword flag
    member.password = hashedPassword;
    member.mustChangePassword = false;
    await member.save();

    return {
      message: 'Password changed successfully',
    };
  }
}

/** Adds the permissions (and their modules) that come with a membership status. */
export function withMembershipPermissions(
  membershipStatus: string | undefined,
  permissions: string[],
  accessibleModules: string[],
) {
  const granted = getPermissionsForMembershipStatus(membershipStatus ?? '');
  return {
    permissions: [...new Set([...permissions, ...granted])],
    accessibleModules: [
      ...new Set([...accessibleModules, ...granted.map((p) => p.split(':')[0])]),
    ],
  };
}
