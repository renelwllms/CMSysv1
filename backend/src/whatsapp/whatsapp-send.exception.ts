import { BadRequestException } from '@nestjs/common';

export class WhatsAppSendException extends BadRequestException {
  constructor(message: string, readonly uncertain = false, readonly retryable = false) {
    super(message);
  }
}
