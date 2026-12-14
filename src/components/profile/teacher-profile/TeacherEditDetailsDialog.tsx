import { useEffect, useId, useMemo, useState } from 'react';
import { NativeDialog } from '@/components/assignment/NativeDialog';
import { COUNTRIES, COUNTRY_CODES } from '@/types/profile.types';
import type { UserProfile } from '@/types/user.types';
import { validateTeacherDetailsDraft } from './teacherProfileHelpers';

interface TeacherEditDetailsDialogProps {
  opened: boolean;
  profile: UserProfile;
  saving: boolean;
  onClose: () => void;
  onSave: (
    data: Partial<UserProfile>,
    successMessage?: string,
  ) => Promise<boolean>;
  onDirtyChange: (dirty: boolean) => void;
  trackAction: (action: string, metadata?: Record<string, unknown>) => void;
}

const DIAL_CODE_OPTIONS = Array.from(
  new Map(
    COUNTRY_CODES.map((item) => [
      item.dialCode,
      { dialCode: item.dialCode, label: `${item.dialCode} (${item.name})` },
    ]),
  ).values(),
);

export function TeacherEditDetailsDialog({
  opened,
  profile,
  saving,
  onClose,
  onSave,
  onDirtyChange,
  trackAction,
}: TeacherEditDetailsDialogProps) {
  const idPrefix = useId();
  const initial = useMemo(
    () => ({
      firstName: profile.firstName || '',
      familyName: profile.familyName || '',
      school: profile.school || '',
      job: profile.job || '',
      phoneCode: profile.phone?.countryCode || '+84',
      phoneNumber: profile.phone?.number || '',
      dateOfBirth: profile.dateOfBirth || '',
      street: profile.address?.street || '',
      city: profile.address?.city || '',
      province: profile.address?.province || '',
      country: profile.address?.country || 'VN',
    }),
    [profile],
  );

  const [draft, setDraft] = useState(initial);
  const [discardPrompt, setDiscardPrompt] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (opened) {
      setDraft(initial);
      setDiscardPrompt(false);
      setErrors({});
    }
  }, [opened, initial]);

  const dirty = useMemo(
    () =>
      draft.firstName !== initial.firstName
      || draft.familyName !== initial.familyName
      || draft.school !== initial.school
      || draft.job !== initial.job
      || draft.phoneCode !== initial.phoneCode
      || draft.phoneNumber !== initial.phoneNumber
      || draft.dateOfBirth !== initial.dateOfBirth
      || draft.street !== initial.street
      || draft.city !== initial.city
      || draft.province !== initial.province
      || draft.country !== initial.country,
    [draft, initial],
  );

  useEffect(() => {
    onDirtyChange(opened && dirty);
  }, [dirty, opened, onDirtyChange]);

  const requestClose = () => {
    if (saving) return;
    if (dirty) {
      setDiscardPrompt(true);
      return;
    }
    onClose();
  };

  const confirmDiscard = () => {
    setDiscardPrompt(false);
    onDirtyChange(false);
    onClose();
  };

  const updateField = (key: keyof typeof draft, value: string) => {
    setDraft((current) => ({ ...current, [key]: value }));
    if (errors[key]) {
      setErrors((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedPhone = draft.phoneNumber.trim();
    const trimmedDob = draft.dateOfBirth.trim();
    const nextErrors = validateTeacherDetailsDraft({
      firstName: draft.firstName,
      familyName: draft.familyName,
      school: draft.school,
      job: draft.job,
      phoneNumber: trimmedPhone,
      dateOfBirth: trimmedDob,
    });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    const firstName = draft.firstName.trim();
    const familyName = draft.familyName.trim();
    const street = draft.street.trim();
    const city = draft.city.trim();
    const province = draft.province.trim();
    const hasAddressInput = Boolean(street || city || province);

    const payload: Partial<UserProfile> = {
      firstName,
      familyName,
      displayName: `${firstName} ${familyName}`.trim(),
      school: draft.school.trim() || null,
      job: draft.job.trim() || null,
      dateOfBirth: trimmedDob,
    };

    if (trimmedPhone) {
      payload.phone = {
        countryCode: draft.phoneCode,
        number: trimmedPhone,
      };
    } else if (profile.phone?.number) {
      payload.phone = null as unknown as UserProfile['phone'];
    }

    if (hasAddressInput) {
      payload.address = {
        street,
        city,
        province,
        country: draft.country,
      };
    } else if (profile.address) {
      payload.address = null as unknown as UserProfile['address'];
    }

    const saved = await onSave(payload, 'Profile updated.');
    if (saved) {
      trackAction('editProfile', { source: 'teacher_profile' });
      onDirtyChange(false);
      onClose();
    }
  };

  return (
    <NativeDialog
      opened={opened}
      onClose={requestClose}
      title="Edit profile details"
      size="md"
      busy={saving}
      className="teacher-modal-dialog teacher-profile-dialog"
    >
      <form
        className="teacher-profile-form"
        onSubmit={(event) => void handleSubmit(event)}
        noValidate
      >
        {discardPrompt && (
          <div
            className="teacher-profile-discard"
            role="alert"
            data-testid="teacher-details-discard-banner"
          >
            <strong>Discard unsaved changes?</strong>
            <div className="teacher-profile-discard-actions">
              <button
                type="button"
                className="teacher-profile-btn teacher-profile-btn--compact"
                onClick={() => setDiscardPrompt(false)}
              >
                Keep editing
              </button>
              <button
                type="button"
                className="teacher-profile-btn teacher-profile-btn--danger teacher-profile-btn--compact"
                onClick={confirmDiscard}
              >
                Discard changes
              </button>
            </div>
          </div>
        )}

        <div className="teacher-profile-form-grid">
          <div className="teacher-profile-field">
            <label htmlFor={`${idPrefix}-firstName`}>First name *</label>
            <input
              id={`${idPrefix}-firstName`}
              type="text"
              required
              disabled={saving}
              value={draft.firstName}
              onChange={(event) => updateField('firstName', event.target.value)}
            />
            {errors.firstName && (
              <span className="teacher-profile-error" role="alert">
                {errors.firstName}
              </span>
            )}
          </div>

          <div className="teacher-profile-field">
            <label htmlFor={`${idPrefix}-familyName`}>Family name *</label>
            <input
              id={`${idPrefix}-familyName`}
              type="text"
              required
              disabled={saving}
              value={draft.familyName}
              onChange={(event) => updateField('familyName', event.target.value)}
            />
            {errors.familyName && (
              <span className="teacher-profile-error" role="alert">
                {errors.familyName}
              </span>
            )}
          </div>

          <div className="teacher-profile-field">
            <label htmlFor={`${idPrefix}-school`}>
              School / Organization (optional)
            </label>
            <input
              id={`${idPrefix}-school`}
              type="text"
              disabled={saving}
              value={draft.school}
              onChange={(event) => updateField('school', event.target.value)}
            />
            {errors.school && (
              <span className="teacher-profile-error" role="alert">
                {errors.school}
              </span>
            )}
          </div>

          <div className="teacher-profile-field">
            <label htmlFor={`${idPrefix}-job`}>Role / Title (optional)</label>
            <input
              id={`${idPrefix}-job`}
              type="text"
              disabled={saving}
              value={draft.job}
              onChange={(event) => updateField('job', event.target.value)}
            />
            {errors.job && (
              <span className="teacher-profile-error" role="alert">
                {errors.job}
              </span>
            )}
          </div>

          <div className="teacher-profile-field teacher-profile-field--full">
            <label htmlFor={`${idPrefix}-phoneNumber`}>Phone (optional)</label>
            <div className="teacher-profile-phone-group">
              <select
                aria-label="Phone country code"
                disabled={saving}
                value={draft.phoneCode}
                onChange={(event) =>
                  updateField('phoneCode', event.target.value)
                }
              >
                {DIAL_CODE_OPTIONS.map((option) => (
                  <option key={option.dialCode} value={option.dialCode}>
                    {option.label}
                  </option>
                ))}
              </select>
              <input
                id={`${idPrefix}-phoneNumber`}
                type="tel"
                inputMode="numeric"
                placeholder="912345678"
                disabled={saving}
                value={draft.phoneNumber}
                onChange={(event) =>
                  updateField('phoneNumber', event.target.value)
                }
              />
            </div>
            {errors.phoneNumber && (
              <span className="teacher-profile-error" role="alert">
                {errors.phoneNumber}
              </span>
            )}
          </div>

          <div className="teacher-profile-field">
            <label htmlFor={`${idPrefix}-dob`}>
              Date of birth (DD/MM/YYYY, optional)
            </label>
            <input
              id={`${idPrefix}-dob`}
              type="text"
              placeholder="DD/MM/YYYY"
              disabled={saving}
              value={draft.dateOfBirth}
              onChange={(event) =>
                updateField('dateOfBirth', event.target.value)
              }
            />
            {errors.dateOfBirth && (
              <span className="teacher-profile-error" role="alert">
                {errors.dateOfBirth}
              </span>
            )}
          </div>

          <div className="teacher-profile-field">
            <label htmlFor={`${idPrefix}-country`}>Country (optional)</label>
            <select
              id={`${idPrefix}-country`}
              disabled={saving}
              value={draft.country}
              onChange={(event) => updateField('country', event.target.value)}
            >
              {COUNTRIES.map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                </option>
              ))}
            </select>
          </div>

          <div className="teacher-profile-field teacher-profile-field--full">
            <label htmlFor={`${idPrefix}-street`}>
              Street address (optional)
            </label>
            <input
              id={`${idPrefix}-street`}
              type="text"
              disabled={saving}
              value={draft.street}
              onChange={(event) => updateField('street', event.target.value)}
            />
          </div>

          <div className="teacher-profile-field">
            <label htmlFor={`${idPrefix}-city`}>City (optional)</label>
            <input
              id={`${idPrefix}-city`}
              type="text"
              disabled={saving}
              value={draft.city}
              onChange={(event) => updateField('city', event.target.value)}
            />
          </div>

          <div className="teacher-profile-field">
            <label htmlFor={`${idPrefix}-province`}>
              Province / State (optional)
            </label>
            <input
              id={`${idPrefix}-province`}
              type="text"
              disabled={saving}
              value={draft.province}
              onChange={(event) => updateField('province', event.target.value)}
            />
          </div>
        </div>

        <div className="teacher-profile-dialog-actions">
          <button
            type="button"
            className="teacher-profile-btn"
            onClick={requestClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="teacher-profile-btn teacher-profile-btn--primary"
            disabled={saving}
          >
            {saving ? 'Saving...' : 'Save changes'}
          </button>
        </div>
      </form>
    </NativeDialog>
  );
}
