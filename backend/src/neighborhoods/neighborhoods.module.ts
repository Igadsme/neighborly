import { Module } from '@nestjs/common'
import { NeighborhoodsController } from './neighborhoods.controller'

@Module({ controllers: [NeighborhoodsController] })
export class NeighborhoodsModule {}
