import { describe, it, vi, expect } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ModuleSessionModal } from './ModuleSessionModal';
const { navigateTo, createSession } = vi.hoisted(() => ({
  navigateTo: vi.fn(),
  createSession: vi.fn(),
}));
vi.mock('../../hooks/useNavigation', () => ({ useNavigation: () => ({ navigateTo }) }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'owner' } }) }));
vi.mock('../../services/materialLinkManager', () => ({ getMaterialsByModule: vi.fn() }));
vi.mock('../../services/firebaseQueryOptimizer', () => ({ default: {} }));
vi.mock('../../services/sessionManager', () => ({ createSession, SessionMode: { TEST: 'test' } }));
describe('Module Session', () => {
  it('opens the registered teacher lobby after creating the selected test', async () => {
    createSession.mockResolvedValue({ success: true, sessionCode: 'ABC123' });
    const close = vi.fn();
    render(
      <ModuleSessionModal
        opened
        onClose={close}
        courseId="c"
        courseName="Course"
        moduleId="m"
        moduleName="Unit"
        materials={[{ id: 'a', title: 'A', type: 'reading' }]}
      />,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Select Material' }), {
      target: { value: 'a' },
    });
    fireEvent.click(screen.getByText('Create Session'));
    await waitFor(() =>
      expect(navigateTo).toHaveBeenCalledWith(
        'TEACHER_LOBBY',
        { sessionCode: 'ABC123' },
        { reason: 'start_module_session' },
      ),
    );
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({ testId: 'a', createdBy: 'owner', courseId: 'c', moduleId: 'm' }),
    );
    expect(close).toHaveBeenCalled();
  });
});
