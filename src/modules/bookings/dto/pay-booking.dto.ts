import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class PayBookingDto {
  @ApiProperty({
    example: 'tok_test_visa_4242',
    description: 'Mock payment token (any non-empty string succeeds in this stub)',
  })
  @IsString()
  @IsNotEmpty()
  paymentToken: string;
}
