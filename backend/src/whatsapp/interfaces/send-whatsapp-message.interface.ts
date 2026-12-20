export type WhatsAppMessageType = 'text' | 'template' | 'media';

export interface SendWhatsAppMessageParams {
  to: string;
  phoneNumberId?: string;
  type: WhatsAppMessageType;
  text?: string;
  templateName?: string;
  templateImageId?: string;
  callbackData?: string;
  templateParams?: Record<string, string>;
  templateLanguageCode?: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'document';
  caption?: string;
}
