import { Controller, Get, Query } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { SearchQuery } from './dto'
import { SearchService } from './search.service'

@ApiTags('search')
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  /** Public, like every list it draws from. */
  @Get()
  search(@Query() query: SearchQuery) {
    return this.searchService.search(query)
  }
}
