import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { WorkforceRatingController } from './workforce-rating.controller';
import { WorkforceRatingService } from './workforce-rating.service';
import {
  WorkforceRating,
  WorkforceRatingSchema,
} from './schemas/workforce-rating.schema';
import { Member, MemberSchema } from '../members/schemas/member.schema';
import { Group, GroupSchema } from '../groups/schemas/group.schema';
import {
  ServiceAttendance,
  ServiceAttendanceSchema,
} from '../service-attendance/schemas/service-attendance.schema';
import { RolesModule } from '../roles/roles.module';
import { CommonModule } from '../common/common.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: WorkforceRating.name, schema: WorkforceRatingSchema },
      { name: Member.name, schema: MemberSchema },
      { name: Group.name, schema: GroupSchema },
      { name: ServiceAttendance.name, schema: ServiceAttendanceSchema },
    ]),
    RolesModule,
    CommonModule,
  ],
  controllers: [WorkforceRatingController],
  providers: [WorkforceRatingService],
  exports: [WorkforceRatingService],
})
export class WorkforceRatingModule {}
