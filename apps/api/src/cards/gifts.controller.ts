import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CardsService } from './cards.service';

@ApiTags('gifts')
@Controller('gifts')
export class GiftsController {
  constructor(private readonly cards: CardsService) {}

  @Get(':token')
  @ApiOperation({ summary: 'Public gift unbox preview (no auth, no full card code)' })
  get(@Param('token') token: string) {
    return this.cards.getGiftByToken(token);
  }

  @Post(':token/open')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark gift as opened by the recipient (idempotent)' })
  open(@Param('token') token: string) {
    return this.cards.openGiftByToken(token);
  }
}
