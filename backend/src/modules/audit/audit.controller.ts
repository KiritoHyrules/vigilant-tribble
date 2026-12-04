import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { Actor, type CurrentActor } from '../../common/security/current-actor';
import type { AuditEvent } from './audit.entity';
import { AuditService } from './audit.service';

function evidenceView(event: AuditEvent) {
  return {
    id: event.id,
    correlationId: event.correlationId,
    actorId: event.actorId,
    emitterCode: event.emitterCode,
    action: event.action,
    resourceType: event.resourceType,
    resourceId: event.resourceId,
    caseId: event.caseId,
    scopeKey: event.scopeKey,
    kind: event.kind,
    resultCode: event.resultCode,
    occurredAt: event.occurredAt,
    recordedAt: event.recordedAt,
    beforeData: event.beforeData,
    afterData: event.afterData,
    correctsId: event.correctsId,
  };
}

/**
 * RF-023, exact-event slice only. Visibility comes from the existing
 * `audit:read` policy; listing and filtering stay blocked until the
 * visibility matrix is ratified.
 */
@ApiTags('audit')
@ApiUnauthorizedResponse({ description: 'Authentication required.' })
@ApiForbiddenResponse({
  description: 'Denied, or the event is outside the reader scope.',
})
@ApiServiceUnavailableResponse({ description: 'Mandatory audit unavailable.' })
@Controller('audit/events')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Read one authorized audit event by UUID' })
  async read(
    @Actor() actor: CurrentActor,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const event = await this.audit.readEvidence(actor, id, randomUUID());
    if (!event) throw new NotFoundException();
    return evidenceView(event);
  }
}
