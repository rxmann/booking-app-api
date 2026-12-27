import { Injectable, HttpStatus } from '@nestjs/common';
import { AppException, ResourceNotFoundException } from '@/common/exceptions';
import { pageArgs, paginated } from '@/common/pagination/paginated';
import type { PaginationQueryDto } from '@/common/pagination/pagination-query.dto';
import { PrismaService } from '@/prisma/prisma.service';
import { CACHE } from '@/redis/cache.config';
import { CacheService } from '@/redis/cache.service';
import { CreateTheatreDto } from './dto/create-theatre.dto.js';
import { UpdateTheatreDto } from './dto/update-theatre.dto.js';

const { ns, list: LIST_TTL, detail: DETAIL_TTL } = CACHE.theatres;
// Theatre names appear in movie discovery responses, so writes here also bust that namespace.
const INVALIDATES = [ns, CACHE.movies.ns];

const THEATRE_SELECT = {
  id: true,
  name: true,
  createdAt: true,
  address: {
    select: {
      id: true,
      line1: true,
      line2: true,
      city: true,
      state: true,
      country: true,
      postalCode: true,
    },
  },
} as const;

@Injectable()
export class TheatresService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async create(dto: CreateTheatreDto) {
    const result = await this.prisma.$transaction(async (tx) => {
      const address = await tx.address.create({ data: dto.address });
      return tx.theatre.create({
        data: { name: dto.name, addressId: address.id },
        select: THEATRE_SELECT,
      });
    });
    await this.cache.invalidate(...INVALIDATES);
    return result;
  }

  async findAll(query: PaginationQueryDto) {
    const key = `list:${query.page}:${query.limit}`;
    return this.cache.getOrSet(ns, key, LIST_TTL, () => this.fetchAll(query));
  }

  async findOne(id: number) {
    return this.cache.getOrSet(ns, `detail:${id}`, DETAIL_TTL, () => this.fetchOne(id));
  }

  async update(id: number, dto: UpdateTheatreDto) {
    const theatre = await this.prisma.theatre.findUnique({
      where: { id },
      select: { addressId: true },
    });
    if (!theatre) throw new ResourceNotFoundException('Theatre', id);

    const result = await this.prisma.$transaction(async (tx) => {
      if (dto.address) {
        await tx.address.update({
          where: { id: theatre.addressId },
          data: dto.address,
        });
      }
      return tx.theatre.update({
        where: { id },
        data: dto.name ? { name: dto.name } : {},
        select: THEATRE_SELECT,
      });
    });
    await this.cache.invalidate(...INVALIDATES);
    return result;
  }

  async remove(id: number) {
    const theatre = await this.prisma.theatre.findUnique({
      where: { id },
      select: { addressId: true, _count: { select: { auditoriums: true } } },
    });
    if (!theatre) throw new ResourceNotFoundException('Theatre', id);
    if (theatre._count.auditoriums > 0) {
      throw new AppException(
        'Remove all auditoriums before deleting the theatre',
        HttpStatus.CONFLICT,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.theatre.delete({ where: { id } });
      await tx.address.delete({ where: { id: theatre.addressId } });
    });
    await this.cache.invalidate(...INVALIDATES);
  }

  // ── private DB loaders ────────────────────────────────────────────────────

  private async fetchAll(query: PaginationQueryDto) {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.theatre.findMany({
        ...pageArgs(query),
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: THEATRE_SELECT,
      }),
      this.prisma.theatre.count(),
    ]);
    return paginated(items, total, query);
  }

  private async fetchOne(id: number) {
    const theatre = await this.prisma.theatre.findUnique({
      where: { id },
      select: THEATRE_SELECT,
    });
    if (!theatre) throw new ResourceNotFoundException('Theatre', id);
    return theatre;
  }
}
