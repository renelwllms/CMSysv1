import { IsString, IsNotEmpty, IsArray, ArrayNotEmpty, ValidateNested, IsOptional, IsEnum, IsDateString, IsInt, Min } from 'class-validator';
import { Type } from 'class-transformer';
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

export class CreateOrderDto {
  @IsString()
  @IsNotEmpty()
  customerName: string;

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
