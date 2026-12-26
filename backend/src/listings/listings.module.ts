import { Module } from '@nestjs/common'
import { StorageModule } from '../storage/storage.module'
import { AuthModule } from '../auth/auth.module'
import { ListingOffersController } from './listing-offers.controller'
import { ListingOffersService } from './listing-offers.service'
import { ListingsController } from './listings.controller'
import { ListingsService } from './listings.service'

@Module({
  // AuthModule provides AuthGuard and JwtService, which the controller's
  // @UseGuards(AuthGuard) resolves through dependency injection. Without this
  // import the application fails to start with an UnknownDependenciesException,
  // because AuthGuard is only provided inside AuthModule's own scope.
  imports: [AuthModule, StorageModule],
  controllers: [ListingsController, ListingOffersController],
  providers: [ListingsService, ListingOffersService],
  exports: [ListingsService]
})
export class ListingsModule {}