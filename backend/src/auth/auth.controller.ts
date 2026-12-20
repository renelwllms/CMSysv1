import { BadRequestException, Controller, Post, Body, Get, UseGuards, Res, Req, Param, Header } from '@nestjs/common';
import { ACCESS_SECONDS, AuthService, TRUST_MS } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { Roles } from './decorators/roles.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import { UserRole } from '@prisma/client';
import type { Request, Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

class FactorDto {
  @IsString()
  @MaxLength(24)
  code: string;

  @IsOptional()
  @IsBoolean()
  remember = false;
}

class ResetFactorDto {
  @IsString()
  @MinLength(14)
  @MaxLength(72)
  password: string;
}

const cookie = () => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, path: '/' });

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(dto, req.cookies?.brewpointRemembered);
    if ('challenge' in result) {
      await this.auth.logout(req.cookies?.refreshToken, req.cookies?.brewpointChallenge);
      res.clearCookie('accessToken', cookie());
      res.clearCookie('refreshToken', cookie());
      res.cookie('brewpointChallenge', result.challengeToken, { ...cookie(), maxAge: 5 * 60_000 });
      return { challenge: result.challenge };
    }
    await this.auth.logout(req.cookies?.refreshToken, req.cookies?.brewpointChallenge);
    res.clearCookie('brewpointChallenge', cookie());
    this.setSession(res, result);
    return { user: result.user };
  }

  @Post('verify')
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  async verify(@Body() dto: FactorDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.verify(req.cookies?.brewpointChallenge, dto.code.trim(), dto.remember, req.cookies?.brewpointRemembered);
    res.clearCookie('brewpointChallenge', cookie());
    this.setSession(res, result);
    if (result.browserToken) res.cookie('brewpointRemembered', result.browserToken, { ...cookie(), maxAge: TRUST_MS });
    return { user: result.user, recoveryCodes: result.recoveryCodes };
  }

  @Post('refresh')
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (!req.cookies?.refreshToken) return { user: null };
    const result = await this.auth.refresh(req.cookies.refreshToken);
    this.setSession(res, result);
    return { user: result.user };
  }

  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.refreshToken, req.cookies?.brewpointChallenge);
    for (const name of ['accessToken', 'refreshToken', 'brewpointChallenge']) res.clearCookie(name, cookie());
    return { message: 'Logged out' };
  }

  @Post('factor/fresh')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async fresh(@CurrentUser() user: { id: string; sid: string }, @Body() dto: FactorDto) {
    await this.auth.refreshFactor(user.id, user.sid, dto.code.trim());
    return { verified: true };
  }

  @Post('factor/revoke-browsers')
  @UseGuards(JwtAuthGuard)
  async revokeBrowsers(@CurrentUser() user: { id: string; sid: string }) {
    await this.auth.requireFresh(user.sid);
    await this.auth.revokeBrowsers(user.id);
    return { revoked: true };
  }

  @Post('factor/reset/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  async resetFactor(@CurrentUser() user: { id: string; sid: string }, @Param('id') id: string, @Body() dto: ResetFactorDto) {
    await this.auth.requireFresh(user.sid);
    if (id === user.id) throw new BadRequestException('Another administrator must reset this account');
    await this.auth.resetFactor(id, dto.password);
    return { reset: true };
  }

  @Get('staff')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  staff() {
    return this.auth.listStaff();
  }

  @Post('staff/:id/disable')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  async disableStaff(@CurrentUser() user: { id: string; sid: string }, @Param('id') id: string) {
    if (id === user.id) throw new BadRequestException('Another administrator must disable this account');
    await this.auth.requireFresh(user.sid);
    await this.auth.disableStaff(id);
    return { disabled: true };
  }

  @Post('register')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  async register(@CurrentUser() user: { sid: string }, @Body() dto: RegisterDto) {
    await this.auth.requireFresh(user.sid);
    return this.auth.register(dto);
  }

  @Get(['profile', 'me'])
  @UseGuards(JwtAuthGuard)
  getProfile(@CurrentUser() user: { id: string }) {
    return this.auth.getProfile(user.id);
  }

  private setSession(res: Response, result: { accessToken: string; refreshToken: string; remaining: number }) {
    const maxAge = Math.max(0, result.remaining);
    res.cookie('accessToken', result.accessToken, { ...cookie(), maxAge: Math.min(maxAge, ACCESS_SECONDS * 1000) });
    res.cookie('refreshToken', result.refreshToken, { ...cookie(), maxAge });
  }
}
