import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { OperationsService } from './operations.service';

@Module({
  imports: [AuditModule],
  providers: [OperationsService],
  exports: [OperationsService],
})
export class OperationsModule {}
