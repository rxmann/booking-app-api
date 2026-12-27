import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type JwtPayload } from '../auth/decorators/current-user.decorator.js';
import { JwtGuard } from '../auth/guards/jwt.guard.js';
import { BookingsService } from './bookings.service.js';
import { CreateBookingDto } from './dto/create-booking.dto.js';

@ApiTags('Bookings')
@ApiBearerAuth()
@Controller('bookings')
@UseGuards(JwtGuard)
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Hold seats for a screening (15 min TTL)' })
  @ApiResponse({ status: 201, description: 'Hold created' })
  @ApiResponse({ status: 400, description: 'Invalid seat or screening' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 409, description: 'One or more seats already booked' })
  hold(@CurrentUser() user: JwtPayload, @Body() dto: CreateBookingDto) {
    return this.bookings.hold(user.sub, dto);
  }

  @Patch(':id/confirm')
  @ApiOperation({ summary: 'Confirm a HOLD booking before it expires' })
  @ApiParam({ name: 'id', type: Number })
  @ApiResponse({ status: 200, description: 'Booking confirmed' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
  @ApiResponse({ status: 409, description: 'Hold expired or already confirmed/cancelled' })
  confirm(@CurrentUser() user: JwtPayload, @Param('id', ParseIntPipe) id: number) {
    return this.bookings.confirm(user.sub, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Cancel a HOLD or CONFIRMED booking' })
  @ApiParam({ name: 'id', type: Number })
  @ApiResponse({ status: 204, description: 'Booking cancelled' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Booking not found' })
  @ApiResponse({ status: 409, description: 'Booking already cancelled or expired' })
  cancel(@CurrentUser() user: JwtPayload, @Param('id', ParseIntPipe) id: number) {
    return this.bookings.cancel(user.sub, id);
  }
}
