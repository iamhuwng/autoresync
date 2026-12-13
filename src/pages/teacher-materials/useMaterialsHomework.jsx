import React, { useCallback, useMemo, useRef, useState } from 'react';
import { NativeDialog, setNativeDialogAutofocus } from '../../components/assignment/NativeDialog';
import { HomeworkAssignmentFlow } from '../../components/homework/HomeworkAssignmentFlow';
import { toast } from '../../components/modern';
import { getReadingPassageId } from '../../hooks/test/useMaterialSelection';
import { createHomeworkAssignmentViaWorker } from '../../services/homeworkAssignmentClient';
import { notifyCommittedEvent } from '../../services/notificationProducerClient';
import {
  homeworkAssignmentReasonMessage,
  resolveTeacherLobbyAssignability,
} from '../../services/teacherLobbyAssignability';

const homeworkSkillForContentKind = (contentKind) => {
  if (contentKind === 'ielts_listening') {
    return 'listening';
  }
  if (contentKind === 'ielts_writing') {
    return 'writing';
  }
  return 'reading';
};

const getTeacherLobbyHomeworkQuestionCount = (item) => {
  if (Array.isArray(item?.questions)) {
    return item.questions.length;
  }
  if (Array.isArray(item?.sections)) {
    return item.sections.reduce((sum, section) => sum + (section?.questions?.length || 0), 0);
  }
  return Number(item?.questionCount || item?.metadata?.questionCount || 0) || undefined;
};

const toTeacherLobbyHomeworkMaterial = (item, contentRef) => ({
  id: contentRef.contentId,
  title: contentRef.title || item?.metadata?.title || item?.title || 'Untitled material',
  type: contentRef.contentKind === 'thcs_test' ? 'thcs-test' : 'test',
  skill: homeworkSkillForContentKind(contentRef.contentKind),
  questionCount: getTeacherLobbyHomeworkQuestionCount(item),
  duration: item?.duration || item?.metadata?.duration || item?.durationMinutes,
  timerMode: item?.metadata?.timerMode,
  versionKey: item?._changelog ? Object.keys(item._changelog).pop() : undefined,
  soloConfig: item?.soloConfig,
  testType: item?.testType,
  gradeLevel: item?.metadata?.gradeLevel,
  isPublicLibrary: item?.isPublic === true || item?.isPublicLibrary === true,
});

const getBatchAudienceLabel = (target) => {
  switch (target?.type) {
    case 'class':
      return target.className || 'Selected class';
    case 'course':
      return target.courseName || 'Selected course';
    case 'group':
      return target.groupName || 'Selected group';
    case 'students': {
      const count = target.studentIds.length;
      return `${count} selected ${count === 1 ? 'student' : 'students'}`;
    }
    default:
      return null;
  }
};

export function useMaterialsHomework({ clearSelection, trackAction }) {
  const [thcsRequest, setThcsRequest] = useState(null);
  const [readingPassageHomeworkRequest, setReadingPassageHomeworkRequest] = useState(null);
  const [standardHomeworkRequest, setStandardHomeworkRequest] = useState(null);
  const [bulkHomework, setBulkHomework] = useState(null);
  const [batchChoice, setBatchChoice] = useState(null);
  // Keep submission progress when the wizard closes while Materials is still open.
  const dismissedBatches = useRef(new Map());
  const bulkHomeworkTarget = useRef(null);
  const bulkHomeworkNoticeChain = useRef(Promise.resolve());

  const openBulkHomework = useCallback((items) => {
    const selectionKey = JSON.stringify(items.map(({ contentRef }) => (
      `${contentRef.contentKind}:${contentRef.contentId}`
    )).sort());
    const dismissed = dismissedBatches.current.get(selectionKey);
    const fresh = {
      selectionKey,
      items,
      totalCount: items.length,
      noticeState: { noticeWarningShown: false },
    };
    if (dismissed) {
      if (dismissed.uncertainError) {
        toast.error(dismissed.uncertainError);
      }
      setBatchChoice({ dismissed, fresh });
      return;
    }

    bulkHomeworkTarget.current = null;
    setBulkHomework(fresh);
  }, []);

  const closeBatchChoice = () => {
    trackAction('dismissMaterialsHomeworkBatchChoice');
    setBatchChoice(null);
  };

  const openChosenBatch = (batch) => {
    bulkHomeworkTarget.current = batch.target ?? null;
    setBatchChoice(null);
    setBulkHomework(batch);
  };

  const assignUseAsIs = useCallback((test) => {
    const assignability = resolveTeacherLobbyAssignability(test, { family: 'test' });
    if (!assignability.assignable || !assignability.contentRef) {
      toast.error(homeworkAssignmentReasonMessage(assignability.reasonCode));
      return;
    }
    setThcsRequest({
      ...test,
      _assignmentContentRef: assignability.contentRef,
    });
  }, []);

  const assignReadingPassage = useCallback((passage, providedAssignability) => {
    const materialId = getReadingPassageId(passage);
    const assignability = providedAssignability || resolveTeacherLobbyAssignability(passage, { family: 'reading_passage' });
    if (!assignability.assignable || !assignability.contentRef) {
      toast.error(homeworkAssignmentReasonMessage(assignability.reasonCode));
      return;
    }

    trackAction('assignReadingPassageHomework', { materialId, source: 'teacher_materials_reading_passage_row' });
    trackAction('teacher_materials_reading_passage_assigned', {
      materialId,
      source: 'teacher_materials_reading_passage_row',
    });
    setReadingPassageHomeworkRequest({
      mode: 'single',
      passages: [passage],
      contentRef: assignability.contentRef,
    });
  }, [trackAction]);

  const createTeacherLobbyHomeworkAssignment = useCallback(async (input) => {
    try {
      const assignmentId = await createHomeworkAssignmentViaWorker(input);
      toast.success('Homework assignment created.');
      return assignmentId;
    } catch (error) {
      const reasonCode = error?.reasonCode;
      toast.error(homeworkAssignmentReasonMessage(reasonCode));
      throw error;
    }
  }, []);

  const assignAssessment = useCallback((item, providedAssignability) => {
    const assignability = providedAssignability || resolveTeacherLobbyAssignability(item, { family: 'test' });

    if (!assignability.assignable || !assignability.contentRef) {
      toast.error(homeworkAssignmentReasonMessage(assignability.reasonCode));
      return;
    }

    trackAction('assignHomework', {
      materialId: assignability.contentRef.contentId,
      contentKind: assignability.contentRef.contentKind,
      source: 'teacher_lobby_test_row',
    });

    if (assignability.flow === 'thcs') {
      setThcsRequest({
        ...item,
        _assignmentContentRef: assignability.contentRef,
      });
      return;
    }

    setStandardHomeworkRequest({
      material: item,
      contentRef: assignability.contentRef,
    });
  }, [trackAction]);

  const assignSelectedAssessments = useCallback((selectedTests, assignableSelectedTests) => {
    if (selectedTests.length === 0 || assignableSelectedTests.length !== selectedTests.length) {
      toast.error('Only assignable materials can be selected for homework.');
      return;
    }

    trackAction('assignSelectedMaterials', {
      count: selectedTests.length,
      materialKind: 'test',
      source: 'teacher_materials_selection_toolbar',
    });

    if (selectedTests.length > 1) {
      const items = assignableSelectedTests.map(({ item, assignability }) => ({
        kind: 'test',
        item,
        contentRef: assignability.contentRef,
      }));
      openBulkHomework(items);
      return;
    }

    const { item, assignability } = assignableSelectedTests[0];
    assignAssessment(item, assignability);
  }, [assignAssessment, openBulkHomework, trackAction]);

  const assignSelectedPassages = useCallback((selectedReadingPassages, assignableSelectedReadingPassages) => {
    if (selectedReadingPassages.length === 0) {
      return;
    }

    if (assignableSelectedReadingPassages.length !== selectedReadingPassages.length) {
      toast.error('Only published, student-safe Reading Passages can be assigned.');
      return;
    }

    trackAction('assignSelectedReadingPassages', {
      passageIds: selectedReadingPassages.map((passage) => getReadingPassageId(passage)),
      source: 'teacher_materials_reading_passage_selection_toolbar',
    });
    trackAction('assignSelectedMaterials', {
      count: selectedReadingPassages.length,
      materialKind: 'reading-passage',
      source: 'teacher_materials_selection_toolbar',
    });
    trackAction(
      selectedReadingPassages.length === 1
        ? 'teacher_materials_reading_passage_assigned'
        : 'teacher_materials_reading_passage_set_assigned',
      {
        passageCount: selectedReadingPassages.length,
        source: 'teacher_materials_reading_passage_selection_toolbar',
      },
    );
    if (selectedReadingPassages.length === 1) {
      setReadingPassageHomeworkRequest({
        passages: selectedReadingPassages,
        contentRef: assignableSelectedReadingPassages[0]?.assignability.contentRef,
      });
      return;
    }

    const items = assignableSelectedReadingPassages.map(({ item, assignability }) => ({
      kind: 'reading-passage',
      item,
      contentRef: assignability.contentRef,
    }));
    openBulkHomework(items);
  }, [openBulkHomework, trackAction]);

  const toReadingPassageHomeworkCandidate = useCallback((passage) => ({
    materialId: getReadingPassageId(passage),
    title: passage?.title || 'Untitled Reading Passage',
    questionCount: passage?.questionCount ?? 0,
    testTypeIds: passage?.testTypeIds ?? passage?.testTypes?.map((testType) => testType.testTypeId) ?? [],
    sourceOrderDisplay: passage?.sourceOrderDisplay,
    sourceFullTestTitle: passage?.sourceFullTestTitle,
    publishedSnapshotVersionId: passage?.publishedSnapshotVersionId ?? passage?.metadata?.publishedSnapshotVersionId,
    hasStudentSafeProjection: passage?.hasStudentSafeProjection === true,
    accessible: passage?.accessible === true &&
      Boolean(passage?.publishedSnapshotVersionId ?? passage?.metadata?.publishedSnapshotVersionId) &&
      passage?.hasStudentSafeProjection === true &&
      passage?.archived !== true,
    archived: passage?.archived === true,
  }), []);

  const enqueueBulkHomeworkNotice = useCallback((homeworkId, noticeState) => {
    bulkHomeworkNoticeChain.current = bulkHomeworkNoticeChain.current
      .catch(() => undefined)
      .then(async () => {
        try {
          const result = await notifyCommittedEvent({ eventKind: 'thcs-homework-assigned', homeworkId });
          const incomplete = result?.status === 'failed' || result?.status === 'unknown'
            || Number(result?.failed) > 0 || Number(result?.unknown) > 0 || Number(result?.unattempted) > 0;
          if (incomplete && !noticeState.noticeWarningShown) {
            noticeState.noticeWarningShown = true;
            toast.warning('Some student homework notices could not be delivered.');
          }
        } catch (error) {
          if (!noticeState.noticeWarningShown) {
            noticeState.noticeWarningShown = true;
            toast.warning('Some student homework notices could not be delivered.');
          }
          console.warn('[Homework] Assignment notification failed:', error);
        }
      });
  }, []);

  const mapBulkHomeworkItemToModalProps = useCallback((currentItem) => {
    if (currentItem.kind === 'reading-passage') {
      return {
        preselectedReadingPassage: toReadingPassageHomeworkCandidate(currentItem.item),
        preselectedContentRef: currentItem.contentRef,
        preselectedMaterialFilter: 'reading-passage',
      };
    }

    return {
      preselectedMaterialId: currentItem.contentRef.contentId,
      preselectedMaterial: toTeacherLobbyHomeworkMaterial(currentItem.item, currentItem.contentRef),
      preselectedMaterialFilter: currentItem.contentRef.contentKind === 'thcs_test'
        ? 'thcs-test'
        : 'test',
      preselectedContentRef: currentItem.contentRef,
    };
  }, [toReadingPassageHomeworkCandidate]);

  const homeworkFlowIntent = useMemo(() => {
    if (readingPassageHomeworkRequest) {
      return {
        kind: 'material',
        readingPassage: toReadingPassageHomeworkCandidate(
          readingPassageHomeworkRequest.passages[0],
        ),
        contentRef: readingPassageHomeworkRequest.contentRef,
        createHomeworkAssignment: readingPassageHomeworkRequest.contentRef
          ? createTeacherLobbyHomeworkAssignment
          : undefined,
      };
    }

    if (standardHomeworkRequest?.contentRef) {
      return {
        kind: 'material',
        materialId: standardHomeworkRequest.contentRef.contentId,
        material: toTeacherLobbyHomeworkMaterial(
          standardHomeworkRequest.material,
          standardHomeworkRequest.contentRef,
        ),
        materialFilter: standardHomeworkRequest.contentRef.contentKind === 'thcs_test'
          ? 'thcs-test'
          : 'test',
        contentRef: standardHomeworkRequest.contentRef,
        createHomeworkAssignment: createTeacherLobbyHomeworkAssignment,
      };
    }

    if (bulkHomework) {
      return {
        kind: 'batch',
        items: bulkHomework.items,
        audience: bulkHomework.target
          ? { mode: 'preselected', target: bulkHomework.target, locked: true }
          : undefined,
        mapItemToModalProps: mapBulkHomeworkItemToModalProps,
        submitItem: (input) => {
          bulkHomeworkTarget.current ??= input.target;
          return createTeacherLobbyHomeworkAssignment(input);
        },
        onItemCommitted: (homeworkId, input) => {
          if (input.materialType === 'thcs-test') {
            enqueueBulkHomeworkNotice(homeworkId, bulkHomework.noticeState);
          }
        },
      };
    }

    if (thcsRequest) {
      const thcsItem = thcsRequest;
      const thcsContentRef = thcsItem._assignmentContentRef || {
        contentKind: 'thcs_test',
        contentId: thcsItem.id,
        title: thcsItem.metadata?.title || thcsItem.title || 'Untitled THCS Test',
      };
      return {
        kind: 'material',
        materialId: thcsContentRef.contentId,
        material: toTeacherLobbyHomeworkMaterial(thcsItem, thcsContentRef),
        materialFilter: 'thcs-test',
        contentRef: thcsContentRef,
        createHomeworkAssignment: createTeacherLobbyHomeworkAssignment,
      };
    }

    return null;
  }, [
    bulkHomework,
    createTeacherLobbyHomeworkAssignment,
    enqueueBulkHomeworkNotice,
    mapBulkHomeworkItemToModalProps,
    thcsRequest,
    readingPassageHomeworkRequest,
    standardHomeworkRequest,
    toReadingPassageHomeworkCandidate,
  ]);

  const handleHomeworkFlowFinish = useCallback((result) => {
    if (readingPassageHomeworkRequest) {
      setReadingPassageHomeworkRequest(null);
      if (result.status === 'committed') {
        clearSelection();
      }
      return;
    }

    if (standardHomeworkRequest) {
      setStandardHomeworkRequest(null);
      return;
    }

    if (bulkHomework) {
      if (result.status === 'committed') {
        dismissedBatches.current.delete(bulkHomework.selectionKey);
        toast.success(`Created ${bulkHomework.totalCount} homework assignments.`);
        clearSelection();
      } else if (result.status === 'partial') {
        dismissedBatches.current.set(bulkHomework.selectionKey, {
          ...bulkHomework,
          items: bulkHomework.items.slice(result.committedIds.length),
          target: bulkHomeworkTarget.current,
          uncertainError: result.uncertain ? result.error : undefined,
        });
      }
      setBulkHomework(null);
      return;
    }

    if (thcsRequest) {
      setThcsRequest(null);
    }
  }, [
    bulkHomework,
    clearSelection,
    thcsRequest,
    readingPassageHomeworkRequest,
    standardHomeworkRequest,
  ]);

  const previousBatch = batchChoice?.dismissed;
  const previousAudience = getBatchAudienceLabel(previousBatch?.target);

  return {
    assignAssessment,
    assignReadingPassage,
    assignSelectedAssessments,
    assignSelectedPassages,
    assignUseAsIs,
    overlay: (
      <>
        {previousBatch && (
          <NativeDialog opened onClose={closeBatchChoice} title="Previous homework batch">
            <p className="assignment-dialog__text">
              {previousBatch.uncertainError || (
                <>{previousBatch.totalCount - previousBatch.items.length} of {previousBatch.totalCount} assignments were created.</>
              )}
            </p>
            {previousAudience && (
              <p className="assignment-dialog__text">Original audience: {previousAudience}</p>
            )}
            <p className="assignment-dialog__text">
              {previousBatch.uncertainError
                ? 'After checking Homework, you can choose recipients for a new assignment from your current selection.'
                : 'Resume with only the remaining materials for the original audience, or choose recipients for all selected materials in a new assignment.'}
            </p>
            <div className="assignment-dialog__footer" style={{ flexWrap: 'wrap' }}>
              <button
                ref={setNativeDialogAutofocus}
                type="button"
                className="assignment-dialog__btn assignment-dialog__btn--secondary"
                onClick={closeBatchChoice}
              >
                Cancel
              </button>
              <button
                type="button"
                className="assignment-dialog__btn assignment-dialog__btn--secondary"
                onClick={() => {
                  trackAction('startNewMaterialsHomeworkBatch', {
                    count: batchChoice.fresh.totalCount,
                    previousOutcomeUncertain: Boolean(previousBatch.uncertainError),
                  });
                  openChosenBatch(batchChoice.fresh);
                }}
              >
                {previousBatch.uncertainError ? 'I checked Homework. Start new assignment' : 'Start new assignment'}
              </button>
              {!previousBatch.uncertainError && (
                <button
                  type="button"
                  className="assignment-dialog__btn assignment-dialog__btn--primary"
                  onClick={() => {
                    trackAction('resumeMaterialsHomeworkBatch', { count: previousBatch.items.length });
                    openChosenBatch(previousBatch);
                  }}
                >
                  Resume remaining
                </button>
              )}
            </div>
          </NativeDialog>
        )}
        <HomeworkAssignmentFlow intent={homeworkFlowIntent} onFinish={handleHomeworkFlowFinish} />
      </>
    ),
  };
}
