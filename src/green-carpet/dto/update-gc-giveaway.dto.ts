import { PartialType } from '@nestjs/swagger';
import { CreateGcGiveawayDto } from './create-gc-giveaway.dto';

export class UpdateGcGiveawayDto extends PartialType(CreateGcGiveawayDto) {}
