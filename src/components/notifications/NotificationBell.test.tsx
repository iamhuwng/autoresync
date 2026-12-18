import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationBell } from './NotificationBell';
import type { Notification } from '../../types/notification.types';

const mockSubscribeToNotifications = vi.fn();
const mockResolveNotificationDestination = vi.fn();
const mockSetPlayerData = vi.fn();
const mockTrackAction = vi.fn();

vi.mock('../../services/notificationService', () => ({
  subscribeToNotifications: (...args: unknown[]) => mockSubscribeToNotifications(...args),
  getPaginatedUserNotifications: vi.fn().mockResolvedValue({ notifications: [], hasMore: false }),
  markNotificationAsRead: vi.fn().mockResolvedValue({ success: true }),
  markAllNotificationsAsRead: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock('../../services/notificationDestinationResolver', () => ({
  resolveNotificationDestination: (...args: unknown[]) => mockResolveNotificationDestination(...args),
}));

vi.mock('../../services/sessionService', () => ({
  sessionService: {
    setPlayerData: (...args: unknown[]) => mockSetPlayerData(...args),
  },
}));

vi.mock('../../services/firebase', () => ({
  auth: {
    currentUser: { displayName: 'Minh Student' },
  },
}));

vi.mock('../../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({
    trackAction: mockTrackAction,
  }),
}));

vi.mock('../modern/ToastNotification', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('./NotificationSettingsModal', () => ({
  NotificationSettingsModal: () => null,
}));

vi.mock('./NotificationPanel', () => ({
  default: ({
    notifications,
    onOpenNotification,
  }: {
    notifications: Notification[];
    onOpenNotification: (notification: Notification) => Promise<unknown>;
  }) => (
    <div data-testid="notification-panel">
      {notifications.map((item) => (
        <button key={item.id} type="button" onClick={() => void onOpenNotification(item)}>
          {item.title}
        </button>
      ))}
    </div>
  ),
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="bell-location">{`${location.pathname}${location.search}`}</div>;
}

const SAMPLE_NOTIFICATIONS: Notification[] = [
  {
    id: 'n-hw',
    type: 'homework_assigned',
    title: 'New Homework Assigned',
    message: 'Complete Unit 3',
    read: false,
    createdAt: Date.UTC(2026, 10, 1),
  } as Notification,
  {
    id: 'n-live',
    type: 'live_session',
    title: 'Live Session Started',
    message: 'Join now',
    read: false,
    createdAt: Date.UTC(2026, 10, 2),
  } as Notification,
  {
    id: 'n-denied',
    type: 'homework_assigned',
    title: 'Revoked Homework',
    message: 'No access',
    read: false,
    createdAt: Date.UTC(2026, 10, 3),
  } as Notification,
];

describe('NotificationBell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubscribeToNotifications.mockImplementation(
      (_userId: string, cb: (records: Notification[]) => void) => {
        cb(SAMPLE_NOTIFICATIONS);
        return vi.fn();
      },
    );
  });

  it('passes useLocation().pathname to resolveNotificationDestination and navigates on allowed results', async () => {
    mockResolveNotificationDestination.mockResolvedValueOnce({
      status: 'allowed',
      destination: 'STUDENT_HOMEWORK_DETAIL',
      params: { homeworkId: 'hw-99' },
    });

    render(
      <MemoryRouter initialEntries={['/student/homework']}>
        <NotificationBell userId="stu-1" role="student" />
        <LocationProbe />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    fireEvent.click(screen.getByRole('button', { name: 'New Homework Assigned' }));

    await waitFor(() => {
      expect(mockResolveNotificationDestination).toHaveBeenCalledWith(
        SAMPLE_NOTIFICATIONS[0],
        {
          userId: 'stu-1',
          currentPath: '/student/homework',
          role: 'student',
        },
      );
      expect(screen.getByTestId('bell-location')).toHaveTextContent('/student/homework/hw-99');
    });
    expect(mockSetPlayerData).not.toHaveBeenCalled();
  });

  it('calls sessionService.setPlayerData before navigating to STUDENT_WAITING or STUDENT_TEST', async () => {
    const callOrder: string[] = [];
    mockSetPlayerData.mockImplementation(() => {
      callOrder.push('setPlayerData');
    });
    mockResolveNotificationDestination.mockResolvedValueOnce({
      status: 'allowed',
      destination: 'STUDENT_WAITING',
      params: { gameSessionId: 'LIVE42' },
    });

    render(
      <MemoryRouter initialEntries={['/student/dashboard']}>
        <NotificationBell userId="stu-1" role="student" />
        <LocationProbe />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    fireEvent.click(screen.getByRole('button', { name: 'Live Session Started' }));

    await waitFor(() => {
      expect(screen.getByTestId('bell-location')).toHaveTextContent('/student-wait/LIVE42');
    });
    expect(mockSetPlayerData).toHaveBeenCalledWith('stu-1', 'Minh Student', 'LIVE42');
    expect(callOrder).toEqual(['setPlayerData']);
  });

  it('does not navigate when resolveNotificationDestination denies the destination', async () => {
    mockResolveNotificationDestination.mockResolvedValueOnce({
      status: 'denied',
      reason: 'not_enrolled',
    });

    render(
      <MemoryRouter initialEntries={['/student/dashboard']}>
        <NotificationBell userId="stu-1" role="student" />
        <LocationProbe />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    fireEvent.click(screen.getByRole('button', { name: 'Revoked Homework' }));

    await waitFor(() => {
      expect(mockResolveNotificationDestination).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('bell-location')).toHaveTextContent('/student/dashboard');
    expect(mockSetPlayerData).not.toHaveBeenCalled();
  });
});
