import {
  decideDocumentReview,
  openVocalReview,
  submitDocument,
  type DocumentAnchorEvidence,
  type ReviewRoute,
} from './document-review.rules';
import {
  findTraceLinks,
  registerSubsanationTrace,
  type DocumentChangeEvidence,
} from './document-subsanation.rules';

const v1 = {
  caseId: 'case-1',
  projectId: 'p1',
  id: 'v1',
  sha256: 'hash-1',
  editRevision: 2,
};
const v2 = { ...v1, id: 'v2', sha256: 'hash-2', editRevision: 0 };
const route: ReviewRoute = {
  kind: 'prior-review',
  basis: 'Fixture BE-011',
  analystId: 'a',
  reviewerId: 'r',
  vocalId: 'v',
};
const at = '2026-12-04T08:00:00.000Z';
const analyst = { actorId: 'a', at };
const reviewer = { actorId: 'r', at };
const vocal = { actorId: 'v', at };
const reviewerTask = { versionId: 'v1', reviewId: 'review-1' };
const vocalTask = { versionId: 'v1', reviewId: 'review-2' };
const anchor = 'section-x';
const anchors: DocumentAnchorEvidence = {
  hasAnchor: (version, id) => version.sha256 === v1.sha256 && id === anchor,
  hasObservationAspect: (version, id, aspect) =>
    anchors.hasAnchor(version, id) && ['fact', 'reason'].includes(aspect),
};
const changes: DocumentChangeEvidence = {
  verifiesChange: (input) =>
    input.successor.sha256 === v2.sha256 &&
    input.changeId === 'c1' &&
    input.aspectId === 'fact',
};
const observation = {
  id: 'o1',
  anchor,
  reason: 'Aclarar el hecho y el fundamento',
  aspectIds: ['fact', 'reason'],
};
const intent = { kind: 'observe', observations: [observation] } as const;
const submit = () =>
  submitDocument(v1, 2, null, route, 'review-1', analyst, anchors, anchor);
const observe = () =>
  decideDocumentReview(submit(), reviewerTask, reviewer, intent, anchors);
const remit = {
  reviewId: vocalTask.reviewId,
  vocalId: vocal.actorId,
  act: reviewer,
};

describe('BE-009b documentary review rules', () => {
  it('enables the Vocal without conforming; remittance and exact-version Vocal decision are distinct', () => {
    const pending = submit();
    expect(() => openVocalReview(pending, v1.id, remit)).toThrow();
    expect(() =>
      decideDocumentReview(
        pending,
        reviewerTask,
        reviewer,
        { kind: 'conform-internally' },
        anchors,
      ),
    ).toThrow();
    const enabled = decideDocumentReview(
      pending,
      reviewerTask,
      reviewer,
      { kind: 'approve-prior' },
      anchors,
    );
    expect(enabled).toMatchObject({
      status: 'vocal-enabled',
      prior: { task: { reviewId: 'review-1' }, act: reviewer },
    });
    expect(enabled).not.toHaveProperty('task');
    expect(() => openVocalReview(enabled, v2.id, remit)).toThrow();
    expect(() =>
      decideDocumentReview(
        enabled,
        vocalTask,
        vocal,
        { kind: 'conform-internally' },
        anchors,
      ),
    ).toThrow();
    const next = openVocalReview(enabled, v1.id, remit);
    expect(
      decideDocumentReview(
        next,
        vocalTask,
        vocal,
        { kind: 'conform-internally' },
        anchors,
      ),
    ).toMatchObject({
      status: 'internally-conforming',
      version: v1,
      decision: vocal,
      prior: { act: reviewer },
    });
  });

  it('permits a direct route only with explicit evidence of reviewer absence; observed Vocal review returns to analyst', () => {
    const direct = {
      kind: 'direct-vocal',
      basis: 'Absence verified by fixture',
      analystId: 'a',
      vocalId: 'v',
      verifiedReviewerAbsence: true,
    } as const;
    const pending = submitDocument(
      v1,
      2,
      null,
      direct,
      'review-2',
      analyst,
      anchors,
    );
    const observed = decideDocumentReview(
      pending,
      vocalTask,
      vocal,
      intent,
      anchors,
    );
    expect(observed).toMatchObject({
      status: 'observed',
      returnedTo: 'analyst',
      observations: [{ versionId: 'v1', reviewId: 'review-2', act: vocal }],
    });
    expect(observed).not.toHaveProperty('prior.task');
    expect(() =>
      submitDocument(
        v1,
        2,
        null,
        { ...direct, basis: '' },
        'review-2',
        analyst,
        anchors,
      ),
    ).toThrow();
  });

  it('rejects stale submission, cross-version decisions, unassigned actors, and unresolved anchors', () => {
    const pending = submit();
    expect(() =>
      submitDocument(v1, 1, null, route, 'retry', analyst, anchors),
    ).toThrow();
    expect(() =>
      submitDocument(v1, 2, pending, route, 'retry', analyst, anchors),
    ).toThrow();
    expect(() =>
      decideDocumentReview(
        pending,
        { ...reviewerTask, versionId: 'v2' },
        reviewer,
        intent,
        anchors,
      ),
    ).toThrow();
    expect(() =>
      decideDocumentReview(pending, reviewerTask, vocal, intent, anchors),
    ).toThrow();
    expect(() =>
      decideDocumentReview(
        pending,
        reviewerTask,
        reviewer,
        {
          kind: 'observe',
          observations: [{ ...observation, anchor: 'unknown' }],
        },
        anchors,
      ),
    ).toThrow();
    expect(pending.status).toBe('pending');
  });

  it('rejects further decisions after either approval or observation has won', () => {
    const first = decideDocumentReview(
      submit(),
      reviewerTask,
      reviewer,
      { kind: 'approve-prior' },
      anchors,
    );
    expect(() =>
      decideDocumentReview(first, reviewerTask, reviewer, intent, anchors),
    ).toThrow();
    expect(() =>
      decideDocumentReview(
        observe(),
        reviewerTask,
        reviewer,
        { kind: 'approve-prior' },
        anchors,
      ),
    ).toThrow();
  });

  const partial = [
    {
      observationId: 'o1',
      attention: 'partial',
      changes: [{ changeId: 'c1', aspectIds: ['fact'] }],
    },
  ] as const;

  it('scopes the evidenced map to exact snapshots and keeps unlinked observations pending after prior approval', () => {
    const enabled = decideDocumentReview(
      submit(),
      reviewerTask,
      reviewer,
      { kind: 'approve-prior' },
      anchors,
    );
    const source = decideDocumentReview(
      openVocalReview(enabled, v1.id, remit),
      vocalTask,
      vocal,
      {
        kind: 'observe',
        observations: [
          observation,
          { ...observation, id: 'o2', aspectIds: ['fact'] },
          { ...observation, id: 'o3' },
        ],
      },
      anchors,
    );
    const verifiesChange = jest.fn(changes.verifiesChange.bind(changes));
    const trace = registerSubsanationTrace(
      source,
      v2,
      [...partial, { ...partial[0], observationId: 'o2', attention: 'total' }],
      { verifiesChange },
    );

    expect(trace).toMatchObject({
      caseId: v1.caseId,
      projectId: v1.projectId,
      sourceReviewId: vocalTask.reviewId,
      sourceVersionId: v1.id,
      sourceEditRevision: v1.editRevision,
      sourceSha256: v1.sha256,
      successorVersionId: v2.id,
      successorEditRevision: v2.editRevision,
      successorSha256: v2.sha256,
      status: 'registered',
      pending: [
        { observationId: 'o1', aspectIds: ['reason'] },
        { observationId: 'o3', aspectIds: ['fact', 'reason'] },
      ],
    });
    expect(verifiesChange).toHaveBeenCalledTimes(2);
    expect(verifiesChange).toHaveBeenCalledWith({
      source: v1,
      successor: v2,
      observation: {
        ...observation,
        reviewId: vocalTask.reviewId,
        versionId: v1.id,
        act: vocal,
      },
      changeId: 'c1',
      aspectId: 'fact',
    });
    expect(findTraceLinks(trace, { changeId: 'c1' })).toEqual([
      ...findTraceLinks(trace, { observationId: 'o1' }),
      ...findTraceLinks(trace, { observationId: 'o2' }),
    ]);
    expect(findTraceLinks(trace, { observationId: 'o3' })).toEqual([]);
    expect(findTraceLinks(trace, { changeId: 'unlinked' })).toEqual([]);
    for (const key of ['prior', 'decision', 'task', 'submitted']) {
      expect(trace).not.toHaveProperty(key);
    }
  });

  it.each([
    ['a linked observation from another review', [{ reviewId: 'foreign' }]],
    [
      'an unlinked observation from another review',
      [{}, { id: 'o2', reviewId: 'foreign' }],
    ],
    [
      'an unlinked observation from another version',
      [{}, { id: 'o2', versionId: v2.id }],
    ],
    ['an ambiguous observation ID', [{}, {}]],
  ] as const)('rejects %s before checking change evidence', (_, overrides) => {
    const source = observe();
    if (source.status !== 'observed')
      throw new Error('Expected observed review.');
    const observations = overrides.map((override) => ({
      ...source.observations[0],
      ...override,
    }));
    const verifiesChange = jest.fn(changes.verifiesChange.bind(changes));

    expect(() =>
      registerSubsanationTrace({ ...source, observations }, v2, partial, {
        verifiesChange,
      }),
    ).toThrow('Invalid observation for subsanation.');
    expect(verifiesChange).not.toHaveBeenCalled();
  });

  it('links both directions, keeping the unresolved aspect and no inherited review', () => {
    const source = observe();
    const trace = registerSubsanationTrace(source, v2, partial, changes);
    expect(trace).toMatchObject({
      sourceVersionId: 'v1',
      successorVersionId: 'v2',
      successorSha256: 'hash-2',
      status: 'registered',
      pending: [{ observationId: 'o1', aspectIds: ['reason'] }],
    });
    expect(findTraceLinks(trace, { observationId: 'o1' })).toEqual(
      findTraceLinks(trace, { changeId: 'c1' }),
    );
    expect(findTraceLinks(trace, { changeId: 'c1' })).toHaveLength(1);
    expect(source).toMatchObject({
      status: 'observed',
      observations: [{ aspectIds: ['fact', 'reason'] }],
    });
    expect(trace).not.toHaveProperty('task');
  });

  it('rejects unsupported total attention and links across snapshots or projects', () => {
    const source = observe();
    expect(() =>
      registerSubsanationTrace(
        source,
        v2,
        [{ ...partial[0], attention: 'total' }],
        changes,
      ),
    ).toThrow();
    expect(() =>
      registerSubsanationTrace(
        source,
        v2,
        [{ ...partial[0], observationId: 'different-o' }],
        changes,
      ),
    ).toThrow();
    expect(() =>
      registerSubsanationTrace(
        source,
        { ...v2, projectId: 'p2' },
        partial,
        changes,
      ),
    ).toThrow();
    expect(() =>
      registerSubsanationTrace(
        source,
        { ...v2, sha256: 'hash-3' },
        partial,
        changes,
      ),
    ).toThrow();
  });
});
