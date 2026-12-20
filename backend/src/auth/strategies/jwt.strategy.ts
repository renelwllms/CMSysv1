import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { canSignIn } from '../auth.service';

export interface JwtPayload {
  sub: string;
  sid: string;
  kind: 'staff';
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService, private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (req: Request) => req?.cookies?.accessToken,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
      algorithms: ['HS256'],
      ignoreExpiration: false,
    });
  }

  async validate(payload: JwtPayload) {
    if (payload.kind !== 'staff' || !payload.sid || !payload.sub) throw new UnauthorizedException();
    const grant = await this.prisma.authGrant.findFirst({
      where: { id: payload.sid, userId: payload.sub, kind: 'session', expiresAt: { gt: new Date() } },
      include: { user: true },
    });
    if (!grant || !canSignIn(grant.user)) throw new UnauthorizedException('Staff session expired');
    const { user } = grant;
    return { id: user.id, email: user.email, fullName: user.fullName, role: user.role, sid: grant.id };
  }
}
