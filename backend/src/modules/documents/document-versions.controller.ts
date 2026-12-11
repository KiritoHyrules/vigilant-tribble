import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Actor, type CurrentActor } from '../../common/security/current-actor';
import { DocumentAccessService } from './document-access.service';
import { maxDocumentPdfBytes } from './document-pdf.validation';
import {
  DocumentVersionResponse,
  EditDocumentVersionFields,
  ExactDocumentVersionResponse,
  documentPdfFromUpload,
  documentVersionResponse,
} from './document-version.dto';

const exactVersion = ':projectId/versions/:versionId';
const pdfField = { type: 'string', format: 'binary' };

/** Candidate only: intentionally not registered in any Nest module. */
@ApiTags('document-versions')
@Controller('cases/:caseId/document-projects')
export class DocumentVersionsController {
  constructor(private readonly access: DocumentAccessService) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['pdf'],
      properties: { pdf: pdfField },
    },
  })
  @ApiCreatedResponse({ type: DocumentVersionResponse })
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(
    FileInterceptor('pdf', {
      limits: { fileSize: maxDocumentPdfBytes + 1, fields: 0, files: 1 },
    }),
  )
  async create(
    @Actor() actor: CurrentActor,
    @Param('caseId', ParseUUIDPipe) caseId: string,
    @UploadedFile() file?: { buffer: Buffer },
  ): Promise<DocumentVersionResponse> {
    return documentVersionResponse(
      await this.access.create(actor, caseId, documentPdfFromUpload(file)),
    );
  }

  @Get(exactVersion)
  @ApiOkResponse({ type: ExactDocumentVersionResponse })
  @Header('Cache-Control', 'no-store')
  async read(
    @Actor() actor: CurrentActor,
    @Param('caseId', ParseUUIDPipe) caseId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
  ): Promise<ExactDocumentVersionResponse> {
    const version = await this.access.read(actor, caseId, projectId, versionId);
    return {
      ...documentVersionResponse(version),
      pdfBase64: version.content.toString('base64'),
    };
  }

  @Put(`${exactVersion}/content`)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['pdf', 'expectedRevision'],
      properties: {
        pdf: pdfField,
        expectedRevision: { type: 'string', pattern: '^(0|[1-9]\\d{0,9})$' },
      },
    },
  })
  @ApiOkResponse({ type: DocumentVersionResponse })
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(
    FileInterceptor('pdf', {
      limits: {
        fileSize: maxDocumentPdfBytes + 1,
        fields: 1,
        files: 1,
        fieldSize: 32,
      },
    }),
  )
  async edit(
    @Actor() actor: CurrentActor,
    @Param('caseId', ParseUUIDPipe) caseId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @Body() body: EditDocumentVersionFields,
    @UploadedFile() file?: { buffer: Buffer },
  ): Promise<DocumentVersionResponse> {
    return documentVersionResponse(
      await this.access.edit(
        actor,
        caseId,
        projectId,
        versionId,
        Number(body.expectedRevision),
        documentPdfFromUpload(file),
      ),
    );
  }
}
