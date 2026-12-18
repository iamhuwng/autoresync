declare module '@/services/invitationService' {
  export const TEACHER_INVITE_PERMISSION_DENIED_MESSAGE: string;
  export function redeemTeacherInvite(
    code: string,
    userUid: string
  ): Promise<{
    success?: boolean;
    code?: string;
    error?: string;
    message?: string;
    role?: string;
  }>;
}

declare module '../../services/invitationService' {
  export const TEACHER_INVITE_PERMISSION_DENIED_MESSAGE: string;
  export function redeemTeacherInvite(
    code: string,
    userUid: string
  ): Promise<{
    success?: boolean;
    code?: string;
    error?: string;
    message?: string;
    role?: string;
  }>;
}

declare module '../services/invitationService' {
  export const TEACHER_INVITE_PERMISSION_DENIED_MESSAGE: string;
  export function redeemTeacherInvite(
    code: string,
    userUid: string
  ): Promise<{
    success?: boolean;
    code?: string;
    error?: string;
    message?: string;
    role?: string;
  }>;
}

declare module '../pages/StudentDashboardPage.jsx' {
  import type { ComponentType } from 'react';
  const Component: ComponentType<any>;
  export default Component;
}

declare module '../pages/StudentWaitingRoomPage.jsx' {
  import type { ComponentType } from 'react';
  const Component: ComponentType<any>;
  export default Component;
}

declare module '../components/PrivateRoute.jsx' {
  import type { ComponentType } from 'react';
  const Component: ComponentType<any>;
  export default Component;
}
