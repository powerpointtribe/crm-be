import { IsOptional, IsString } from 'class-validator';

export class PresignUploadDto {
  @IsOptional()
  @IsString()
  folder?: string;

  @IsOptional()
  @IsString()
  filename?: string;

  @IsOptional()
  @IsString()
  contentType?: string;

  @IsOptional()
  @IsString()
  exactKey?: string;
}
