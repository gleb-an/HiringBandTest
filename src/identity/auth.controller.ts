import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';

@ApiTags('identity')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ description: 'User created' })
  register(@Body() dto: RegisterDto): Promise<{ userId: string }> {
    return this.auth.register(dto.email, dto.password, dto.brandId);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Access token issued' })
  login(@Body() dto: LoginDto): Promise<{ accessToken: string; expiresAt: string }> {
    return this.auth.login(dto.email, dto.password, dto.brandId);
  }
}
