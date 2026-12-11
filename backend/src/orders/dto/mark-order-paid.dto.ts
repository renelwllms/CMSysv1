import { IsEnum } from 'class-validator';

export enum OrderPaymentMethod {
  CASH = 'CASH',
  QRIS = 'QRIS',
  BANK_TRANSFER = 'BANK_TRANSFER',
}

export class MarkOrderPaidDto {
  @IsEnum(OrderPaymentMethod)
  paymentMethod: OrderPaymentMethod;
}
