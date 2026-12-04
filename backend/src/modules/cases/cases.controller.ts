import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Actor, type CurrentActor } from '../../common/security/current-actor';
import { CasesService } from './cases.service';
import { CaseListQueryDto } from './dto/case-list-query.dto';
import { CaseDetailResponse, CaseListResponse } from './dto/case-response.dto';

@ApiTags('cases')
@ApiUnauthorizedResponse({ description: 'Authentication required.' })
@ApiForbiddenResponse({ description: 'Denied by authorization policy.' })
@Controller('cases')
export class CasesController {
  constructor(private readonly cases: CasesService) {}

  @Get()
  @ApiOperation({ summary: 'List and search authorized cases' })
  @ApiOkResponse({ type: CaseListResponse })
  listCases(
    @Actor() actor: CurrentActor,
    @Query() query: CaseListQueryDto,
  ): Promise<CaseListResponse> {
    return this.cases.listCases(actor, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get authorized case detail by UUID' })
  @ApiOkResponse({ type: CaseDetailResponse })
  @ApiNotFoundResponse({ description: 'Case not found or outside scope.' })
  getCaseDetail(
    @Actor() actor: CurrentActor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CaseDetailResponse> {
    return this.cases.getCaseDetail(actor, id);
  }
}
