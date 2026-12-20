import { IsBoolean, IsString, IsNotEmpty, IsArray, ArrayNotEmpty, ValidateNested, IsOptional, IsEnum, IsDateString, IsInt, Min, MaxLength, Matches } from 'class-validator';
import { OmitType } from '@nestjs/mapped-types';
import { Transform, Type } from 'class-transformer';
import { Language } from '@prisma/client';

class OrderItemDto {
  @IsString()
  @IsNotEmpty()
  menuItemId: string;

  @IsInt()
  @Min(1)
  quantity: number;

  @IsString()
  @IsOptional()
  notes?: string;

  @IsString()
  @IsOptional()
  sizeLabel?: string;
}

const trimContact = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;

export class CreateOrderDto {
  @Transform(trimContact)
  @IsString()
  @IsNotEmpty()
  customerName: string;

  @Transform(trimContact)
  @IsString()
  @IsNotEmpty()
  customerPhone: string;

  @IsEnum(Language)
  @IsNotEmpty()
  language: Language;

  @IsString()
  @IsOptional()
  tableId?: string;

  @IsString()
  @IsOptional()
  notes?: string;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items: OrderItemDto[];

  // For cake orders
  @IsOptional()
  @IsDateString()
  cakePickupDate?: string;

  @IsString()
  @IsOptional()
  cakeNotes?: string;
}

export const optionalPhonePattern = /^(?=(?:\D*\d){7,15}\D*$)\+?[0-9 ().-]+$/;
const optionalText = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

export class CreateWalkInDto extends OmitType(CreateOrderDto, ['customerName', 'customerPhone'] as const) {
  @IsOptional()
  @IsBoolean()
  consent?: boolean;

  @Transform(optionalText)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  customerName?: string;

  @Transform(optionalText)
  @IsOptional()
  @IsString()
  @Matches(optionalPhonePattern, { message: 'Enter a valid phone number or leave it blank' })
  customerPhone?: string;
}
