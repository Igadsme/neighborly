import { Controller, Get } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { NEIGHBORHOOD_CENTERS } from '../common/neighborhoods'

@ApiTags('neighborhoods')
@Controller('neighborhoods')
export class NeighborhoodsController {
  /** The launch neighborhoods and their approximate centers, for radius search. */
  @Get()
  list() {
    return NEIGHBORHOOD_CENTERS
  }
}
