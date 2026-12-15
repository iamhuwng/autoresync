import type { UserProfile } from "@/types/user.types";
import { COUNTRIES, COUNTRY_CODES } from "@/types/profile.types";

export function getTeacherInitials(
  firstName?: string,
  familyName?: string,
  fallback?: string,
) {
  const initials =
    `${firstName?.trim().charAt(0) ?? ""}${familyName?.trim().charAt(0) ?? ""}`.toUpperCase();
  if (initials) return initials;
  const parts = fallback?.trim().split(/\s+/).filter(Boolean) ?? [];
  return parts.length > 1
    ? `${parts[0][0]}${parts.at(-1)?.[0]}`.toUpperCase()
    : parts[0]?.slice(0, 2).toUpperCase() || "T";
}

export function getTeacherFullName(
  profile: UserProfile,
  userDisplayName?: string,
) {
  return (
    `${profile.firstName ?? ""} ${profile.familyName ?? ""}`.trim() ||
    profile.displayName ||
    userDisplayName ||
    "Teacher"
  );
}

export function getCountryName(code?: string) {
  return (
    COUNTRIES.find((country) => country.code === code)?.name ||
    COUNTRY_CODES.find((country) => country.code === code)?.name ||
    code ||
    "--"
  );
}

export function formatAddress(address?: UserProfile["address"]) {
  if (!address) return "--";
  return (
    [
      address.street,
      address.city,
      address.province,
      address.country ? getCountryName(address.country) : "",
    ]
      .filter(Boolean)
      .join(", ") || "--"
  );
}

export const TEACHER_EXTERNAL_AUDIO_SECTION_ID = "external-audio";
export const TEACHER_ALERT_PREFERENCES_SECTION_ID = "alert-preferences";

export type TeacherSettingsDeepLinkModal = "external-audio" | "alerts";

export interface TeacherSettingsModalRequest {
  readonly modal: TeacherSettingsDeepLinkModal;
  readonly token: number;
}

export function isExternalAudioDeepLink(location: {
  state?: unknown;
  hash?: string;
  search?: string;
}) {
  return (
    (location.state as { section?: string } | null)?.section ===
      TEACHER_EXTERNAL_AUDIO_SECTION_ID ||
    location.hash === `#${TEACHER_EXTERNAL_AUDIO_SECTION_ID}` ||
    new URLSearchParams(location.search).get("tab") ===
      TEACHER_EXTERNAL_AUDIO_SECTION_ID
  );
}

export function isAlertPreferencesDeepLink(location: {
  state?: unknown;
  hash?: string;
  search?: string;
}) {
  return (
    (location.state as { section?: string } | null)?.section ===
      TEACHER_ALERT_PREFERENCES_SECTION_ID ||
    location.hash === `#${TEACHER_ALERT_PREFERENCES_SECTION_ID}` ||
    new URLSearchParams(location.search).get("tab") ===
      TEACHER_ALERT_PREFERENCES_SECTION_ID
  );
}

export function getTeacherSettingsFocusToken(location: {
  state?: unknown;
  hash?: string;
  search?: string;
  key?: string;
}) {
  const focusRequestId = (
    location.state as { focusRequestId?: number } | null
  )?.focusRequestId;
  if (typeof focusRequestId === "number" && Number.isFinite(focusRequestId)) {
    return `${focusRequestId}`;
  }
  return `${location.key ?? ""}:${location.hash ?? ""}:${location.search ?? ""}`;
}

export function validateTeacherDetailsDraft(draft: {
  firstName?: string;
  familyName?: string;
  school?: string;
  job?: string;
  phoneNumber?: string;
  dateOfBirth?: string;
}) {
  const errors: Record<string, string> = {};
  if (!draft.firstName?.trim()) errors.firstName = "First name is required.";
  else if (draft.firstName.length > 50)
    errors.firstName = "First name must be 50 characters or fewer.";
  if (!draft.familyName?.trim()) errors.familyName = "Family name is required.";
  else if (draft.familyName.length > 50)
    errors.familyName = "Family name must be 50 characters or fewer.";
  if ((draft.school?.length ?? 0) > 200)
    errors.school = "School must be 200 characters or fewer.";
  if ((draft.job?.length ?? 0) > 100)
    errors.job = "Role must be 100 characters or fewer.";
  if (draft.phoneNumber && !/^\d{6,15}$/.test(draft.phoneNumber))
    errors.phoneNumber = "Phone number must contain 6–15 digits.";
  if (draft.dateOfBirth && !isValidDate(draft.dateOfBirth))
    errors.dateOfBirth = "Date of birth must be a valid DD/MM/YYYY date.";
  return errors;
}

function isValidDate(value: string) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) return false;
  const date = new Date(
    Number(match[3]),
    Number(match[2]) - 1,
    Number(match[1]),
  );
  return (
    date.getFullYear() === Number(match[3]) &&
    date.getMonth() === Number(match[2]) - 1 &&
    date.getDate() === Number(match[1])
  );
}

export function validateAvatarFile(file: File) {
  if (
    !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)
  )
    return "Only JPEG, PNG, WebP, and GIF images are allowed.";
  if (file.size > 5 * 1024 * 1024) return "File size must be less than 5 MB.";
  return null;
}

export function resizeAvatarImage(file: File): Promise<File> {
  return new Promise((resolve, reject) => {
    const decodeError = new Error(
      "Could not decode image. Please choose a valid JPEG, PNG, WebP, or GIF file.",
    );
    if (typeof FileReader === "undefined" || typeof Image === "undefined")
      return reject(decodeError);
    const reader = new FileReader();
    reader.onerror = () => reject(decodeError);
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(decodeError);
      image.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = 200;
        canvas.height = 200;
        const context = canvas.getContext("2d");
        if (!context) return reject(decodeError);
        const scale = Math.max(200 / image.width, 200 / image.height);
        context.drawImage(
          image,
          (200 - image.width * scale) / 2,
          (200 - image.height * scale) / 2,
          image.width * scale,
          image.height * scale,
        );
        canvas.toBlob(
          (blob) =>
            blob
              ? resolve(
                  new File([blob], file.name, {
                    type: file.type,
                    lastModified: Date.now(),
                  }),
                )
              : reject(decodeError),
          file.type,
          0.9,
        );
      };
      image.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

export function resolveNotificationPreferences(profile?: UserProfile | null) {
  const notifications = profile?.preferences?.notifications;
  return {
    emailResults: notifications?.emailResults ?? true,
    weeklyReport: notifications?.weeklyReport ?? true,
    teacherAlerts: notifications?.teacherAlerts ?? true,
  };
}
