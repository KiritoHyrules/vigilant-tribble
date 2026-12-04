import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsIn, IsString, Matches, MaxLength } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { Actor, type CurrentActor } from '../../common/security/current-actor';
import {
  modes,
  OperationsService,
  type OperationalMode,
} from './operations.service';

class OpenInterventionDto {
  @ApiProperty({ maxLength: 500 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(500)
  reason: string;

  @ApiProperty({ maxLength: 120 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(120)
  scope: string;

  @ApiProperty({ enum: modes })
  @IsIn(modes)
  observedMode: OperationalMode;
}

function interventionView(row: Awaited<ReturnType<OperationsService['open']>>) {
  return {
    id: row.id,
    reason: row.reason,
    scope: row.scope,
    observedMode: row.observed_mode,
    status: row.closed_at === null ? 'open' : 'closed',
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    outcome: row.outcome,
  };
}

function verificationView(
  row: Awaited<ReturnType<OperationsService['verify']>>,
) {
  return {
    id: row.id,
    recordedAt: row.recorded_at,
    foundationVisible: row.foundation_visible,
    auditVisible: row.audit_visible,
  };
}

function requireNoFields(body: unknown): void {
  if (
    body !== undefined &&
    (body === null ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).length > 0)
  ) {
    throw new BadRequestException(
      'This transition does not accept body fields.',
    );
  }
}

@ApiTags('operations')
@Controller('operations/interventions')
export class OperationsController {
  constructor(private readonly operations: OperationsService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Open an attributed maintenance intervention' })
  async open(@Actor() actor: CurrentActor, @Body() input: OpenInterventionDto) {
    return interventionView(
      await this.operations.open(actor, randomUUID(), input),
    );
  }

  @Post(':id/verifications')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Record bounded local consistency checks' })
  async verify(
    @Actor() actor: CurrentActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    requireNoFields(body);
    return verificationView(
      await this.operations.verify(actor, randomUUID(), id),
    );
  }

  @Post(':id/close')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Close an intervention without certifying recovery',
  })
  async close(
    @Actor() actor: CurrentActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    requireNoFields(body);
    return interventionView(
      await this.operations.close(actor, randomUUID(), id),
    );
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Read exact attributed intervention and check history',
  })
  async read(
    @Actor() actor: CurrentActor,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.operations.read(actor, randomUUID(), id);
    return {
      intervention: interventionView(result.intervention),
      verifications: result.verifications.map(verificationView),
    };
  }
}
