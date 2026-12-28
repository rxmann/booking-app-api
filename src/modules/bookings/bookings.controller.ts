import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { PaginationQueryDto } from '@/common/pagination/pagination-query.dto';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type JwtPayload } from '../auth/decorators/current-user.decorator.js';
import { JwtGuard } from '../auth/guards/jwt.guard.js';
import { BookingsService } from './bookings.service.js';
import { CreateBookingDto } from './dto/create-booking.dto.js';
import { PayBookingDto } from './dto/pay-booking.dto.js';

@ApiTags('Bookings')
@ApiBearerAuth()
@Controller('bookings')
@UseGuards(JwtGuard)
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Get()
  @ApiOperation({ summary: "List the authenticated user's bookings" })
  @ApiResponse({ status: 200, description: 'Paginated bookings with movie and seat info' })
  findAll(@CurrentUser() user: JwtPayload, @Query() query: PaginationQueryDto) {
    return this.bookings.findAll(user.sub, query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Book seats — creates an internal hold with a 15-min payment window' })
  @ApiResponse({ status: 201, description: 'Booking created; pay before expiresAt to confirm' })
  @ApiResponse({ status: 400, description: 'Invalid seat or screening' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 409, description: 'One or more seats already booked' })
  hold(@CurrentUser() user: JwtPayload, @Body() dto: CreateBookingDto) {
    return this.bookings.hold(user.sub, dto);
  }

  @Post(':id/pay')
  @ApiOperation({ summary: 'Pay for a booking within the 15-min window' })
  @ApiParam({ name: 'id', type: Number })
  @ApiResponse({ status: 200, description: 'Payment accepted — booking is now PAID' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
  @ApiResponse({
    status: 409,
    description: 'Payment window expired or booking already paid/cancelled',
  })
  pay(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PayBookingDto,
  ) {
    return this.bookings.pay(user.sub, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Cancel a HOLD or PAID booking' })
  @ApiParam({ name: 'id', type: Number })
  @ApiResponse({ status: 204, description: 'Booking cancelled' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
  @ApiResponse({ status: 409, description: 'Booking already cancelled or expired' })
  cancel(@CurrentUser() user: JwtPayload, @Param('id', ParseIntPipe) id: number) {
    return this.bookings.cancel(user.sub, id);
  }
}
