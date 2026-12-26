import { PartialType } from '@nestjs/swagger';
import { CreateSoGiveawayDto } from './create-so-giveaway.dto';

export class UpdateSoGiveawayDto extends PartialType(CreateSoGiveawayDto) {}
