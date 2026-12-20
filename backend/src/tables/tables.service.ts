import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { CreateTableDto } from './dto/create-table.dto';
import { UpdateTableDto } from './dto/update-table.dto';
import * as QRCode from 'qrcode';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import jsQR from 'jsqr';

@Injectable()
export class TablesService {
  private readonly frontendUrl: string;

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
  ) {
    this.frontendUrl = this.configService.get<string>('TABLE_ORDER_BASE_URL') || this.configService.get<string>('FRONTEND_URL') ||
      (process.env.NODE_ENV === 'production' ? 'https://cms.edgepoint.co.nz' : 'http://localhost:3000');
  }

  async create(createTableDto: CreateTableDto) {
    // Check if table number already exists
    const existing = await this.prisma.table.findFirst({
      where: { tableNumber: createTableDto.tableNumber },
    });

    if (existing) {
      throw new ConflictException(`Table ${createTableDto.tableNumber} already exists`);
    }

    // Create table
    const table = await this.prisma.table.create({
      data: { ...createTableDto },
    });

    // Generate QR code
    await this.generateQRCode(table.id);

    return this.findOne(table.id);
  }

  async findAll() {
    return this.prisma.table.findMany({
      orderBy: { tableNumber: 'asc' },
      include: {
        _count: {
          select: { orders: true },
        },
      },
    });
  }

  async findOne(id: string) {
    const table = await this.prisma.table.findUnique({
      where: { id },
      include: {
        _count: {
          select: { orders: true },
        },
      },
    });

    if (!table) {
      throw new NotFoundException(`Table with ID ${id} not found`);
    }

    return table;
  }

  async update(id: string, updateTableDto: UpdateTableDto) {
    await this.findOne(id);

    const updated = await this.prisma.table.update({
      where: { id },
      data: updateTableDto,
    });

    // Regenerate QR code if table number changed
    if (updateTableDto.tableNumber) {
      await this.generateQRCode(updated.id);
    }

    return this.findOne(id);
  }

  async remove(id: string) {
    await this.findOne(id);

    const table = await this.prisma.table.delete({ where: { id } });
    this.deleteQRCodeFile(table.qrCode);
    return table;
  }

  private orderUrl(tableId: string) {
    const url = new URL('/order', this.frontendUrl);
    url.searchParams.set('table', tableId);
    return url.toString();
  }

  private async writeVerifiedCode(tableId: string) {
    const orderUrl = this.orderUrl(tableId);
    const png = await QRCode.toBuffer(orderUrl, { width: 400, margin: 4, errorCorrectionLevel: 'M' });
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const decoded = jsQR(new Uint8ClampedArray(data), info.width, info.height);
    if (decoded?.data !== orderUrl) throw new Error('Table QR verification failed');
    const qrCode = `/uploads/qr-codes/table-${randomUUID()}.png`;
    const file = path.join(process.cwd(), qrCode);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, png, { flag: 'wx' });
    return { qrCode, orderUrl, png };
  }

  async regenerateAll() {
    const tables = await this.prisma.table.findMany({ where: { isActive: true }, orderBy: { tableNumber: 'asc' } });
    const codes: Awaited<ReturnType<TablesService['writeVerifiedCode']>>[] = [];
    try {
      for (const table of tables) codes.push(await this.writeVerifiedCode(table.id));
      await this.prisma.$transaction(tables.map((table, index) => this.prisma.table.update({
        where: { id: table.id, qrCode: table.qrCode, isActive: true, tableNumber: table.tableNumber },
        data: { qrCode: codes[index].qrCode },
      })));
    } catch (error) {
      for (const code of codes) this.deleteQRCodeFile(code.qrCode);
      throw error;
    }
    tables.forEach(table => this.deleteQRCodeFile(table.qrCode));
    return tables.map((table, index) => ({
      tableNumber: table.tableNumber,
      orderUrl: codes[index].orderUrl,
      image: `data:image/png;base64,${codes[index].png.toString('base64')}`,
    }));
  }

  async generateQRCode(id: string) {
    const table = await this.findOne(id);
    const code = await this.writeVerifiedCode(id);
    try {
      await this.prisma.table.update({ where: { id, qrCode: table.qrCode }, data: { qrCode: code.qrCode } });
    } catch (error) {
      this.deleteQRCodeFile(code.qrCode);
      throw error;
    }
    this.deleteQRCodeFile(table.qrCode);
    return code.qrCode;
  }

  async regenerateQRCode(id: string) {
    await this.generateQRCode(id);
    return this.findOne(id);
  }

  async getQRCodeData(id: string) {
    const table = await this.findOne(id);
    if (!table.qrCode || !fs.existsSync(path.join(process.cwd(), table.qrCode))) {
      throw new NotFoundException('QR code not found for this table');
    }
    return { tableNumber: table.tableNumber, qrCodeUrl: table.qrCode, orderUrl: this.orderUrl(id) };
  }

  async toggleActive(id: string) {
    const table = await this.findOne(id);

    return this.prisma.table.update({
      where: { id },
      data: { isActive: !table.isActive },
    });
  }

  private deleteQRCodeFile(qrCodeUrl: string | null) {
    if (!qrCodeUrl || !/^\/uploads\/qr-codes\/[^/\\]+\.png$/.test(qrCodeUrl)) return;
    try {
      const filePath = path.join(process.cwd(), qrCodeUrl);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch (error) {
      console.error('Error deleting QR code file:', error);
    }
  }

}
