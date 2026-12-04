import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsIn, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import { Actor, type CurrentActor } from '../../common/security/current-actor';
import {
  ExchangeService,
  type AttemptRow,
  type DerivationRow,
  type ExchangeRecord,
  type ExchangeRow,
  type TreatmentDecision,
  type TreatmentRow,
} from './exchange.service';

const decisions: readonly TreatmentDecision[] = [
  'retry_authorized',
  'escalated',
];

class RegisterExchangeDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  caseId: string;

  @ApiProperty({ enum: ['document_version'] })
  @IsIn(['document_version'])
  subjectKind: 'document_version';

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  subjectId: string;

  @ApiProperty({ pattern: '^[a-z0-9][a-z0-9_.:-]{0,79}$' })
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9_.:-]{0,79}$/)
  targetCode: string;

  @ApiProperty({
    pattern: '^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$',
    description: 'Client-generated key; never reused for another payload.',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/)
  idempotencyKey: string;
}

class TreatAttemptDto {
  @ApiProperty({ enum: decisions })
  @IsIn(decisions)
  decision: TreatmentDecision;

  @ApiProperty({ maxLength: 500 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(500)
  note: string;
}

class RegisterDerivationDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  caseId: string;

  @ApiProperty({ maxLength: 120 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(120)
  destination: string;

  @ApiProperty({ maxLength: 500 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(500)
  reason: string;
}

function attemptView(row: AttemptRow) {
  return {
    id: row.id,
    number: row.attempt_number,
    startedAt: row.started_at,
    outcome: row.outcome,
    completedAt: row.completed_at,
    confirmationReference: row.confirmation_reference,
    failureClassification: row.failure_classification,
  };
}

function treatmentView(row: TreatmentRow) {
  return {
    id: row.id,
    attemptId: row.attempt_id,
    decision: row.decision,
    note: row.note,
    decidedAt: row.decided_at,
  };
}

/** Derived from the evidence; nothing here claims delivery without a confirmation. */
function statusOf({ attempts, treatments }: Omit<ExchangeRecord, 'exchange'>) {
  if (attempts.some((attempt) => attempt.outcome === 'confirmed'))
    return 'confirmed';
  const latest = attempts.at(-1);
  if (!latest) return 'registered';
  if (latest.outcome === 'pending') return 'pending';
  if (latest.outcome === 'error') return 'failed';
  const treatment = treatments
    .filter((item) => item.attempt_id === latest.id)
    .at(-1);
  return treatment?.decision ?? 'unknown';
}

function exchangeView(
  exchange: ExchangeRow,
  attempts: AttemptRow[] = [],
  treatments: TreatmentRow[] = [],
) {
  return {
    id: exchange.id,
    caseId: exchange.case_id,
    subjectKind: exchange.subject_kind,
    subjectId: exchange.subject_id,
    targetCode: exchange.target_code,
    idempotencyKey: exchange.idempotency_key,
    registeredAt: exchange.registered_at,
    status: statusOf({ attempts, treatments }),
    attempts: attempts.map(attemptView),
    treatments: treatments.map(treatmentView),
  };
}

function derivationView(row: DerivationRow) {
  return {
    id: row.id,
    caseId: row.case_id,
    destination: row.destination,
    reason: row.reason,
    registeredAt: row.registered_at,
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

@ApiTags('exchanges')
@Controller('exchanges')
export class ExchangeController {
  constructor(private readonly exchanges: ExchangeService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Register an exchange idempotently (201 new, 200 same payload)',
  })
  async register(
    @Actor() actor: CurrentActor,
    @Body() input: RegisterExchangeDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { exchange, created } = await this.exchanges.register(
      actor,
      randomUUID(),
      input,
    );
    response.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return exchangeView(exchange);
  }

  @Post(':id/attempts')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Dispatch one attempt through the simulator; no automatic retry',
  })
  async dispatch(
    @Actor() actor: CurrentActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    requireNoFields(body);
    return attemptView(await this.exchanges.dispatch(actor, randomUUID(), id));
  }

  @Post(':id/attempts/:attemptId/treatments')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Record the treatment of an unknown outcome' })
  async treat(
    @Actor() actor: CurrentActor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Body() input: TreatAttemptDto,
  ) {
    return treatmentView(
      await this.exchanges.treat(actor, randomUUID(), id, attemptId, input),
    );
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Read one exchange with its attempts' })
  async read(
    @Actor() actor: CurrentActor,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const record = await this.exchanges.read(actor, randomUUID(), id);
    return exchangeView(record.exchange, record.attempts, record.treatments);
  }
}

@ApiTags('exchanges')
@Controller('exchange-derivations')
export class DerivationController {
  constructor(private readonly exchanges: ExchangeService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Record a special-route referral without executing it',
  })
  async derive(
    @Actor() actor: CurrentActor,
    @Body() input: RegisterDerivationDto,
  ) {
    return derivationView(
      await this.exchanges.derive(actor, randomUUID(), input),
    );
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Read one special-route referral' })
  async read(
    @Actor() actor: CurrentActor,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return derivationView(
      await this.exchanges.readDerivation(actor, randomUUID(), id),
    );
  }
}
