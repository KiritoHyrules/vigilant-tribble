import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/env.validation';
import { AuditModule } from '../audit/audit.module';
import {
  DerivationController,
  ExchangeController,
} from './exchange.controller';
import {
  ExchangeDispatcher,
  SimulatedExchangeDispatcher,
} from './exchange-dispatcher';
import { ExchangeService } from './exchange.service';
import { ExchangeSubjects, PendingDocumentSubjects } from './exchange-subjects';

@Module({
  imports: [AuditModule],
  controllers: [ExchangeController, DerivationController],
  providers: [
    ExchangeService,
    { provide: ExchangeSubjects, useClass: PendingDocumentSubjects },
    {
      provide: ExchangeDispatcher,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) =>
        new SimulatedExchangeDispatcher(
          config.get('EXCHANGE_SIMULATOR_OUTCOME', { infer: true }),
        ),
    },
  ],
})
export class ExchangeModule {}
