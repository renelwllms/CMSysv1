import {
  IsString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  Min,
  IsBoolean,
  IsArray,
  ArrayMaxSize,
  ArrayUnique,
  MaxLength,
  Max,
  ValidateNested,
  ValidateIf,
} from 'class-validator';
import { Type, Transform, plainToInstance } from 'class-transformer';

class MenuSizeDto {
  @IsString()
  @IsNotEmpty()
  label: string; // e.g., Small, Medium, Large

  @IsNumber()
  @Type(() => Number)
  @Min(0)
  price: number;
}

class MenuModifierDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @IsNotEmpty() @MaxLength(80)
  label: string;

  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(99_999_999.99)
  price: number;
}

const normalizeCategory = (value: unknown) => {
  if (value === null || value === undefined) return value;
  const raw = String(value).trim();
  if (!raw) return raw;
  return raw.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase();
};

export class CreateMenuItemDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsOptional()
  nameId?: string; // Indonesian name

  @IsString()
  @IsOptional()
  description?: string;

  @IsString()
  @IsOptional()
  descriptionId?: string; // Indonesian description

  @Transform(({ value }) => {
    if (value === '' || value === null || value === undefined) return undefined;
    const num = Number(value);
    return Number.isNaN(num) ? value : num;
  })
  @ValidateIf(o => !o.sizes || o.sizes.length === 0)
  @IsNumber()
  @Min(0)
  price?: number;

  @Transform(({ value }) => normalizeCategory(value))
  @IsString()
  @IsNotEmpty()
  category: string;

  @IsNumber()
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  stockQty?: number; // For cabinet food

  @IsBoolean()
  @IsOptional()
  @Type(() => Boolean)
  isAvailable?: boolean;

  @IsOptional()
  @IsArray()
  @Transform(({ value }) => {
    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed.map((item) => plainToInstance(MenuSizeDto, item)) : parsed;
      } catch {
        return value;
      }
    }
    if (Array.isArray(value)) {
      return value.map((item) => plainToInstance(MenuSizeDto, item));
    }
    return value;
  })
  @ValidateNested({ each: true })
  @Type(() => MenuSizeDto)
  sizes?: MenuSizeDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @ArrayUnique((option: MenuModifierDto) => option?.label)
  @Transform(({ value }) => {
    let options = value;
    if (typeof value === 'string') {
      try { options = JSON.parse(value); } catch { return value; }
    }
    return Array.isArray(options) ? options.map(option => plainToInstance(MenuModifierDto, option)) : options;
  })
  @ValidateNested({ each: true })
  modifiers?: MenuModifierDto[];
}
