import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { AccessPolicy } from '../../common/security/access-policy';
import {
  caseReadScope,
  currentResponsibility,
} from '../../common/security/case-read-scope';
import type { CurrentActor } from '../../common/security/current-actor';
import { AuditService } from '../audit/audit.service';
import { CASE_SCOPES, type CaseScope } from './cases.constants';
import type { CaseListQueryDto } from './dto/case-list-query.dto';
import type {
  CaseDetailResponse,
  CaseListItem,
  CaseListResponse,
  CaseReadinessResponse,
  HolderResponse,
  IncidenceResponse,
  InstitutionalDocumentRefResponse,
  ReferenceResponse,
  ResponsibilityHistoryItem,
} from './dto/case-response.dto';

function computeReadiness(
  classificationCode: 'ordinary' | 'special_route' | null,
  currentHolders: readonly HolderResponse[],
): CaseReadinessResponse {
  const missingScopes = CASE_SCOPES.filter(
    (scope) => !currentHolders.some((holder) => holder.scope === scope),
  );
  return {
    classificationStatus: classificationCode ?? 'missing',
    missingScopes: [...missingScopes],
    ordinaryAnalysisReady:
      classificationCode === 'ordinary' && missingScopes.length === 0,
  };
}

@Injectable()
export class CasesService {
  constructor(
    private readonly database: DataSource,
    private readonly policy: AccessPolicy,
    private readonly audit: AuditService,
  ) {}

  async listCases(
    actor: CurrentActor,
    query: CaseListQueryDto,
  ): Promise<CaseListResponse> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    await this.policy.assertAllowed({
      actor,
      action: 'case:list',
      resource: { type: 'case' },
    });

    return this.audit.mandatoryRead(
      {
        actorId: actor.id,
        emitterCode: 'case_service',
        correlationId: randomUUID(),
        action: 'case:read',
        resourceType: 'case',
        occurredAt: new Date(),
      },
      async (tx) => {
        // Keep the total, page and holder hydration on one snapshot and clock.
        await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        const conditions = [caseReadScope('c.id', '$1', 'transaction')];
        const params: unknown[] = [actor.id];
        const pushParam = (val: unknown): string => {
          params.push(val);
          return `$${params.length}`;
        };

        if (query.spaceCode !== undefined) {
          const p = pushParam(query.spaceCode);
          conditions.push(
            `EXISTS (SELECT 1 FROM case_reference sp WHERE sp.case_id = c.id AND sp.space_code = ${p})`,
          );
        }

        if (query.reference !== undefined && query.reference !== '') {
          const p = pushParam(query.reference);
          conditions.push(
            `EXISTS (SELECT 1 FROM case_reference rf WHERE rf.case_id = c.id AND strpos(rf.match_key, btrim(${p}, ' ')) > 0)`,
          );
        }

        if (query.holderId !== undefined) {
          const p = pushParam(query.holderId);
          conditions.push(
            `EXISTS (SELECT 1 FROM responsibility hr WHERE hr.case_id = c.id AND hr.holder_id = ${p} AND ${currentResponsibility('hr', 'transaction')})`,
          );
        }

        if (query.unassigned === true) {
          conditions.push(
            `(SELECT COUNT(*) FROM responsibility ur WHERE ur.case_id = c.id AND ${currentResponsibility('ur', 'transaction')}) < 2`,
          );
        } else if (query.unassigned === false) {
          conditions.push(
            `(SELECT COUNT(*) FROM responsibility ur WHERE ur.case_id = c.id AND ${currentResponsibility('ur', 'transaction')}) = 2`,
          );
        }

        if (query.classificationCode === 'unclassified') {
          conditions.push(`c.classification_code IS NULL`);
        } else if (query.classificationCode !== undefined) {
          const p = pushParam(query.classificationCode);
          conditions.push(`c.classification_code = ${p}`);
        }

        const whereSql =
          conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

        const countRows: { total: string }[] = await tx.query(
          `SELECT COUNT(*)::text AS total FROM case_record c ${whereSql}`,
          [...params],
        );
        const total = Number(countRows[0]?.total ?? 0);

        const offset = (page - 1) * limit;
        const limitParam = pushParam(limit);
        const offsetParam = pushParam(offset);

        const caseRows: {
          id: string;
          classification_code: 'ordinary' | 'special_route' | null;
          operational_summary: string | null;
          incorporated_at: Date;
          updated_at: Date;
        }[] = await tx.query(
          `SELECT c.id, c.classification_code, c.operational_summary, c.incorporated_at,
                  GREATEST(
                    c.incorporated_at,
                    COALESCE((SELECT MAX(GREATEST(r.started_at, COALESCE(r.ended_at, r.started_at)))
                              FROM responsibility r WHERE r.case_id = c.id), c.incorporated_at)
                  ) AS updated_at
           FROM case_record c
           ${whereSql}
           ORDER BY c.incorporated_at DESC, c.id DESC
           LIMIT ${limitParam} OFFSET ${offsetParam}`,
          params,
        );

        const data = await this.hydrateListItems(tx, caseRows);
        return { data: { data, total, page, limit } };
      },
    );
  }

  private async hydrateListItems(
    tx: EntityManager,
    caseRows: {
      id: string;
      classification_code: 'ordinary' | 'special_route' | null;
      operational_summary: string | null;
      incorporated_at: Date;
      updated_at: Date;
    }[],
  ): Promise<CaseListItem[]> {
    if (caseRows.length === 0) return [];
    const caseIds = caseRows.map((row) => row.id);

    const primaryRefs: {
      id: string;
      case_id: string;
      space_code: string;
      original_reference: string;
      is_primary: boolean;
      confirmed_at: Date;
    }[] = await tx.query(
      `SELECT id, case_id, space_code, original_reference, is_primary, confirmed_at
       FROM case_reference
       WHERE case_id = ANY($1::uuid[]) AND is_primary = true`,
      [caseIds],
    );

    const holders: {
      case_id: string;
      participant_id: string;
      display_name: string;
      scope: CaseScope;
      started_at: Date;
    }[] = await tx.query(
      `SELECT r.case_id, r.holder_id AS participant_id, p.display_name, r.scope, r.started_at
       FROM responsibility r
       JOIN participant p ON p.id = r.holder_id
       WHERE r.case_id = ANY($1::uuid[]) AND ${currentResponsibility('r', 'transaction')}
       ORDER BY r.scope ASC`,
      [caseIds],
    );

    const refByCase = new Map<string, ReferenceResponse>();
    for (const ref of primaryRefs) {
      refByCase.set(ref.case_id, {
        id: ref.id,
        spaceCode: ref.space_code,
        originalReference: ref.original_reference,
        isPrimary: ref.is_primary,
        confirmedAt: new Date(ref.confirmed_at).toISOString(),
      });
    }

    const holdersByCase = new Map<string, HolderResponse[]>();
    for (const holder of holders) {
      const list = holdersByCase.get(holder.case_id) ?? [];
      list.push({
        participantId: holder.participant_id,
        displayName: holder.display_name,
        scope: holder.scope,
        startedAt: new Date(holder.started_at).toISOString(),
      });
      holdersByCase.set(holder.case_id, list);
    }

    return caseRows.map((row) => {
      const currentHolders = holdersByCase.get(row.id) ?? [];
      return {
        id: row.id,
        classificationCode: row.classification_code,
        operationalSummary: row.operational_summary,
        incorporatedAt: new Date(row.incorporated_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
        primaryReference: refByCase.get(row.id),
        currentHolders,
        readiness: computeReadiness(row.classification_code, currentHolders),
      };
    });
  }

  async getCaseDetail(
    actor: CurrentActor,
    caseId: string,
  ): Promise<CaseDetailResponse> {
    const resourceAllowed = await this.policy.isAllowed({
      actor,
      action: 'case:read',
      resource: { type: 'case', id: caseId },
    });
    if (resourceAllowed !== true) {
      throw new NotFoundException('Case not found.');
    }

    return this.audit.mandatoryRead(
      {
        actorId: actor.id,
        emitterCode: 'case_service',
        correlationId: randomUUID(),
        action: 'case:read',
        resourceType: 'case',
        resourceId: caseId,
        caseId,
        occurredAt: new Date(),
      },
      async (tx) => {
        const caseRows: {
          id: string;
          classification_code: 'ordinary' | 'special_route' | null;
          operational_summary: string | null;
          incorporated_at: Date;
          updated_at: Date;
        }[] = await tx.query(
          `SELECT c.id, c.classification_code, c.operational_summary, c.incorporated_at,
                  GREATEST(
                    c.incorporated_at,
                    COALESCE((SELECT MAX(GREATEST(r.started_at, COALESCE(r.ended_at, r.started_at)))
                              FROM responsibility r WHERE r.case_id = c.id), c.incorporated_at)
                  ) AS updated_at
           FROM case_record c
           WHERE c.id = $1 AND ${caseReadScope('c.id', '$2')}`,
          [caseId, actor.id],
        );

        const caseRow = caseRows[0];
        if (!caseRow) {
          throw new NotFoundException('Case not found.');
        }

        const refRows: {
          id: string;
          space_code: string;
          original_reference: string;
          is_primary: boolean;
          confirmed_at: Date;
        }[] = await tx.query(
          `SELECT id, space_code, original_reference, is_primary, confirmed_at
           FROM case_reference
           WHERE case_id = $1
           ORDER BY is_primary DESC, confirmed_at ASC, id ASC`,
          [caseId],
        );

        const historyRows: {
          id: string;
          scope: CaseScope;
          holder_id: string;
          holder_name: string;
          started_at: Date;
          ended_at: Date | null;
          is_current: boolean;
        }[] = await tx.query(
          `SELECT r.id, r.scope, r.holder_id, p.display_name AS holder_name,
                  r.started_at, r.ended_at, (${currentResponsibility('r')}) AS is_current
           FROM responsibility r
           JOIN participant p ON p.id = r.holder_id
           WHERE r.case_id = $1
           ORDER BY r.started_at DESC, r.id DESC`,
          [caseId],
        );

        const incidenceRows: {
          id: string;
          incidence_kind: string;
          summary: string;
          status: 'open' | 'resolved';
          recorded_at: Date;
          resolved_at: Date | null;
          resolution_note: string | null;
        }[] = await tx.query(
          `SELECT id, incidence_kind, summary, status, recorded_at, resolved_at, resolution_note
           FROM case_incidence
           WHERE case_id = $1
           ORDER BY recorded_at DESC, id DESC`,
          [caseId],
        );

        const docRefRows: {
          id: string;
          space_code: string;
          external_reference: string;
          document_kind: string;
          summary: string | null;
          received_at: Date;
        }[] = await tx.query(
          `SELECT id, space_code, external_reference, document_kind, summary, received_at
           FROM case_institutional_document_ref
           WHERE case_id = $1
           ORDER BY received_at DESC, id DESC`,
          [caseId],
        );

        const references: ReferenceResponse[] = refRows.map((r) => ({
          id: r.id,
          spaceCode: r.space_code,
          originalReference: r.original_reference,
          isPrimary: r.is_primary,
          confirmedAt: new Date(r.confirmed_at).toISOString(),
        }));

        const responsibilityHistory: ResponsibilityHistoryItem[] =
          historyRows.map((h) => ({
            id: h.id,
            scope: h.scope,
            holderId: h.holder_id,
            holderName: h.holder_name,
            startedAt: new Date(h.started_at).toISOString(),
            endedAt: h.ended_at ? new Date(h.ended_at).toISOString() : null,
          }));

        const currentHolders: HolderResponse[] = historyRows
          .filter((h) => h.is_current)
          .map((h) => ({
            participantId: h.holder_id,
            displayName: h.holder_name,
            scope: h.scope,
            startedAt: new Date(h.started_at).toISOString(),
          }));

        const incidences: IncidenceResponse[] = incidenceRows.map((i) => ({
          id: i.id,
          incidenceKind: i.incidence_kind,
          summary: i.summary,
          status: i.status,
          recordedAt: new Date(i.recorded_at).toISOString(),
          resolvedAt: i.resolved_at
            ? new Date(i.resolved_at).toISOString()
            : null,
          resolutionNote: i.resolution_note,
        }));

        const institutionalDocuments: InstitutionalDocumentRefResponse[] =
          docRefRows.map((d) => ({
            id: d.id,
            spaceCode: d.space_code,
            externalReference: d.external_reference,
            documentKind: d.document_kind,
            summary: d.summary,
            receivedAt: new Date(d.received_at).toISOString(),
          }));

        return {
          data: {
            id: caseRow.id,
            classificationCode: caseRow.classification_code,
            operationalSummary: caseRow.operational_summary,
            incorporatedAt: new Date(caseRow.incorporated_at).toISOString(),
            updatedAt: new Date(caseRow.updated_at).toISOString(),
            primaryReference: references.find((r) => r.isPrimary),
            currentHolders,
            readiness: computeReadiness(
              caseRow.classification_code,
              currentHolders,
            ),
            references,
            responsibilityHistory,
            incidences,
            institutionalDocuments,
          },
        };
      },
    );
  }
}
