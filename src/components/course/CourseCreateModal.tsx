import { CourseDialogFeedback } from './CourseDialogFeedback';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import React, { useEffect, useState, useRef } from 'react';
import { IconBook2 } from '@tabler/icons-react';
import { NativeDialog } from '../assignment/NativeDialog';
import { toast } from '../modern/ToastNotification';
import {
  createCourse,
  updateCourse,
  generateCourseCode,
  validateCourseCode,
  requestCourseType,
  getCourseTypes,
} from '../../services/courseManager';
import type { Course, CourseVisibility } from '../../types/course.types';
import { useAuth } from '../../hooks/useAuth';
import './CourseSubsurfaces.css';
interface CourseCreateModalProps {
  opened: boolean;
  onClose: () => void;
  onSuccess: () => void;
  courseToEdit?: Course | null;
}
const defaults = ['IELTS', 'TOEIC', 'THCS', 'THPT', 'Communicative'];
export const CourseCreateModal: React.FC<CourseCreateModalProps> = (props) => {
  const { user } = useAuth();
  return props.opened && user?.uid ? (
    <CourseForm key={user.uid + ':' + (props.courseToEdit?.id || '')} {...props} uid={user.uid} />
  ) : null;
};
function CourseForm({
  opened,
  onClose,
  onSuccess,
  courseToEdit,
  uid,
}: CourseCreateModalProps & { uid: string }) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.courses, { trackPageView: false });
  const revision = useRef(0);
  const active = useRef(true);
  const [validationError, setValidationError] = useState('');
  const [name, setName] = useState(courseToEdit?.name ?? '');
  const [code, setCode] = useState(() => courseToEdit?.code ?? generateCourseCode('IELTS'));
  const [type, setType] = useState(courseToEdit?.type ?? 'IELTS');
  const [durationValue, setDurationValue] = useState(courseToEdit?.duration.value ?? 3);
  const [durationUnit, setDurationUnit] = useState<'days' | 'months' | 'years'>(
    courseToEdit?.duration.unit ?? 'months',
  );
  const [visibility, setVisibility] = useState<CourseVisibility>(courseToEdit?.visibility ?? 'private');
  const [description, setDescription] = useState(courseToEdit?.description ?? '');
  const [entranceRequirements, setEntranceRequirements] = useState(
    courseToEdit?.entranceRequirements ?? '',
  );
  const [graduateTarget, setGraduateTarget] = useState(courseToEdit?.graduateTarget ?? '');
  const [note, setNote] = useState(courseToEdit?.note ?? '');
  const [types, setTypes] = useState(defaults);
  const [requesting, setRequesting] = useState(false);
  const [newType, setNewType] = useState('');
  const [busy, setBusy] = useState(false);
  const [codeValid, setCodeValid] = useState<boolean | null>(null);
  useEffect(() => {
    active.current = true;
    getCourseTypes()
      .then(
        (rows) =>
          active.current && setTypes(Array.from(new Set([...defaults, ...rows.map((row) => row.name)]))),
      )
      .catch(() => {
        if (active.current) setTypes(defaults);
      });
    return () => {
      active.current = false;
      revision.current++;
    };
  }, []);
  async function checkCode() {
    const id = ++revision.current;
    const value = code.trim();
    setValidationError('');
    try {
      const valid =
        value.length >= 5 && (courseToEdit?.code === value || (await validateCourseCode(value)));
      if (revision.current !== id) return false;
      setCodeValid(valid);
      return valid;
    } catch {
      if (revision.current === id) setValidationError('Cannot verify the code. Please retry.');
      return false;
    }
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setValidationError('');
    setBusy(true);
    try {
      if (requesting) {
        if (newType.trim().length < 2) return setValidationError('Type name too short');
        trackAction('requestCourseType');
        const result = await requestCourseType(uid, newType.trim());
        if (!active.current) return;
        if (!result.success) throw new Error(result.error || 'Could not request course type.');
        toast.success('Course type requested. Please wait for approval.');
        setRequesting(false);
        setNewType('');
        return;
      }
      if (name.trim().length < 3) return setValidationError('Name must be at least 3 characters');
      if (!Number.isInteger(durationValue) || durationValue < 1)
        return setValidationError('Duration must be positive');
      if (!(await checkCode()) || !active.current) return;
      const data = {
        name: name.trim(),
        code: code.trim(),
        type,
        duration: { value: durationValue, unit: durationUnit },
        visibility,
        description,
        entranceRequirements,
        graduateTarget,
        note,
      };
      trackAction(courseToEdit ? 'editCourse' : 'createCourse');
      const result = courseToEdit
        ? await updateCourse(courseToEdit.id, data)
        : await createCourse({ ...data, ownerId: uid }, uid);
      if (!active.current) return;
      if (!result.success) throw new Error(result.error || 'Could not save course.');
      toast.success(courseToEdit ? 'Course updated successfully.' : 'Course created successfully.');
      onSuccess();
      onClose();
    } catch (error) {
      if (active.current) toast.error(error instanceof Error ? error.message : 'Operation failed.');
    } finally {
      if (active.current) setBusy(false);
    }
  }
  return (
    <NativeDialog
      opened={opened}
      onClose={onClose}
      title={courseToEdit ? 'Edit Course' : 'Create New Course'}
      icon={<IconBook2 size={20} aria-hidden="true" />}
      busy={busy}
      className="teacher-modal-dialog"
    >
      <CourseDialogFeedback />
      <form noValidate onSubmit={submit} className="course-subsurface">
        <fieldset className="course-fields" disabled={busy}>
          <label>
            Course Name
            <input
              className="course-subsurface__input"
              placeholder="e.g. IELTS Intensive"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            Course Type
            <select
              className="course-subsurface__select"
              value={requesting ? 'request_new' : type}
              onChange={(e) => {
                revision.current++;
                const value = e.target.value;
                setValidationError('');
                setCodeValid(null);
                setRequesting(value === 'request_new');
                if (value === 'request_new') return;
                setType(value);
                if (!courseToEdit) setCode(generateCourseCode(value));
              }}
            >
              {Array.from(new Set([...types, type])).map((item) => (
                <option key={item}>{item}</option>
              ))}
              <option value="request_new">+ Request new type...</option>
            </select>
          </label>
          {requesting ? (
            <label>
              Requested Type
              <input
                className="course-subsurface__input"
                value={newType}
                onChange={(e) => setNewType(e.target.value)}
              />
            </label>
          ) : (
            <>
              <label>
                Course Code
                <input
                  className="course-subsurface__input"
                  required
                  value={code}
                  onChange={(e) => {
                    revision.current++;
                    setCode(e.target.value);
                    setCodeValid(null);
                  }}
                  onBlur={checkCode}
                />
              </label>
              {codeValid === false && (
                <div role="alert">
                  {code.trim().length < 5 ? 'Code must be valid' : 'Course code already exists'}
                </div>
              )}
              <div className="course-pair">
                <label>
                  Duration
                  <input
                    className="course-subsurface__input"
                    type="number"
                    min="1"
                    value={durationValue}
                    onChange={(e) => setDurationValue(Number(e.target.value))}
                  />
                </label>
                <label>
                  Unit
                  <select
                    className="course-subsurface__select"
                    value={durationUnit}
                    onChange={(e) => setDurationUnit(e.target.value as typeof durationUnit)}
                  >
                    <option value="days">Days</option>
                    <option value="months">Months</option>
                    <option value="years">Years</option>
                  </select>
                </label>
              </div>
              <fieldset className="course-visibility">
                <legend>Visibility</legend>
                {(['private', 'protected', 'public'] as CourseVisibility[]).map((item) => (
                  <label key={item}>
                    <input
                      type="radio"
                      name="visibility"
                      checked={visibility === item}
                      onChange={() => setVisibility(item)}
                    />{' '}
                    {item[0]?.toUpperCase()}
                    {item.slice(1)}
                  </label>
                ))}
              </fieldset>
              <label>
                Description
                <textarea
                  className="course-subsurface__textarea"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              <label>
                Entrance Requirements
                <input
                  className="course-subsurface__input"
                  value={entranceRequirements}
                  onChange={(e) => setEntranceRequirements(e.target.value)}
                />
              </label>
              <label>
                Target
                <input
                  className="course-subsurface__input"
                  value={graduateTarget}
                  onChange={(e) => setGraduateTarget(e.target.value)}
                />
              </label>
              <label>
                Private Notes
                <textarea
                  className="course-subsurface__textarea"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            </>
          )}
        </fieldset>
        {validationError && <div role="alert">{validationError}</div>}
        <div className="teacher-confirm-dialog__actions">
          <button
            type="button"
            disabled={busy}
            className="teacher-confirm-dialog__btn"
            onClick={onClose}
          >
            Cancel
          </button>
          <button className="teacher-confirm-dialog__btn is-primary" disabled={busy}>
            {requesting ? 'Request Type' : 'Save Course'}
          </button>
        </div>
      </form>
    </NativeDialog>
  );
}
