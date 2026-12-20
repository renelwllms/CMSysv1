import { IsEnum, IsNumber, Max, Min, ValidateIf } from 'class-validator';

export enum OrderPaymentMethod {
  CASH = 'CASH',
  QRIS = 'QRIS',
  BANK_TRANSFER = 'BANK_TRANSFER',
}

export class MarkOrderPaidDto {
  @IsEnum(OrderPaymentMethod)
  paymentMethod: OrderPaymentMethod;

  @ValidateIf((_, value) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999.99)
  cashTendered?: number;
}
