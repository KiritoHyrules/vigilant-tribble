import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { NotFoundException } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { databaseOptions } from '../src/database/database.options';
import { DocumentPersistenceService } from '../src/modules/documents/document-persistence.service';
import type {
  DocumentReviewAudit,
  ExactDocumentReview,
} from '../src/modules/documents/document-review.ports';
import type { DocumentReview } from '../src/modules/documents/document-review.rules';
import {
  DocumentReviewService,
  markExactDocumentSubmitted,
} from '../src/modules/documents/document-review.service';
import { prepareSubsanationTrace } from '../src/modules/documents/document-subsanation.plan';
import type { DocumentChangeEvidence } from '../src/modules/documents/document-subsanation.rules';

const port = process.env.TRASU_TEST_DOCUMENT_REVIEW_PORT;
const database = 'trasu_i4_be009b_test';
const pdf = (label: string) => Buffer.from(`%PDF-1.7\n% ${label}\n%%EOF\n`);
const latch = () => {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
};

(port ? describe : describe.skip)(
  'BE-009b core on disposable PostgreSQL',
  () => {
    let db: DataSource;
    let documents: DocumentPersistenceService;

    beforeAll(async () => {
      const password = process.env.TRASU_TEST_DOCUMENT_REVIEW_PASSWORD;
      if (!password || !port || !/^\d{1,5}$/.test(port))
        throw new Error('Provide the dedicated test connection.');
      db = new DataSource(
        databaseOptions({
          POSTGRES_HOST: '127.0.0.1',
          POSTGRES_PORT: Number(port),
          POSTGRES_DB: database,
          POSTGRES_USER: 'trasu_i4_test',
          POSTGRES_PASSWORD: password,
        }),
      );
      await db.initialize();
      const [{ marker }]: { marker: string | null }[] = await db.query(
        `SELECT shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname=current_database()`,
      );
      if (marker !== 'trasu:disposable-be009b')
        throw new Error('Refusing to write to an unmarked test database.');
      expect(
        db.migrations.map((migration) => migration.constructor.name),
      ).not.toContainEqual(expect.stringMatching(/179594/));
      await db.runMigrations();
      const schema = readFileSync(
        resolve(
          __dirname,
          '../src/database/proposals/1795940000000-DocumentReviewCore.sql',
        ),
        'utf8',
      );
      await db.transaction(async (tx) => {
        await tx.query(schema);
        await tx.query(
          'CREATE TABLE test_review_evidence (review_id uuid PRIMARY KEY, occurred_at timestamptz NOT NULL)',
        );
      });
      documents = new DocumentPersistenceService(db, {
        assertStructure: () => Promise.resolve(),
      });
    }, 30_000);

    afterAll(async () => {
      if (db?.isInitialized) await db.destroy();
    });

    async function draft() {
      const actor = { id: randomUUID(), roles: [] };
      const caseId = randomUUID();
      const reviewId = randomUUID();
      await db.query('INSERT INTO case_record(id) VALUES ($1)', [caseId]);
      await db.query(
        "INSERT INTO participant(id, display_name) VALUES ($1, 'Review fixture')",
        [actor.id],
      );
      const version = await documents.createInitial(
        caseId,
        actor.id,
        pdf('original'),
      );
      const target: ExactDocumentReview = {
        caseId,
        projectId: version.project_id,
        id: version.id,
        reviewId,
        editRevision: version.edit_revision,
        sha256: version.content_sha256.toString('hex'),
      };
      return { actor, target };
    }

    async function insertReview(
      tx: EntityManager,
      target: ExactDocumentReview,
      actorId: string,
      stage = 'reviewer',
    ) {
      const at = await markExactDocumentSubmitted(tx, target);
      const [{ id }]: { id: string }[] = await tx.query(
        `INSERT INTO document_review_submission (version_id, edit_revision, content_sha256, submitted_at, submitted_by)
       VALUES ($1,$2,decode($3,'hex'),$4,$5) RETURNING id`,
        [target.id, target.editRevision, target.sha256, at, actorId],
      );
      await tx.query(
        `INSERT INTO document_review (id, submission_id, stage, assigned_to, opened_at, opened_by)
       VALUES ($1,$2,$3,$4,$5,$4)`,
        [target.reviewId, id, stage, actorId, at],
      );
      return id;
    }

    async function submitted(stage = 'reviewer') {
      const { actor, target } = await draft();
      const submissionId = await db.transaction((tx) =>
        insertReview(tx, target, actor.id, stage),
      );
      return { actor, target, submissionId };
    }

    async function backendPid(tx: EntityManager) {
      const [{ pid }]: { pid: number }[] = await tx.query(
        'SELECT pg_backend_pid() AS pid',
      );
      return pid;
    }

    const persistEvidence: DocumentReviewAudit['recordPriorApproval'] = async (
      reference,
      tx,
    ) => {
      await tx.query('INSERT INTO test_review_evidence VALUES ($1,$2)', [
        reference.reviewId,
        reference.occurredAt,
      ]);
    };

    async function waitForBlockedConnection(blocker: number) {
      for (let step = 0; step < 100; step++) {
        const [{ blocked }]: { blocked: boolean }[] = await db.query(
          `SELECT EXISTS(SELECT 1 FROM pg_stat_activity
         WHERE datname=current_database() AND $1=ANY(pg_blocking_pids(pid))) AS blocked`,
          [blocker],
        );
        if (blocked) return;
        await delay(20);
      }
      throw new Error('The concurrent writer did not block in PostgreSQL.');
    }

    it('commits only one competing approval, with exact references and the same timestamp as evidence', async () => {
      const { actor, target, submissionId } = await submitted();
      const entered = latch();
      const release = latch();
      let blocker = 0;
      const recordPriorApproval = jest.fn(
        async (...[reference, tx]: Parameters<typeof persistEvidence>) => {
          await persistEvidence(reference, tx);
          blocker = await backendPid(tx);
          entered.open();
          await release.wait;
        },
      );
      const service = new DocumentReviewService(
        db,
        { assertPriorApproval: async () => {} },
        { recordPriorApproval },
      );
      const first = service.approvePrior(actor, target);
      const results = (async () => {
        await Promise.race([entered.wait, first]);
        const both = Promise.allSettled([
          first,
          service.approvePrior(actor, target),
        ]);
        try {
          await waitForBlockedConnection(blocker);
        } finally {
          release.open();
        }
        return both;
      })();
      const [winner, loser] = await results;
      expect(winner).toMatchObject({
        status: 'fulfilled',
        value: { kind: 'approve-prior', reviewId: target.reviewId },
      });
      expect(loser).toMatchObject({
        status: 'rejected',
        reason: { status: 409 },
      });
      const [decision]: { decided_at: string }[] = await db.query(
        'SELECT decided_at::text FROM document_review_decision WHERE review_id=$1',
        [target.reviewId],
      );
      expect(recordPriorApproval).toHaveBeenCalledTimes(1);
      await expect(
        db.query(
          'SELECT occurred_at::text FROM test_review_evidence WHERE review_id=$1',
          [target.reviewId],
        ),
      ).resolves.toEqual([{ occurred_at: decision.decided_at }]);
      expect(recordPriorApproval).toHaveBeenCalledWith(
        {
          ...target,
          submissionId,
          actorId: actor.id,
          occurredAt: decision.decided_at,
        },
        expect.anything(),
      );
      await expect(
        db.query('SELECT id FROM document_review WHERE submission_id=$1', [
          submissionId,
        ]),
      ).resolves.toEqual([{ id: target.reviewId }]);
    });

    it('rolls back audit failure and rejects absent authority, wrong snapshot and the wrong stage', async () => {
      const { actor, target } = await submitted();
      const vocal = await submitted('vocal');
      const recordPriorApproval = jest.fn(
        async (...args: Parameters<typeof persistEvidence>) => {
          await persistEvidence(...args);
          throw new Error('fixture audit error');
        },
      );
      const service = new DocumentReviewService(
        db,
        {
          assertPriorApproval: (current) =>
            current.id === actor.id
              ? Promise.resolve()
              : Promise.reject(new NotFoundException()),
        },
        { recordPriorApproval },
      );
      await expect(
        service.approvePrior({ ...actor, id: randomUUID() }, target),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        service.approvePrior(actor, { ...target, sha256: '00'.repeat(32) }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        service.approvePrior(actor, {
          ...target,
          reviewId: vocal.target.reviewId,
        }),
      ).rejects.toMatchObject({ status: 404 });
      const vocalService = new DocumentReviewService(
        db,
        { assertPriorApproval: async () => {} },
        { recordPriorApproval },
      );
      await expect(
        vocalService.approvePrior(vocal.actor, vocal.target),
      ).rejects.toMatchObject({ status: 409 });
      await expect(service.approvePrior(actor, target)).rejects.toMatchObject({
        status: 503,
      });
      expect(recordPriorApproval).toHaveBeenCalledTimes(1);
      await expect(
        db.query(
          'SELECT review_id FROM test_review_evidence WHERE review_id=$1',
          [target.reviewId],
        ),
      ).resolves.toEqual([]);
      await expect(
        db.query(
          'SELECT review_id FROM document_review_decision WHERE review_id IN ($1,$2)',
          [target.reviewId, vocal.target.reviewId],
        ),
      ).resolves.toEqual([]);
      await expect(
        new DocumentReviewService(
          db,
          { assertPriorApproval: async () => {} },
          {
            recordPriorApproval: async () => {},
          },
        ).approvePrior(actor, target),
      ).resolves.toMatchObject({ kind: 'approve-prior' });
      await expect(
        db.query('DELETE FROM document_review_decision WHERE review_id=$1', [
          target.reviewId,
        ]),
      ).rejects.toMatchObject({ code: '23514' });
    });

    it('locks exact bytes against a concurrent edit and preserves the submission history', async () => {
      const { actor, target } = await draft();
      const entered = latch();
      const release = latch();
      let blocker = 0;
      const submitting = db.transaction(async (tx) => {
        blocker = await backendPid(tx);
        const submissionId = await insertReview(tx, target, actor.id);
        entered.open();
        await release.wait;
        return submissionId;
      });
      await Promise.race([entered.wait, submitting]);
      const both = Promise.allSettled([
        submitting,
        documents.edit(target.projectId, target.id, 0, pdf('replacement')),
      ]);
      try {
        await waitForBlockedConnection(blocker);
      } finally {
        release.open();
      }
      const [winner, loser] = await both;
      expect(winner.status).toBe('fulfilled');
      expect(loser).toMatchObject({
        status: 'rejected',
        reason: { status: 409 },
      });
      await expect(
        documents.readExact(target.projectId, target.id),
      ).resolves.toMatchObject({
        content: pdf('original'),
        edit_revision: 0,
        content_sha256: Buffer.from(target.sha256, 'hex'),
      });
      await expect(
        db.transaction((tx) => markExactDocumentSubmitted(tx, target)),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        db.query('DELETE FROM document_version WHERE id=$1', [target.id]),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        db.query('DELETE FROM document_review_submission WHERE version_id=$1', [
          target.id,
        ]),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        db.query(
          `INSERT INTO document_review_submission (version_id, edit_revision, content_sha256, submitted_at, submitted_by)
       SELECT id, edit_revision+1, content_sha256, submitted_at, $2 FROM document_version WHERE id=$1`,
          [target.id, actor.id],
        ),
      ).rejects.toMatchObject({ code: '23503' });
    });

    it('rejects a stale submission when an edit wins the database lock first', async () => {
      const { target } = await draft();
      const entered = latch();
      const release = latch();
      let blocker = 0;
      const editing = db.transaction(async (tx) => {
        blocker = await backendPid(tx);
        await documents.edit(
          target.projectId,
          target.id,
          0,
          pdf('new draft'),
          tx,
        );
        entered.open();
        await release.wait;
      });
      await Promise.race([entered.wait, editing]);
      const both = Promise.allSettled([
        editing,
        db.transaction((tx) => markExactDocumentSubmitted(tx, target)),
      ]);
      try {
        await waitForBlockedConnection(blocker);
      } finally {
        release.open();
      }
      expect(await both).toMatchObject([
        { status: 'fulfilled' },
        { status: 'rejected', reason: { status: 409 } },
      ]);
      await expect(
        documents.readExact(target.projectId, target.id),
      ).resolves.toMatchObject({
        content: pdf('new draft'),
        edit_revision: 1,
        submitted_at: null,
      });
    });

    it('prepares partial coverage against exact stored snapshots, without persisting P-02 facts', async () => {
      const { actor, target } = await submitted();
      const unrelated = await draft();
      const act = { actorId: actor.id, at: '2026-12-04T00:00:00Z' };
      const observed: Extract<DocumentReview, { status: 'observed' }> = {
        status: 'observed',
        version: target,
        submitted: act,
        returnedTo: 'analyst',
        task: {
          reviewId: target.reviewId,
          stage: 'reviewer',
          opened: act,
          assigneeId: actor.id,
        },
        route: {
          kind: 'prior-review',
          basis: 'Fixture',
          analystId: actor.id,
          reviewerId: actor.id,
          vocalId: randomUUID(),
        },
        observations: [
          {
            id: 'O1',
            anchor: 'A1',
            reason: 'Fixture',
            aspectIds: ['A', 'B'],
            reviewId: target.reviewId,
            versionId: target.id,
            act,
          },
        ],
      };
      const changes = [
        {
          observationId: 'O1',
          attention: 'partial' as const,
          changes: [{ changeId: 'C1', aspectIds: ['A'] }],
        },
      ];
      const [{ id, sha256 }]: { id: string; sha256: string }[] = await db.query(
        `INSERT INTO document_version (project_id, version_number, content, author_id) VALUES ($1, 2, $2, $3)
       RETURNING id, encode(content_sha256,'hex') AS sha256`,
        [target.projectId, pdf('successor'), actor.id],
      );
      const matchesSnapshot: DocumentChangeEvidence['verifiesChange'] = ({
        successor,
      }) => successor.sha256 === sha256;
      const evidence = { verifiesChange: jest.fn(matchesSnapshot) };
      await expect(
        db.transaction((tx) =>
          prepareSubsanationTrace(
            tx,
            observed,
            unrelated.target.id,
            changes,
            evidence,
          ),
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        db.transaction((tx) =>
          prepareSubsanationTrace(tx, observed, id, changes, evidence),
        ),
      ).resolves.toMatchObject({
        sourceVersionId: target.id,
        successorVersionId: id,
        successorSha256: sha256,
        successorEditRevision: 0,
        links: [{ changeId: 'C1', observationId: 'O1', aspectIds: ['A'] }],
        pending: [{ observationId: 'O1', aspectIds: ['B'] }],
      });
      await documents.edit(target.projectId, id, 0, pdf('different successor'));
      await expect(
        db.transaction((tx) =>
          prepareSubsanationTrace(tx, observed, id, changes, evidence),
        ),
      ).rejects.toMatchObject({ status: 400 });
      expect(evidence.verifiesChange).toHaveBeenCalledTimes(1);
    });
  },
);
