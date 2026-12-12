import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StudentLayout } from '@/components/layout/StudentLayout';
import {
  StudentMarkedHeading,
  StudentOverlaySurface,
  StudentSectionState,
} from '@/components/student/ui';
import { useScreenSize } from '@/core/platform';
import { getStudentBadges } from '@/services/badgeService';
import r2StorageService from '@/services/r2Storage';
import { BADGE_DEFINITIONS, BadgeType, type Badge } from '@/types/badge.types';
import {
  COUNTRIES,
  COUNTRY_CODES,
  ProfileValidationRules,
  calculateAge,
} from '@/types/profile.types';
import type { UserProfile } from '@/types/user.types';
import { toast } from '@/components/modern/ToastNotification';

export interface StudentProfileViewProps {
  userId?: string;
  profile: UserProfile | null;
  loading: boolean;
  loadError: string | null;
  saving: boolean;
  onRetryLoad: () => void;
  onSaveFields: (fields: Partial<UserProfile>, successMessage: string) => Promise<boolean>;
  trackAction: (action: string, metadata?: Record<string, unknown>) => void;
}

type ActiveEditor = null | 'identity' | 'contact' | 'avatar' | 'achievements';

interface IdentityDraft {
  firstName: string;
  familyName: string;
  school: string;
  job: string;
}

interface ContactDraft {
  dateOfBirth: string;
  countryCode: string;
  phoneNumber: string;
  street: string;
  city: string;
  province: string;
  country: string;
}

const BADGE_PALETTE: Record<BadgeType, { ribbon: string; symbolPath: string }> = {
  [BadgeType.FIRST_TEST]: {
    ribbon: '#B6C6A7',
    symbolPath: 'M28 38l8 8 15-18',
  },
  [BadgeType.PERFECT_SCORE]: {
    ribbon: '#D4C09C',
    symbolPath: 'M40 23l4 9 10 1-8 7 3 10-9-6-9 6 3-10-8-7 10-1z',
  },
  [BadgeType.ON_FIRE]: {
    ribbon: '#DFC2AD',
    symbolPath: 'M40 22c5 6 9 11 9 17a9 9 0 1 1-18 0c0-4 2-7 5-10 0 3 2 5 4 5 0-5 0-9 0-12z',
  },
  [BadgeType.MODULE_MASTER]: {
    ribbon: '#C5BFD8',
    symbolPath: 'M26 30l14-7 14 7-14 7-14-7zm5 6v9c0 2 4 4 9 4s9-2 9-4v-9',
  },
  [BadgeType.COURSE_CHAMPION]: {
    ribbon: '#DAC69D',
    symbolPath: 'M30 25h20v7a10 10 0 0 1-20 0v-7zm10 17v7m-7 0h14',
  },
  [BadgeType.IMPROVEMENT_STAR]: {
    ribbon: '#C5BFD8',
    symbolPath: 'M27 45l10-11 8 6 10-14M46 26h9v9',
  },
};

function getInitials(firstName?: string, familyName?: string, displayName?: string | null): string {
  const first = firstName?.trim().charAt(0).toUpperCase() || '';
  const family = familyName?.trim().charAt(0).toUpperCase() || '';
  if (first || family) return `${first}${family}`;
  const parts = (displayName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return parts[0]?.slice(0, 2).toUpperCase() || 'ST';
}

function getFullName(profile: UserProfile): string {
  const combined = `${profile.firstName || ''} ${profile.familyName || ''}`.trim();
  return combined || profile.displayName || 'Student';
}

function validateAvatarFile(file: File): string | null {
  const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  if (!validTypes.includes(file.type)) {
    return 'Only JPEG, PNG, WebP, and GIF images are allowed.';
  }
  if (file.size > 5 * 1024 * 1024) {
    return 'File size must be less than 5 MB.';
  }
  return null;
}

function resizeAvatarImage(file: File): Promise<File> {
  return new Promise((resolve, reject) => {
    const decodeError = new Error('Could not decode image. Please choose a valid JPEG, PNG, WebP, or GIF file.');
    if (typeof FileReader === 'undefined' || typeof Image === 'undefined') {
      reject(decodeError);
      return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(decodeError);
          return;
        }
        canvas.width = 200;
        canvas.height = 200;
        const scale = Math.max(200 / img.width, 200 / img.height);
        const scaledWidth = img.width * scale;
        const scaledHeight = img.height * scale;
        const x = (200 - scaledWidth) / 2;
        const y = (200 - scaledHeight) / 2;
        ctx.drawImage(img, x, y, scaledWidth, scaledHeight);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(decodeError);
              return;
            }
            resolve(new File([blob], file.name, { type: file.type, lastModified: Date.now() }));
          },
          file.type,
          0.9,
        );
      };
      img.onerror = () => reject(decodeError);
      img.src = (event.target?.result as string) || '';
    };
    reader.onerror = () => reject(decodeError);
    reader.readAsDataURL(file);
  });
}

function formatBadgeEarnedDate(earnedAt?: number): string | null {
  if (!earnedAt || !Number.isFinite(earnedAt)) return null;
  const date = new Date(earnedAt);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function RibbonMedal({ type, locked = false }: { type: BadgeType; locked?: boolean }) {
  const palette = BADGE_PALETTE[type];
  const color = locked ? '#D5D1C6' : palette.ribbon;
  const stroke = locked ? '#8D897E' : '#576B4B';
  return (
    <svg
      width="68"
      height="76"
      viewBox="0 0 80 90"
      aria-hidden="true"
      focusable="false"
      style={{ opacity: locked ? 0.65 : 1, flexShrink: 0 }}
    >
      <path d="M25 53 17 88 40 75 63 88 55 53" fill={color} opacity="0.72" />
      <circle cx="40" cy="35" r="30" fill={color} />
      <circle cx="40" cy="35" r="23" fill="#FAF8EF" stroke="#FFFDF7" strokeWidth="2" />
      <path
        d={palette.symbolPath}
        fill="none"
        stroke={stroke}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export const StudentProfileView: React.FC<StudentProfileViewProps> = ({
  userId,
  profile,
  loading,
  loadError,
  saving,
  onRetryLoad,
  onSaveFields,
  trackAction,
}) => {
  const { isMobile } = useScreenSize();
  const overlayVariant = isMobile ? 'bottom-sheet' : 'dialog';

  const [activeEditor, setActiveEditor] = useState<ActiveEditor>(null);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);

  const [identityDraft, setIdentityDraft] = useState<IdentityDraft>({
    firstName: '',
    familyName: '',
    school: '',
    job: '',
  });
  const [identityErrors, setIdentityErrors] = useState<Record<string, string>>({});

  const [contactDraft, setContactDraft] = useState<ContactDraft>({
    dateOfBirth: '',
    countryCode: '+84',
    phoneNumber: '',
    street: '',
    city: '',
    province: '',
    country: 'VN',
  });
  const [contactErrors, setContactErrors] = useState<Record<string, string>>({});

  const [avatarDraft, setAvatarDraft] = useState<string | null>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  const [badges, setBadges] = useState<Badge[]>([]);
  const [badgesLoading, setBadgesLoading] = useState(false);
  const [badgesError, setBadgesError] = useState<string | null>(null);

  const avatarTriggerRef = useRef<HTMLButtonElement | null>(null);
  const identityTriggerRef = useRef<HTMLButtonElement | null>(null);
  const contactTriggerRef = useRef<HTMLButtonElement | null>(null);
  const achievementsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadBadges = useCallback(async () => {
    if (!userId) return;
    setBadgesLoading(true);
    setBadgesError(null);
    try {
      const earned = await getStudentBadges(userId, { throwOnError: true });
      setBadges(earned);
    } catch {
      setBadgesError('Could not load achievements right now.');
    } finally {
      setBadgesLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadBadges();
  }, [loadBadges]);

  const initialIdentity = useMemo<IdentityDraft>(
    () => ({
      firstName: profile?.firstName || '',
      familyName: profile?.familyName || '',
      school: profile?.school || '',
      job: profile?.job || '',
    }),
    [profile],
  );

  const initialContact = useMemo<ContactDraft>(
    () => ({
      dateOfBirth: profile?.dateOfBirth || '',
      countryCode: profile?.phone?.countryCode || '+84',
      phoneNumber: profile?.phone?.number || '',
      street: profile?.address?.street || '',
      city: profile?.address?.city || '',
      province: profile?.address?.province || '',
      country: profile?.address?.country || 'VN',
    }),
    [profile],
  );

  const currentAvatarUrl = profile?.avatarUrl
    ? profile.avatarUrl
    : profile?.photoURL === ''
      ? null
      : profile?.photoURL || null;

  const isDirty = useMemo(() => {
    if (activeEditor === 'identity') {
      return (
        identityDraft.firstName !== initialIdentity.firstName
        || identityDraft.familyName !== initialIdentity.familyName
        || identityDraft.school !== initialIdentity.school
        || identityDraft.job !== initialIdentity.job
      );
    }
    if (activeEditor === 'contact') {
      return (
        contactDraft.dateOfBirth !== initialContact.dateOfBirth
        || contactDraft.countryCode !== initialContact.countryCode
        || contactDraft.phoneNumber !== initialContact.phoneNumber
        || contactDraft.street !== initialContact.street
        || contactDraft.city !== initialContact.city
        || contactDraft.province !== initialContact.province
        || contactDraft.country !== initialContact.country
      );
    }
    if (activeEditor === 'avatar') {
      return avatarDraft !== currentAvatarUrl;
    }
    return false;
  }, [
    activeEditor,
    avatarDraft,
    contactDraft,
    currentAvatarUrl,
    identityDraft,
    initialContact,
    initialIdentity,
  ]);

  const openEditor = (kind: Exclude<ActiveEditor, null>) => {
    setConfirmingDiscard(false);
    if (kind === 'identity') {
      trackAction('openIdentityEditor');
      setIdentityDraft(initialIdentity);
      setIdentityErrors({});
    } else if (kind === 'contact') {
      trackAction('openContactEditor');
      setContactDraft(initialContact);
      setContactErrors({});
    } else if (kind === 'avatar') {
      trackAction('openAvatarEditor');
      setAvatarDraft(currentAvatarUrl);
      setAvatarError(null);
    } else if (kind === 'achievements') {
      trackAction('openAchievementsCollection');
    }
    setActiveEditor(kind);
  };

  const requestCloseEditor = () => {
    if (saving || avatarUploading) return;
    if (isDirty && !confirmingDiscard) {
      setConfirmingDiscard(true);
      return;
    }
    setConfirmingDiscard(false);
    setActiveEditor(null);
  };

  const discardAndClose = () => {
    setConfirmingDiscard(false);
    setActiveEditor(null);
  };

  const handleSaveIdentity = async (event: React.FormEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    const first = identityDraft.firstName.trim();
    const family = identityDraft.familyName.trim();
    const school = identityDraft.school.trim();
    const job = identityDraft.job.trim();

    if (!first) {
      errors.firstName = 'First name is required.';
    } else if (first.length > ProfileValidationRules.firstName.maxLength) {
      errors.firstName = `First name must be at most ${ProfileValidationRules.firstName.maxLength} characters.`;
    }
    if (!family) {
      errors.familyName = 'Family name is required.';
    } else if (family.length > ProfileValidationRules.familyName.maxLength) {
      errors.familyName = `Family name must be at most ${ProfileValidationRules.familyName.maxLength} characters.`;
    }
    if (school.length > ProfileValidationRules.school.maxLength) {
      errors.school = `School must be at most ${ProfileValidationRules.school.maxLength} characters.`;
    }
    if (job.length > ProfileValidationRules.job.maxLength) {
      errors.job = `Additional information must be at most ${ProfileValidationRules.job.maxLength} characters.`;
    }

    setIdentityErrors(errors);
    if (Object.keys(errors).length > 0) return;

    trackAction('editProfile', { section: 'identity' });
    const ok = await onSaveFields(
      {
        firstName: first,
        familyName: family,
        school,
        job,
      },
      'Identity updated.',
    );
    if (ok) {
      setConfirmingDiscard(false);
      setActiveEditor(null);
    }
  };

  const handleSaveContact = async (event: React.FormEvent) => {
    event.preventDefault();
    const errors: Record<string, string> = {};
    const dob = contactDraft.dateOfBirth.trim();
    const phoneNum = contactDraft.phoneNumber.trim();
    const street = contactDraft.street.trim();
    const city = contactDraft.city.trim();
    const province = contactDraft.province.trim();
    const country = contactDraft.country.trim();

    if (!dob) {
      errors.dateOfBirth = 'Date of birth is required.';
    } else if (!/^\d{2}\/\d{2}\/\d{4}$/.test(dob)) {
      errors.dateOfBirth = 'Enter date of birth in DD/MM/YYYY format.';
    } else {
      const age = calculateAge(dob);
      if (
        age === null
        || age < ProfileValidationRules.dateOfBirth.minAge
        || age > ProfileValidationRules.dateOfBirth.maxAge
      ) {
        errors.dateOfBirth = 'Enter a valid date within the supported age range.';
      }
    }

    if (!phoneNum) {
      errors.phoneNumber = 'Phone number is required.';
    } else if (
      !/^[0-9]+$/.test(phoneNum)
      || phoneNum.length < ProfileValidationRules.phone.number.minLength
      || phoneNum.length > ProfileValidationRules.phone.number.maxLength
    ) {
      errors.phoneNumber = `Enter ${ProfileValidationRules.phone.number.minLength}–${ProfileValidationRules.phone.number.maxLength} digits.`;
    }

    if (!street) errors.street = 'Street address is required.';
    if (!city) errors.city = 'City is required.';
    if (!province) errors.province = 'Province or state is required.';
    if (!country) errors.country = 'Country is required.';

    setContactErrors(errors);
    if (Object.keys(errors).length > 0) return;

    trackAction('editProfile', { section: 'contact' });
    const ok = await onSaveFields(
      {
        dateOfBirth: dob,
        phone: {
          countryCode: contactDraft.countryCode || '+84',
          number: phoneNum,
        },
        address: {
          street,
          city,
          province,
          country,
        },
      },
      'Contact & private details updated.',
    );
    if (ok) {
      setConfirmingDiscard(false);
      setActiveEditor(null);
    }
  };

  const handleAvatarFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setAvatarError(null);

    const validationError = validateAvatarFile(file);
    if (validationError) {
      setAvatarError(validationError);
      return;
    }

    setAvatarUploading(true);
    try {
      const resized = await resizeAvatarImage(file);
      const result = await r2StorageService.uploadAvatar(resized, userId, currentAvatarUrl ?? undefined);
      setAvatarDraft(result.url);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not upload photo. Please try again.';
      setAvatarError(message);
      toast.error(message);
    } finally {
      setAvatarUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleSaveAvatar = async (event: React.FormEvent) => {
    event.preventDefault();
    trackAction('updateAvatar', { removed: !avatarDraft });
    const fieldsToSave: Partial<UserProfile> = avatarDraft
      ? { avatarUrl: avatarDraft }
      : { avatarUrl: null, photoURL: '' };
    const ok = await onSaveFields(
      fieldsToSave,
      avatarDraft ? 'Profile picture updated.' : 'Profile picture removed.',
    );
    if (ok) {
      setConfirmingDiscard(false);
      setActiveEditor(null);
    }
  };

  const returnFocusRef = useMemo(() => {
    if (activeEditor === 'identity') return identityTriggerRef;
    if (activeEditor === 'contact') return contactTriggerRef;
    if (activeEditor === 'avatar') return avatarTriggerRef;
    if (activeEditor === 'achievements') return achievementsTriggerRef;
    return undefined;
  }, [activeEditor]);

  const allBadgeTypes = Object.values(BadgeType);
  const earnedByType = useMemo(() => {
    const map = new Map<BadgeType, Badge[]>();
    for (const badge of badges) {
      const list = map.get(badge.type) ?? [];
      list.push(badge);
      map.set(badge.type, list);
    }
    return map;
  }, [badges]);

  const previewBadges = useMemo(() => {
    const earnedTypes = allBadgeTypes.filter((type) => earnedByType.has(type));
    return earnedTypes.slice(0, 3);
  }, [allBadgeTypes, earnedByType]);

  const renderContent = () => {
    if (loading && !profile) {
      return (
        <div className="student-profile">
          <header className="student-profile__header">
            <StudentMarkedHeading as="h1" marked markTone="lavender" variant="ellipse" style={{ fontSize: 'clamp(1.85rem, 3.2vw, 2.35rem)' }}>
              My profile
            </StudentMarkedHeading>
          </header>
          <StudentSectionState kind="loading" title="Loading profile" rows={4} />
        </div>
      );
    }

    if (!profile) {
      return (
        <div className="student-profile">
          <header className="student-profile__header">
            <StudentMarkedHeading as="h1" marked markTone="lavender" variant="ellipse" style={{ fontSize: 'clamp(1.85rem, 3.2vw, 2.35rem)' }}>
              My profile
            </StudentMarkedHeading>
          </header>
          <StudentSectionState
            kind="error"
            title="Unable to load profile"
            message={loadError || 'We could not load your personal details right now.'}
            onRetry={onRetryLoad}
            retryLabel="Try again"
          />
        </div>
      );
    }

    const fullName = getFullName(profile);
    const initials = getInitials(profile.firstName, profile.familyName, profile.displayName);

    return (
      <div className="student-profile">
        <header className="student-profile__header">
          <StudentMarkedHeading
            as="h1"
            marked
            markTone="lavender"
            variant="ellipse"
            style={{ fontSize: 'clamp(1.85rem, 3.2vw, 2.35rem)' }}
          >
            My profile
          </StudentMarkedHeading>
        </header>

        {/* Identity header */}
        <section className="student-profile__identity" aria-label="Student identity">
          <button
            ref={avatarTriggerRef}
            type="button"
            className="student-profile__avatar-btn"
            aria-label="Edit profile picture"
            onClick={() => openEditor('avatar')}
          >
            <span className="student-profile__avatar-inner">
              {currentAvatarUrl ? (
                <img src={currentAvatarUrl} alt={`Profile picture of ${fullName}`} />
              ) : (
                initials
              )}
            </span>
            <span className="student-profile__avatar-edit" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
              </svg>
            </span>
          </button>

          <div className="student-profile__identity-copy">
            <p className="student-profile__eyebrow">STUDENT</p>
            <h2 className="student-profile__name">{fullName}</h2>
            <p className="student-profile__subtitle">
              {profile.school?.trim() || 'School not specified'}
            </p>
          </div>

          <button
            ref={identityTriggerRef}
            type="button"
            className="student-profile__link"
            onClick={() => openEditor('identity')}
          >
            Edit identity <span aria-hidden="true">↗</span>
          </button>
        </section>

        {/* 2-col desktop / 1-col phone */}
        <div className="student-profile__grid">
          <section aria-labelledby="profile-personal-heading">
            <div className="student-profile__section-head">
              <h2 id="profile-personal-heading" className="student-heading-section" style={{ fontSize: '1.35rem' }}>
                Personal information
              </h2>
            </div>

            <dl className="student-profile__dl">
              <div className="student-profile__dl-row">
                <dt>Full name</dt>
                <dd>{fullName}</dd>
              </div>
              <div className="student-profile__dl-row">
                <dt>School</dt>
                <dd>{profile.school?.trim() || 'Not specified'}</dd>
              </div>
              <div className="student-profile__dl-row">
                <dt>Additional information</dt>
                <dd>{profile.job?.trim() || 'Not specified'}</dd>
              </div>
            </dl>

            <button
              ref={contactTriggerRef}
              type="button"
              className="student-profile__contact-btn"
              onClick={() => openEditor('contact')}
            >
              <span className="student-profile__contact-icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <strong style={{ display: 'block', fontSize: '0.875rem', fontWeight: 600, color: 'var(--student-ink)' }}>
                  Contact &amp; private details
                </strong>
                <span style={{ display: 'block', fontSize: '0.78rem', color: 'var(--student-ink-secondary-paper)', marginTop: 2 }}>
                  Email, phone, date of birth and address
                </span>
              </span>
              <span aria-hidden="true" style={{ color: 'var(--student-accent)', fontSize: '1.1rem' }}>
                ›
              </span>
            </button>
          </section>

          <section aria-labelledby="profile-achievements-heading">
            <div className="student-profile__section-head">
              <h2 id="profile-achievements-heading" className="student-heading-section" style={{ fontSize: '1.35rem' }}>
                Achievements
              </h2>
              <button
                ref={achievementsTriggerRef}
                type="button"
                className="student-profile__link"
                onClick={() => openEditor('achievements')}
              >
                View collection <span aria-hidden="true">↗</span>
              </button>
            </div>

            {badgesLoading ? (
              <StudentSectionState kind="loading" title="Loading achievements" rows={2} />
            ) : badgesError ? (
              <StudentSectionState
                kind="error"
                message={badgesError}
                onRetry={() => {
                  void loadBadges();
                }}
              />
            ) : previewBadges.length > 0 ? (
              <>
                <div className="student-profile__badge-tray" data-testid="student-achievements-preview">
                  {previewBadges.map((badgeType) => {
                    const def = BADGE_DEFINITIONS[badgeType];
                    return (
                      <div key={badgeType} className="student-profile__badge-item">
                        <RibbonMedal type={badgeType} />
                        <span className="student-profile__badge-label">{def.name}</span>
                      </div>
                    );
                  })}
                </div>
                <p className="student-profile__badge-note">
                  {earnedByType.size} of {allBadgeTypes.length} earned · A few milestones from your learning journey.
                </p>
              </>
            ) : (
              <>
                <div className="student-profile__badge-tray" data-testid="student-achievements-preview">
                  {allBadgeTypes.slice(0, 3).map((badgeType) => {
                    const def = BADGE_DEFINITIONS[badgeType];
                    return (
                      <div key={badgeType} className="student-profile__badge-item">
                        <RibbonMedal type={badgeType} locked />
                        <span className="student-profile__badge-label">{def.name}</span>
                      </div>
                    );
                  })}
                </div>
                <p className="student-profile__badge-note">
                  No milestones earned yet. Complete assessments to unlock your first achievement.
                </p>
              </>
            )}
          </section>
        </div>

        {/* ── In-place Identity Editor (PF-2) ── */}
        <StudentOverlaySurface
          open={activeEditor === 'identity'}
          onClose={requestCloseEditor}
          variant={overlayVariant}
          title="Edit identity"
          returnFocusTo={returnFocusRef}
          testId="profile-identity-overlay"
          footer={
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {confirmingDiscard && (
                <div
                  role="alert"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 8,
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'var(--student-apricot-wash)',
                    border: '1px solid var(--student-apricot-border)',
                    fontSize: '0.82rem',
                    color: 'var(--student-apricot-ink)',
                  }}
                >
                  <span>Discard unsaved changes?</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="student-btn"
                      onClick={() => setConfirmingDiscard(false)}
                    >
                      Keep editing
                    </button>
                    <button
                      type="button"
                      className="student-btn student-btn--danger-outline"
                      onClick={discardAndClose}
                    >
                      Discard
                    </button>
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="student-btn"
                  style={{ flex: 1 }}
                  onClick={requestCloseEditor}
                  disabled={saving}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  form="student-identity-form"
                  className="student-btn student-btn--primary"
                  style={{ flex: 1 }}
                  disabled={saving}
                >
                  {saving ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </div>
          }
        >
          <form
            id="student-identity-form"
            onSubmit={(event) => {
              void handleSaveIdentity(event);
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            noValidate
          >
            <div className="student-field">
              <label htmlFor="pf-first-name" className="student-field__label">
                First name
              </label>
              <input
                id="pf-first-name"
                type="text"
                className="student-field__input"
                value={identityDraft.firstName}
                maxLength={ProfileValidationRules.firstName.maxLength}
                aria-invalid={Boolean(identityErrors.firstName)}
                onChange={(event) => {
                  setIdentityDraft((prev) => ({ ...prev, firstName: event.target.value }));
                  if (identityErrors.firstName) {
                    setIdentityErrors((prev) => ({ ...prev, firstName: '' }));
                  }
                }}
                disabled={saving}
                required
              />
              {identityErrors.firstName ? (
                <p className="student-field__error" role="alert">
                  {identityErrors.firstName}
                </p>
              ) : null}
            </div>

            <div className="student-field">
              <label htmlFor="pf-family-name" className="student-field__label">
                Family name
              </label>
              <input
                id="pf-family-name"
                type="text"
                className="student-field__input"
                value={identityDraft.familyName}
                maxLength={ProfileValidationRules.familyName.maxLength}
                aria-invalid={Boolean(identityErrors.familyName)}
                onChange={(event) => {
                  setIdentityDraft((prev) => ({ ...prev, familyName: event.target.value }));
                  if (identityErrors.familyName) {
                    setIdentityErrors((prev) => ({ ...prev, familyName: '' }));
                  }
                }}
                disabled={saving}
                required
              />
              {identityErrors.familyName ? (
                <p className="student-field__error" role="alert">
                  {identityErrors.familyName}
                </p>
              ) : null}
            </div>

            <div className="student-field">
              <label htmlFor="pf-school" className="student-field__label">
                School (optional)
              </label>
              <input
                id="pf-school"
                type="text"
                className="student-field__input"
                value={identityDraft.school}
                maxLength={ProfileValidationRules.school.maxLength}
                aria-invalid={Boolean(identityErrors.school)}
                onChange={(event) => setIdentityDraft((prev) => ({ ...prev, school: event.target.value }))}
                disabled={saving}
              />
              {identityErrors.school ? (
                <p className="student-field__error" role="alert">
                  {identityErrors.school}
                </p>
              ) : null}
            </div>

            <div className="student-field">
              <label htmlFor="pf-additional" className="student-field__label">
                Additional information (optional)
              </label>
              <input
                id="pf-additional"
                type="text"
                className="student-field__input"
                value={identityDraft.job}
                maxLength={ProfileValidationRules.job.maxLength}
                aria-invalid={Boolean(identityErrors.job)}
                onChange={(event) => setIdentityDraft((prev) => ({ ...prev, job: event.target.value }))}
                disabled={saving}
              />
              {identityErrors.job ? (
                <p className="student-field__error" role="alert">
                  {identityErrors.job}
                </p>
              ) : null}
            </div>
          </form>
        </StudentOverlaySurface>

        {/* ── In-place Contact & Private Details Editor (PF-2) ── */}
        <StudentOverlaySurface
          open={activeEditor === 'contact'}
          onClose={requestCloseEditor}
          variant={overlayVariant}
          title="Contact & private details"
          returnFocusTo={returnFocusRef}
          testId="profile-contact-overlay"
          footer={
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {confirmingDiscard && (
                <div
                  role="alert"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 8,
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'var(--student-apricot-wash)',
                    border: '1px solid var(--student-apricot-border)',
                    fontSize: '0.82rem',
                    color: 'var(--student-apricot-ink)',
                  }}
                >
                  <span>Discard unsaved changes?</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="student-btn"
                      onClick={() => setConfirmingDiscard(false)}
                    >
                      Keep editing
                    </button>
                    <button
                      type="button"
                      className="student-btn student-btn--danger-outline"
                      onClick={discardAndClose}
                    >
                      Discard
                    </button>
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="student-btn"
                  style={{ flex: 1 }}
                  onClick={requestCloseEditor}
                  disabled={saving}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  form="student-contact-form"
                  className="student-btn student-btn--primary"
                  style={{ flex: 1 }}
                  disabled={saving}
                >
                  {saving ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </div>
          }
        >
          <form
            id="student-contact-form"
            onSubmit={(event) => {
              void handleSaveContact(event);
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            noValidate
          >
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: '#EFEEE4',
                fontSize: '0.8rem',
                color: '#576850',
              }}
            >
              Linked email: {profile.email || 'Not linked'} (read only)
            </div>

            <div className="student-field">
              <label htmlFor="pf-dob" className="student-field__label">
                Date of birth (DD/MM/YYYY)
              </label>
              <input
                id="pf-dob"
                type="text"
                inputMode="numeric"
                placeholder="15/05/2010"
                className="student-field__input"
                value={contactDraft.dateOfBirth}
                aria-invalid={Boolean(contactErrors.dateOfBirth)}
                onChange={(event) => {
                  setContactDraft((prev) => ({ ...prev, dateOfBirth: event.target.value }));
                  if (contactErrors.dateOfBirth) {
                    setContactErrors((prev) => ({ ...prev, dateOfBirth: '' }));
                  }
                }}
                disabled={saving}
                required
              />
              {contactErrors.dateOfBirth ? (
                <p className="student-field__error" role="alert">
                  {contactErrors.dateOfBirth}
                </p>
              ) : null}
            </div>

            <div className="student-field">
              <label htmlFor="pf-phone-code" className="student-field__label">
                Phone country code
              </label>
              <select
                id="pf-phone-code"
                className="student-field__select"
                value={contactDraft.countryCode}
                onChange={(event) =>
                  setContactDraft((prev) => ({ ...prev, countryCode: event.target.value }))
                }
                disabled={saving}
              >
                {COUNTRY_CODES.map((item) => (
                  <option key={`${item.code}-${item.dialCode}`} value={item.dialCode}>
                    {item.dialCode} ({item.name})
                  </option>
                ))}
              </select>
            </div>

            <div className="student-field">
              <label htmlFor="pf-phone-number" className="student-field__label">
                Phone number
              </label>
              <input
                id="pf-phone-number"
                type="tel"
                inputMode="numeric"
                className="student-field__input"
                value={contactDraft.phoneNumber}
                aria-invalid={Boolean(contactErrors.phoneNumber)}
                onChange={(event) => {
                  setContactDraft((prev) => ({ ...prev, phoneNumber: event.target.value }));
                  if (contactErrors.phoneNumber) {
                    setContactErrors((prev) => ({ ...prev, phoneNumber: '' }));
                  }
                }}
                disabled={saving}
                required
              />
              {contactErrors.phoneNumber ? (
                <p className="student-field__error" role="alert">
                  {contactErrors.phoneNumber}
                </p>
              ) : null}
            </div>

            <div className="student-field">
              <label htmlFor="pf-street" className="student-field__label">
                Street
              </label>
              <input
                id="pf-street"
                type="text"
                className="student-field__input"
                value={contactDraft.street}
                aria-invalid={Boolean(contactErrors.street)}
                onChange={(event) => {
                  setContactDraft((prev) => ({ ...prev, street: event.target.value }));
                  if (contactErrors.street) {
                    setContactErrors((prev) => ({ ...prev, street: '' }));
                  }
                }}
                disabled={saving}
                required
              />
              {contactErrors.street ? (
                <p className="student-field__error" role="alert">
                  {contactErrors.street}
                </p>
              ) : null}
            </div>

            <div className="student-field">
              <label htmlFor="pf-city" className="student-field__label">
                City
              </label>
              <input
                id="pf-city"
                type="text"
                className="student-field__input"
                value={contactDraft.city}
                aria-invalid={Boolean(contactErrors.city)}
                onChange={(event) => {
                  setContactDraft((prev) => ({ ...prev, city: event.target.value }));
                  if (contactErrors.city) {
                    setContactErrors((prev) => ({ ...prev, city: '' }));
                  }
                }}
                disabled={saving}
                required
              />
              {contactErrors.city ? (
                <p className="student-field__error" role="alert">
                  {contactErrors.city}
                </p>
              ) : null}
            </div>

            <div className="student-field">
              <label htmlFor="pf-province" className="student-field__label">
                Province / state
              </label>
              <input
                id="pf-province"
                type="text"
                className="student-field__input"
                value={contactDraft.province}
                aria-invalid={Boolean(contactErrors.province)}
                onChange={(event) => {
                  setContactDraft((prev) => ({ ...prev, province: event.target.value }));
                  if (contactErrors.province) {
                    setContactErrors((prev) => ({ ...prev, province: '' }));
                  }
                }}
                disabled={saving}
                required
              />
              {contactErrors.province ? (
                <p className="student-field__error" role="alert">
                  {contactErrors.province}
                </p>
              ) : null}
            </div>

            <div className="student-field">
              <label htmlFor="pf-country" className="student-field__label">
                Country
              </label>
              <select
                id="pf-country"
                className="student-field__select"
                value={contactDraft.country}
                aria-invalid={Boolean(contactErrors.country)}
                onChange={(event) => {
                  setContactDraft((prev) => ({ ...prev, country: event.target.value }));
                  if (contactErrors.country) {
                    setContactErrors((prev) => ({ ...prev, country: '' }));
                  }
                }}
                disabled={saving}
                required
              >
                {COUNTRIES.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.name} ({item.code})
                  </option>
                ))}
              </select>
              {contactErrors.country ? (
                <p className="student-field__error" role="alert">
                  {contactErrors.country}
                </p>
              ) : null}
            </div>
          </form>
        </StudentOverlaySurface>

        {/* ── In-place Avatar Editor (PF-2) ── */}
        <StudentOverlaySurface
          open={activeEditor === 'avatar'}
          onClose={requestCloseEditor}
          variant={overlayVariant}
          title="Change avatar"
          returnFocusTo={returnFocusRef}
          testId="profile-avatar-overlay"
          footer={
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {confirmingDiscard && (
                <div
                  role="alert"
                  data-testid="avatar-discard-banner"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 8,
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'var(--student-apricot-wash)',
                    border: '1px solid var(--student-apricot-border)',
                    fontSize: '0.82rem',
                    color: 'var(--student-apricot-ink)',
                  }}
                >
                  <span>Discard unsaved changes?</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="student-btn"
                      onClick={() => setConfirmingDiscard(false)}
                    >
                      Keep editing
                    </button>
                    <button
                      type="button"
                      className="student-btn student-btn--danger-outline"
                      onClick={discardAndClose}
                    >
                      Discard
                    </button>
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="student-btn"
                  style={{ flex: 1 }}
                  onClick={requestCloseEditor}
                  disabled={saving || avatarUploading}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  form="student-avatar-form"
                  className="student-btn student-btn--primary"
                  style={{ flex: 1 }}
                  disabled={saving || avatarUploading || !isDirty}
                >
                  {saving ? 'Saving…' : 'Done'}
                </button>
              </div>
            </div>
          }
        >
          <form
            id="student-avatar-form"
            onSubmit={(event) => {
              void handleSaveAvatar(event);
            }}
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}
          >
            <div
              style={{
                width: 104,
                height: 104,
                borderRadius: '50%',
                background: 'var(--student-sage)',
                border: '3px solid var(--student-surface)',
                boxShadow: '0 2px 12px rgba(72, 81, 59, 0.1)',
                overflow: 'hidden',
                display: 'grid',
                placeItems: 'center',
                fontFamily: 'var(--student-font-display)',
                fontSize: '2rem',
                color: 'var(--student-accent)',
              }}
            >
              {avatarDraft ? (
                <img
                  src={avatarDraft}
                  alt="Avatar preview"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              ) : (
                initials
              )}
            </div>

            <input
              ref={fileInputRef}
              id="student-avatar-file"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              style={{ display: 'none' }}
              onChange={(event) => {
                void handleAvatarFileChange(event);
              }}
              disabled={saving || avatarUploading}
            />

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center', width: '100%' }}>
              <button
                type="button"
                className="student-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={saving || avatarUploading}
              >
                {avatarUploading ? 'Uploading…' : 'Upload photo'}
              </button>
              {avatarDraft ? (
                <button
                  type="button"
                  className="student-btn student-btn--danger-outline"
                  onClick={() => {
                    setAvatarDraft(null);
                    setAvatarError(null);
                  }}
                  disabled={saving || avatarUploading}
                >
                  Remove photo
                </button>
              ) : null}
            </div>

            <p className="student-muted-on-surface" style={{ margin: 0, fontSize: '0.8rem', textAlign: 'center' }}>
              JPEG, PNG, WebP, or GIF up to 5 MB. Images are resized to 200×200.
            </p>

            {avatarError ? (
              <p className="student-field__error" role="alert" style={{ textAlign: 'center' }}>
                {avatarError}
              </p>
            ) : null}
          </form>
        </StudentOverlaySurface>

        {/* ── On-demand Achievements Collection (PF-3) ── */}
        <StudentOverlaySurface
          open={activeEditor === 'achievements'}
          onClose={() => setActiveEditor(null)}
          variant={overlayVariant}
          title="Your achievements"
          description={`${earnedByType.size} of ${allBadgeTypes.length} milestones earned`}
          returnFocusTo={returnFocusRef}
          testId="profile-achievements-overlay"
          footer={
            <button
              type="button"
              className="student-btn"
              style={{ width: '100%' }}
              onClick={() => setActiveEditor(null)}
            >
              Close
            </button>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {badgesError ? (
              <StudentSectionState
                kind="error"
                message={badgesError}
                onRetry={() => {
                  void loadBadges();
                }}
              />
            ) : allBadgeTypes.map((badgeType) => {
              const def = BADGE_DEFINITIONS[badgeType];
              const earnedEntries = earnedByType.get(badgeType) ?? [];
              const earned = earnedEntries[0];
              return (
                <div
                  key={badgeType}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                    padding: '12px 14px',
                    borderRadius: 10,
                    background: earned ? 'var(--student-surface)' : '#F3EFE5',
                    border: '1px solid var(--student-border-quiet)',
                  }}
                >
                  <RibbonMedal type={badgeType} locked={!earned} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '0.92rem', color: 'var(--student-ink)' }}>
                        {def.name}
                      </strong>
                      <span className={`student-pill ${earned ? 'student-pill--sage' : 'student-pill--neutral'}`}>
                        {earned ? 'Earned' : 'Locked'}
                      </span>
                    </div>
                    <p
                      className="student-muted-on-surface"
                      style={{ margin: '4px 0 0', fontSize: '0.82rem', lineHeight: 1.45 }}
                    >
                      {earned ? def.description : def.criteria}
                    </p>
                    {earnedEntries.length > 0 ? (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                          marginTop: 6,
                          fontSize: '0.78rem',
                          color: 'var(--student-ink-secondary-paper)',
                        }}
                      >
                        {earnedEntries.map((entry, idx) => {
                          const earnedDate = formatBadgeEarnedDate(entry.earnedAt);
                          const details = [
                            earnedDate ? `Earned on ${earnedDate}` : null,
                            entry.courseId ? `Course: ${entry.courseId}` : null,
                            entry.moduleId ? `Module: ${entry.moduleId}` : null,
                            entry.testId ? `Test: ${entry.testId}` : null,
                          ].filter(Boolean);
                          if (details.length === 0) return null;
                          return (
                            <span key={entry.id || `${badgeType}-${idx}`} style={{ overflowWrap: 'anywhere' }}>
                              {details.join(' · ')}
                            </span>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </StudentOverlaySurface>
      </div>
    );
  };

  return <StudentLayout mobileTitle="My profile">{renderContent()}</StudentLayout>;
};

export default StudentProfileView;
