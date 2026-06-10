import { Controller, Get, NotFoundException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from './current-user.decorator';
import { JwtAuthGuard } from './jwt-auth.guard';
import { AuthenticatedUser } from './jwt.strategy';

@ApiTags('identity')
@ApiBearerAuth()
@Controller('profile')
export class ProfileController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiOkResponse({ description: 'Current user profile' })
  async me(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ id: string; email: string; brandId: string }> {
    // Tenant discipline: always scope by brandId from the verified session, never trust input.
    const found = await this.prisma.user.findFirst({
      where: { id: user.userId, brandId: user.brandId },
      select: { id: true, email: true, brandId: true },
    });
    if (!found) {
      throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found' });
    }
    return found;
  }
}
