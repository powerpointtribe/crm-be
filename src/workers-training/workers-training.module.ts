import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CohortController } from './cohort.controller';
import { WorkerTraineeController } from './worker-trainee.controller';
import { CohortService } from './cohort.service';
import { WorkerTraineeService } from './worker-trainee.service';
import { Cohort, CohortSchema } from './schemas/cohort.schema';
import { WorkerTrainee, WorkerTraineeSchema } from './schemas/worker-trainee.schema';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { MembersModule } from '../members/members.module';
import { RolesModule } from '../roles/roles.module';
import { Branch, BranchSchema } from '../branches/schemas/branch.schema';
import { Group, GroupSchema } from '../groups/schemas/group.schema';
import { Member, MemberSchema } from '../members/schemas/member.schema';

@Module({
  imports: [
    RolesModule,
    MongooseModule.forFeature([
      { name: Cohort.name, schema: CohortSchema },
      { name: WorkerTrainee.name, schema: WorkerTraineeSchema },
      { name: Member.name, schema: MemberSchema },
      { name: Group.name, schema: GroupSchema },
      { name: Branch.name, schema: BranchSchema },
    ]),
    AuditLogsModule,
    MembersModule,
  ],
  controllers: [CohortController, WorkerTraineeController],
  providers: [CohortService, WorkerTraineeService],
  exports: [CohortService, WorkerTraineeService],
})
export class WorkersTrainingModule {}
