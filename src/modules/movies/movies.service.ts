import { Injectable } from '@nestjs/common';
import { ResourceNotFoundException } from '@/common/exceptions';
import { pageArgs, paginated } from '@/common/pagination/paginated';
import type { PaginationQueryDto } from '@/common/pagination/pagination-query.dto';
import { PrismaService } from '@/prisma/prisma.service';
import { CACHE } from '@/redis/cache.config';
import { CacheService } from '@/redis/cache.service';

const { ns, list: LIST_TTL, detail: DETAIL_TTL } = CACHE.movies;

@Injectable()
export class MoviesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async findAll(query: PaginationQueryDto) {
    const key = `list:${query.page}:${query.limit}`;
    return this.cache.getOrSet(ns, key, LIST_TTL, () => this.fetchAll(query));
  }

  async findOne(id: number) {
    return this.cache.getOrSet(ns, `detail:${id}`, DETAIL_TTL, () => this.fetchOne(id));
  }

  // ── private DB loaders ────────────────────────────────────────────────────

  private async fetchAll(query: PaginationQueryDto) {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.movie.findMany({
        ...pageArgs(query),
        orderBy: [{ releaseDate: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          title: true,
          description: true,
          durationMin: true,
          posterUrl: true,
          releaseDate: true,
        },
      }),
      this.prisma.movie.count(),
    ]);
    return paginated(items, total, query);
  }

  private async fetchOne(id: number) {
    const movie = await this.prisma.movie.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        description: true,
        durationMin: true,
        posterUrl: true,
        releaseDate: true,
      },
    });

    if (!movie) throw new ResourceNotFoundException('Movie', id);
    return movie;
  }
}
