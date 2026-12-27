import { Injectable } from '@nestjs/common'
import { activeAccountWhere } from '../common/active-account'
import { PrismaService } from '../prisma/prisma.service'

/**
 * Internal categories that are never a choice for members. A request saved as
 * a draft before it has a category is filed under "Unsorted draft".
 */
export const INTERNAL_CATEGORY_SLUGS = ['unsorted-draft']

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const rows = await this.prisma.category.findMany({
      where: { slug: { notIn: INTERNAL_CATEGORY_SLUGS } },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        slug: true,
        _count: { select: { listings: { where: { status: 'PUBLISHED', deletedAt: null, seller: activeAccountWhere } } } }
      }
    })
    return rows.map(row => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      listingCount: row._count.listings
    }))
  }
}
