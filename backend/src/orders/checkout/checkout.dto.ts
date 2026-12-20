import { PickType } from '@nestjs/mapped-types';
import { Type, Transform } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsInt, IsNumber, IsOptional,
  IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';
import { Language } from '@prisma/client';
import { OrderPaymentMethod } from '../dto/mark-order-paid.dto';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;

class CheckoutItemDto {
  @IsString() @MaxLength(80) menuItemId: string;
  @IsInt() @Min(1) @Max(99) quantity: number;
  @IsOptional() @IsString() @MaxLength(250) notes?: string;
  @IsOptional() @IsString() @MaxLength(80) sizeLabel?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @ArrayUnique()
  @IsString({ each: true }) @MaxLength(80, { each: true }) modifiers?: string[];
}

export class CheckoutDto {
  @IsUUID('4') submissionId: string;
  @IsString() @MinLength(1) @MaxLength(80) tableId: string;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(120) customerName: string;
  @IsOptional() @IsString() @MaxLength(35) customerPhone?: string;
  @IsOptional() @IsBoolean() consent?: boolean;
  @IsOptional() @IsEnum(Language) language?: Language;
  @IsOptional() @IsString() @MaxLength(400) notes?: string;
  @IsEnum(OrderPaymentMethod) paymentMethod: OrderPaymentMethod;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(99_999_999.99) expectedTotal: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(60)
  @ValidateNested({ each: true }) @Type(() => CheckoutItemDto) items: CheckoutItemDto[];
}

export class CheckoutQuoteDto extends PickType(CheckoutDto, ['paymentMethod', 'items'] as const) {}

export class CheckoutMethodDto {
  @IsEnum(OrderPaymentMethod) paymentMethod: OrderPaymentMethod;
}

export class CheckoutPayDto extends CheckoutMethodDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(99_999_999.99) amount: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(99_999_999.99) cashTendered?: number;
}

export class RejectProofDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(300) reason: string;
}

export class AssignProofDto {
  @IsString() @MaxLength(80) orderId: string;
}

export class CheckoutConfigDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() counterEnabled?: boolean;
  @IsOptional() @IsBoolean() qrisEnabled?: boolean;
  @IsOptional() @IsBoolean() transferEnabled?: boolean;
  @IsOptional() @IsBoolean() proofUploadsEnabled?: boolean;
  @IsOptional() @IsBoolean() orderMessagesEnabled?: boolean;
  @IsOptional() @IsBoolean() readyMessagesEnabled?: boolean;
  @IsOptional() @Matches(/^[a-z0-9_]{1,100}$/) templateReadyId?: string;
  @IsOptional() @Matches(/^[a-z0-9_]{1,100}$/) templateReadyEn?: string;
  @IsOptional() @IsBoolean() receiptMessagesEnabled?: boolean;
  @IsOptional() @IsBoolean() kitchenSound?: boolean;
  @IsOptional() @IsBoolean() cashierSound?: boolean;
  @IsOptional() @IsInt() @Min(5) @Max(1440) expiryMinutes?: number;
  @IsOptional() @IsInt() @Min(5) @Max(1440) reviewMinutes?: number;
  @IsOptional() @IsString() @MaxLength(200) counterId?: string;
  @IsOptional() @IsString() @MaxLength(200) counterEn?: string;
  @IsOptional() @IsString() @MaxLength(200) qrisId?: string;
  @IsOptional() @IsString() @MaxLength(200) qrisEn?: string;
  @IsOptional() @IsString() @MaxLength(200) transferId?: string;
  @IsOptional() @IsString() @MaxLength(200) transferEn?: string;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) receiptAccent?: string;
  @IsOptional() @IsString() @MaxLength(240) trayId?: string;
  @IsOptional() @IsString() @MaxLength(240) trayEn?: string;
  @IsOptional() @Matches(/^[a-z0-9_]{1,100}$/) templateCounterId?: string;
  @IsOptional() @Matches(/^[a-z0-9_]{1,100}$/) templateCounterEn?: string;
  @IsOptional() @Matches(/^[a-z0-9_]{1,100}$/) templateQrisId?: string;
  @IsOptional() @Matches(/^[a-z0-9_]{1,100}$/) templateQrisEn?: string;
  @IsOptional() @Matches(/^[a-z0-9_]{1,100}$/) templateTransferId?: string;
  @IsOptional() @Matches(/^[a-z0-9_]{1,100}$/) templateTransferEn?: string;
  @IsOptional() @Matches(/^[a-z0-9_]{1,100}$/) templateReceiptId?: string;
  @IsOptional() @Matches(/^[a-z0-9_]{1,100}$/) templateReceiptEn?: string;
  @IsOptional() @IsString() @MaxLength(120) receiptBusinessName?: string;
}
