/**
 * Assignment Manager Service Unit Tests
 * Tests student-teacher assignment operations
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    createAssignment,
    removeAssignment,
    getAssignmentsByTeacher,
    getAssignmentsByStudent,
    getAssignmentHistory,
    isStudentAssignedToTeacher,
    subscribeToAssignments,
    createStudentRequest,
    getAllAssignmentRequests,
    getAssignmentRequestsByTeacher,
    approveStudentRequest,
    denyStudentRequest
} from './assignmentManager';
import type { StudentTeacherAssignment, AssignmentRequest } from '../types/assignment.types';

// Mock Firebase
const mockSet = vi.fn();
const mockGet = vi.fn();
const mockUpdate = vi.fn();
const mockOnValue = vi.fn();
const mockRef = vi.fn((_db: any, path?: string) => ({ path }));
const mockPush = vi.fn(() => ({ key: 'mock-id-123' }));
const mockQuery = vi.fn((...args: any[]) => ({ args }));
const mockOrderByChild = vi.fn((field: string) => ({ orderByChild: field }));
const mockEqualTo = vi.fn((value: any) => ({ equalTo: value }));

vi.mock('firebase/database', () => ({
    getDatabase: () => ({}),
    connectDatabaseEmulator: vi.fn(),
    ref: (db: any, path: string) => mockRef(db, path),
    set: (ref: any, value: any) => mockSet(ref, value),
    get: (ref: any) => mockGet(ref),
    update: (ref: any, value: any) => mockUpdate(ref, value),
    push: () => mockPush(),
    onValue: (ref: any, callback: any) => mockOnValue(ref, callback),
    query: (...args: any[]) => mockQuery(...args),
    orderByChild: (field: string) => mockOrderByChild(field),
    equalTo: (value: any) => mockEqualTo(value),
    serverTimestamp: () => 1234567890,
}));

vi.mock('firebase/auth', () => ({
    getAuth: () => ({ currentUser: { uid: 'admin-1' } }),
    GoogleAuthProvider: vi.fn(),
    connectAuthEmulator: vi.fn(),
}));

vi.mock('./firebase', () => ({
    database: {},
}));

vi.mock('./firebaseCore', () => ({
    database: {},
    auth: { currentUser: { uid: 'admin-1' } },
    googleProvider: {},
}));

vi.mock('./userService', () => ({
    getUserByEmail: vi.fn(),
}));

vi.mock('./notificationProducerClient', () => ({
    notifyCommittedEvent: vi.fn().mockResolvedValue({ status: 'written' }),
}));

import { notifyCommittedEvent } from './notificationProducerClient';

import { getUserByEmail } from './userService';

describe('assignmentManager', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    // ============================================================================
    // CREATE ASSIGNMENT TESTS
    // ============================================================================

    describe('createAssignment', () => {
        it('should create a new assignment successfully', async () => {
            // Mock: No existing assignment
            mockGet.mockResolvedValueOnce({ exists: () => false, val: () => null });
            // Mock: Set assignment
            mockSet.mockResolvedValueOnce(undefined);
            mockSet.mockResolvedValueOnce(undefined);
            // Mock: Set history
            mockSet.mockResolvedValueOnce(undefined);

            const result = await createAssignment(
                'student-123',
                'teacher-456',
                'admin-789',
                ['course-1', 'course-2']
            );

            expect(result.success).toBe(true);
            expect(result.assignmentId).toBeTruthy();
            expect(mockSet).toHaveBeenCalledTimes(3); // Assignment + link + History
        });

        it('should validate required fields', async () => {
            const result = await createAssignment('', '', '');

            expect(result.success).toBe(false);
            expect(result.error).toContain('Missing required fields');
        });

        it('should prevent duplicate assignments', async () => {
            const existingAssignment: StudentTeacherAssignment = {
                id: 'existing-123',
                studentId: 'student-123',
                teacherId: 'teacher-456',
                assignedBy: 'admin-789',
                assignedAt: Date.now(),
                unassignedAt: null,
                status: 'active',
                coursesEnrolled: []
            };

            mockGet.mockResolvedValueOnce({
                exists: () => true,
                val: () => ({ 'existing-123': existingAssignment })
            });

            const result = await createAssignment(
                'student-123',
                'teacher-456',
                'admin-789'
            );

            expect(result.success).toBe(false);
            expect(result.error).toContain('already exists');
        });

        it('should create assignment with correct structure', async () => {
            mockGet.mockResolvedValueOnce({ exists: () => false, val: () => null });
            mockSet.mockResolvedValueOnce(undefined);
            mockSet.mockResolvedValueOnce(undefined);
            mockSet.mockResolvedValueOnce(undefined);

            const studentId = 'student-123';
            const teacherId = 'teacher-456';
            const assignedBy = 'admin-789';
            const courseIds = ['course-1'];

            await createAssignment(studentId, teacherId, assignedBy, courseIds);

            // Verify assignment structure
            const assignmentCall = mockSet.mock.calls[0][1];
            expect(assignmentCall).toMatchObject({
                studentId,
                teacherId,
                assignedBy,
                status: 'active',
                coursesEnrolled: courseIds
            });
            expect(assignmentCall.assignedAt).toBeGreaterThan(0);
            expect(assignmentCall.unassignedAt).toBeNull();
        });

        it('should handle empty courseIds array', async () => {
            mockGet.mockResolvedValueOnce({ exists: () => false, val: () => null });
            mockSet.mockResolvedValueOnce(undefined);
            mockSet.mockResolvedValueOnce(undefined);
            mockSet.mockResolvedValueOnce(undefined);

            const result = await createAssignment(
                'student-123',
                'teacher-456',
                'admin-789'
            );

            expect(result.success).toBe(true);
            const assignmentCall = mockSet.mock.calls[0][1];
            expect(assignmentCall.coursesEnrolled).toEqual([]);
        });

        it('should handle Firebase errors gracefully', async () => {
            // Mock: No existing assignment
            mockGet.mockResolvedValueOnce({ exists: () => false, val: () => null });
            // Mock: Set fails with error
            mockSet.mockRejectedValueOnce(new Error('Firebase connection failed'));

            const result = await createAssignment(
                'student-123',
                'teacher-456',
                'admin-789'
            );

            expect(result.success).toBe(false);
            expect(result.error).toContain('Firebase connection failed');
        });
    });

    // ============================================================================
    // REMOVE ASSIGNMENT TESTS
    // ============================================================================

    describe('removeAssignment', () => {
        it('should soft delete assignment successfully', async () => {
            const existingAssignment: StudentTeacherAssignment = {
                id: 'assignment-123',
                studentId: 'student-123',
                teacherId: 'teacher-456',
                assignedBy: 'admin-789',
                assignedAt: Date.now() - 1000000,
                unassignedAt: null,
                status: 'active',
                coursesEnrolled: []
            };

            mockGet
                .mockResolvedValueOnce({
                    exists: () => true,
                    val: () => existingAssignment
                })
                .mockResolvedValueOnce({
                    exists: () => true,
                    val: () => ({ 'assignment-123': existingAssignment })
                });
            mockUpdate.mockResolvedValueOnce(undefined);
            mockSet.mockResolvedValueOnce(undefined); // History

            const result = await removeAssignment('assignment-123', 'No longer needed');

            expect(result.success).toBe(true);
            expect(mockUpdate).toHaveBeenCalled();
            const updateCall = mockUpdate.mock.calls[0][1];
            expect(updateCall).toMatchObject({
                'student_teacher_assignments/assignment-123/status': 'removed',
                'student_teacher_links/teacher-456/student-123': null,
            });
            expect(updateCall['student_teacher_assignments/assignment-123/unassignedAt']).toBeGreaterThan(0);
        });

        it('should set unassignedAt timestamp', async () => {
            const existingAssignment: StudentTeacherAssignment = {
                id: 'assignment-123',
                studentId: 'student-123',
                teacherId: 'teacher-456',
                assignedBy: 'admin-789',
                assignedAt: Date.now() - 1000000,
                unassignedAt: null,
                status: 'active',
                coursesEnrolled: []
            };

            mockGet
                .mockResolvedValueOnce({
                    exists: () => true,
                    val: () => existingAssignment
                })
                .mockResolvedValueOnce({
                    exists: () => false,
                    val: () => null
                });
            mockUpdate.mockResolvedValueOnce(undefined);
            mockSet.mockResolvedValueOnce(undefined);

            const beforeTime = Date.now();
            await removeAssignment('assignment-123');
            const afterTime = Date.now();

            const updateCall = mockUpdate.mock.calls[0][1];
            expect(updateCall['student_teacher_assignments/assignment-123/unassignedAt']).toBeGreaterThanOrEqual(beforeTime);
            expect(updateCall['student_teacher_assignments/assignment-123/unassignedAt']).toBeLessThanOrEqual(afterTime);
        });

        it('should validate assignment ID', async () => {
            const result = await removeAssignment('');

            expect(result.success).toBe(false);
            expect(result.error).toContain('Assignment ID is required');
        });

        it('should handle non-existent assignment', async () => {
            mockGet.mockResolvedValueOnce({
                exists: () => false,
                val: () => null
            });

            const result = await removeAssignment('non-existent-123');

            expect(result.success).toBe(false);
            expect(result.error).toContain('not found');
        });

        it('should create history entry on removal', async () => {
            const existingAssignment: StudentTeacherAssignment = {
                id: 'assignment-123',
                studentId: 'student-123',
                teacherId: 'teacher-456',
                assignedBy: 'admin-789',
                assignedAt: Date.now() - 1000000,
                unassignedAt: null,
                status: 'active',
                coursesEnrolled: []
            };

            mockGet
                .mockResolvedValueOnce({
                    exists: () => true,
                    val: () => existingAssignment
                })
                .mockResolvedValueOnce({
                    exists: () => false,
                    val: () => null
                });
            mockUpdate.mockResolvedValueOnce(undefined);
            mockSet.mockResolvedValueOnce(undefined);

            await removeAssignment('assignment-123', 'Test reason');

            // Verify history entry was created
            expect(mockSet).toHaveBeenCalledTimes(1);
            const historyCall = mockSet.mock.calls[0][1];
            expect(historyCall).toMatchObject({
                studentId: 'student-123',
                teacherId: 'teacher-456',
                action: 'unassigned',
                performedBy: 'admin-1',
                reason: 'Test reason'
            });
        });
    });

    // ============================================================================
    // GET ASSIGNMENTS BY TEACHER TESTS
    // ============================================================================

    describe('getAssignmentsByTeacher', () => {
        it('should return all active assignments for a teacher', async () => {
            const mockAssignments = {
                'assign-1': {
                    id: 'assign-1',
                    studentId: 'student-1',
                    teacherId: 'teacher-123',
                    assignedBy: 'admin',
                    assignedAt: Date.now(),
                    unassignedAt: null,
                    status: 'active',
                    coursesEnrolled: []
                },
                'assign-2': {
                    id: 'assign-2',
                    studentId: 'student-2',
                    teacherId: 'teacher-123',
                    assignedBy: 'admin',
                    assignedAt: Date.now(),
                    unassignedAt: null,
                    status: 'active',
                    coursesEnrolled: []
                },
                'assign-3': {
                    id: 'assign-3',
                    studentId: 'student-3',
                    teacherId: 'teacher-456', // Different teacher
                    assignedBy: 'admin',
                    assignedAt: Date.now(),
                    unassignedAt: null,
                    status: 'active',
                    coursesEnrolled: []
                }
            };

            mockGet.mockResolvedValueOnce({
                exists: () => true,
                val: () => mockAssignments
            });

            const result = await getAssignmentsByTeacher('teacher-123');

            expect(mockRef).toHaveBeenCalledWith(expect.anything(), 'student_teacher_assignments');
            expect(mockOrderByChild).toHaveBeenCalledWith('teacherId');
            expect(mockEqualTo).toHaveBeenCalledWith('teacher-123');
            expect(mockQuery).toHaveBeenCalledWith(
                { path: 'student_teacher_assignments' },
                { orderByChild: 'teacherId' },
                { equalTo: 'teacher-123' }
            );
            expect(result).toHaveLength(2);
            expect(result.every(a => a.teacherId === 'teacher-123')).toBe(true);
            expect(result.every(a => a.status === 'active')).toBe(true);
        });

        it('should propagate database errors instead of returning empty array', async () => {
            mockGet.mockRejectedValueOnce(new Error('Permission denied'));

            await expect(getAssignmentsByTeacher('teacher-123')).rejects.toThrow('Permission denied');
        });

        it('should exclude removed assignments', async () => {
            const mockAssignments = {
                'assign-1': {
                    id: 'assign-1',
                    studentId: 'student-1',
                    teacherId: 'teacher-123',
                    status: 'active',
                    assignedBy: 'admin',
                    assignedAt: Date.now(),
                    unassignedAt: null,
                    coursesEnrolled: []
                },
                'assign-2': {
                    id: 'assign-2',
                    studentId: 'student-2',
                    teacherId: 'teacher-123',
                    status: 'removed',
                    assignedBy: 'admin',
                    assignedAt: Date.now() - 1000000,
                    unassignedAt: Date.now(),
                    coursesEnrolled: []
                }
            };

            mockGet.mockResolvedValueOnce({
                exists: () => true,
                val: () => mockAssignments
            });

            const result = await getAssignmentsByTeacher('teacher-123');

            expect(result).toHaveLength(1);
            expect(result[0].status).toBe('active');
        });

        it('should return empty array for teacher with no assignments', async () => {
            mockGet.mockResolvedValueOnce({
                exists: () => false,
                val: () => null
            });

            const result = await getAssignmentsByTeacher('teacher-no-students');

            expect(result).toEqual([]);
        });

        it('should validate teacher ID', async () => {
            const result = await getAssignmentsByTeacher('');

            expect(result).toEqual([]);
        });
    });

    // ============================================================================
    // GET ASSIGNMENTS BY STUDENT TESTS
    // ============================================================================

    describe('getAssignmentsByStudent', () => {
        it('should return all active assignments for a student', async () => {
            const mockAssignments = {
                'assign-1': {
                    id: 'assign-1',
                    studentId: 'student-123',
                    teacherId: 'teacher-1',
                    assignedBy: 'admin',
                    assignedAt: Date.now(),
                    unassignedAt: null,
                    status: 'active',
                    coursesEnrolled: []
                },
                'assign-2': {
                    id: 'assign-2',
                    studentId: 'student-123',
                    teacherId: 'teacher-2',
                    assignedBy: 'admin',
                    assignedAt: Date.now(),
                    unassignedAt: null,
                    status: 'active',
                    coursesEnrolled: []
                }
            };

            mockGet.mockResolvedValueOnce({
                exists: () => true,
                val: () => mockAssignments
            });

            const result = await getAssignmentsByStudent('student-123');

            expect(mockOrderByChild).toHaveBeenCalledWith('studentId');
            expect(mockEqualTo).toHaveBeenCalledWith('student-123');
            expect(result).toHaveLength(2);
            expect(result.every(a => a.studentId === 'student-123')).toBe(true);
        });

        it('should support students with multiple teachers', async () => {
            const mockAssignments = {
                'assign-1': {
                    id: 'assign-1',
                    studentId: 'student-123',
                    teacherId: 'teacher-1',
                    status: 'active',
                    assignedBy: 'admin',
                    assignedAt: Date.now(),
                    unassignedAt: null,
                    coursesEnrolled: []
                },
                'assign-2': {
                    id: 'assign-2',
                    studentId: 'student-123',
                    teacherId: 'teacher-2',
                    status: 'active',
                    assignedBy: 'admin',
                    assignedAt: Date.now(),
                    unassignedAt: null,
                    coursesEnrolled: []
                },
                'assign-3': {
                    id: 'assign-3',
                    studentId: 'student-123',
                    teacherId: 'teacher-3',
                    status: 'active',
                    assignedBy: 'admin',
                    assignedAt: Date.now(),
                    unassignedAt: null,
                    coursesEnrolled: []
                }
            };

            mockGet.mockResolvedValueOnce({
                exists: () => true,
                val: () => mockAssignments
            });

            const result = await getAssignmentsByStudent('student-123');

            expect(result).toHaveLength(3);
            const teacherIds = result.map(a => a.teacherId);
            expect(teacherIds).toContain('teacher-1');
            expect(teacherIds).toContain('teacher-2');
            expect(teacherIds).toContain('teacher-3');
        });
    });

    // ============================================================================
    // IS STUDENT ASSIGNED TO TEACHER TESTS
    // ============================================================================

    describe('isStudentAssignedToTeacher', () => {
        it('should return true when assignment exists', async () => {
            const mockAssignments = {
                'assign-1': {
                    id: 'assign-1',
                    studentId: 'student-123',
                    teacherId: 'teacher-456',
                    status: 'active',
                    assignedBy: 'admin',
                    assignedAt: Date.now(),
                    unassignedAt: null,
                    coursesEnrolled: []
                }
            };

            mockGet.mockResolvedValueOnce({
                exists: () => true,
                val: () => mockAssignments
            });

            const result = await isStudentAssignedToTeacher('student-123', 'teacher-456');

            expect(result).toBe(true);
        });

        it('should return false when assignment does not exist', async () => {
            mockGet.mockResolvedValueOnce({
                exists: () => false,
                val: () => null
            });

            const result = await isStudentAssignedToTeacher('student-123', 'teacher-456');

            expect(result).toBe(false);
        });

        it('should return false for removed assignments', async () => {
            const mockAssignments = {
                'assign-1': {
                    id: 'assign-1',
                    studentId: 'student-123',
                    teacherId: 'teacher-456',
                    status: 'removed',
                    assignedBy: 'admin',
                    assignedAt: Date.now() - 1000000,
                    unassignedAt: Date.now(),
                    coursesEnrolled: []
                }
            };

            mockGet.mockResolvedValueOnce({
                exists: () => true,
                val: () => mockAssignments
            });

            const result = await isStudentAssignedToTeacher('student-123', 'teacher-456');

            expect(result).toBe(false);
        });
    });

    // ============================================================================
    // SUBSCRIPTION TESTS
    // ============================================================================

    describe('subscribeToAssignments', () => {
        it('should call callback with user assignments', () => {
            const mockCallback = vi.fn();
            const mockAssignments = {
                'assign-1': {
                    id: 'assign-1',
                    studentId: 'student-123',
                    teacherId: 'teacher-456',
                    status: 'active',
                    assignedBy: 'admin',
                    assignedAt: Date.now(),
                    unassignedAt: null,
                    coursesEnrolled: []
                }
            };

            mockOnValue.mockImplementation((ref, callback) => {
                callback({
                    exists: () => true,
                    val: () => mockAssignments
                });
                return vi.fn(); // Unsubscribe function
            });

            subscribeToAssignments('student-123', mockCallback);

            expect(mockCallback).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({
                        studentId: 'student-123'
                    })
                ])
            );
        });

        it('should return combined unsubscribe function for indexed teacher and student queries', () => {
            const unsubTeacher = vi.fn();
            const unsubStudent = vi.fn();
            mockOnValue.mockReturnValueOnce(unsubTeacher).mockReturnValueOnce(unsubStudent);

            const unsubscribe = subscribeToAssignments('student-123', vi.fn());

            expect(typeof unsubscribe).toBe('function');
            expect(mockOrderByChild).toHaveBeenCalledWith('teacherId');
            expect(mockOrderByChild).toHaveBeenCalledWith('studentId');
            expect(mockEqualTo).toHaveBeenCalledWith('student-123');
            unsubscribe();
            expect(unsubTeacher).toHaveBeenCalledTimes(1);
            expect(unsubStudent).toHaveBeenCalledTimes(1);
        });

        it('should handle empty assignments', () => {
            const mockCallback = vi.fn();

            mockOnValue.mockImplementation((ref, callback) => {
                callback({
                    exists: () => false,
                    val: () => null
                });
                return vi.fn();
            });

            subscribeToAssignments('student-123', mockCallback);

            expect(mockCallback).toHaveBeenCalledWith([]);
        });
    });

    // ============================================================================
    // CREATE STUDENT REQUEST TESTS
    // ============================================================================

    describe('createStudentRequest', () => {
        it('should create request successfully', async () => {
            mockGet.mockResolvedValueOnce({ exists: () => false, val: () => null });
            mockSet.mockResolvedValueOnce(undefined);

            const result = await createStudentRequest('teacher-123', 'student@example.com');

            expect(result.success).toBe(true);
            expect(result.requestId).toBeTruthy();
            expect(mockSet).toHaveBeenCalledTimes(1);
        });

        it('should validate required fields', async () => {
            const result = await createStudentRequest('', '');

            expect(result.success).toBe(false);
            expect(result.error).toContain('required');
        });

        it('should prevent duplicate pending requests', async () => {
            const existingRequest: AssignmentRequest = {
                id: 'request-123',
                teacherId: 'teacher-123',
                studentEmail: 'student@example.com',
                requestedAt: Date.now(),
                status: 'pending'
            };

            mockGet.mockResolvedValueOnce({
                exists: () => true,
                val: () => { return { 'request-123': existingRequest }; }
            });

            const result = await createStudentRequest('teacher-123', 'student@example.com');

            expect(result.success).toBe(false);
            expect(result.error).toContain('already exists');
        });

        it('should create request with canonicalized lowercase email', async () => {
            mockGet.mockResolvedValueOnce({ exists: () => false, val: () => null });
            mockSet.mockResolvedValueOnce(undefined);

            await createStudentRequest('teacher-123', '  Student@Example.COM  ');

            const requestCall = mockSet.mock.calls[0][1];
            expect(requestCall).toMatchObject({
                teacherId: 'teacher-123',
                studentEmail: 'student@example.com',
                status: 'pending'
            });
            expect(requestCall.requestedAt).toBeGreaterThan(0);
        });
    });

    // ============================================================================
    // APPROVE/DENY REQUEST TESTS
    // ============================================================================

    describe('requestManagement', () => {
        const mockRequest: AssignmentRequest = {
            id: 'request-123',
            teacherId: 'teacher-1',
            studentEmail: 'student@example.com',
            requestedAt: Date.now(),
            status: 'pending'
        };

        const mockStudent = {
            uid: 'student-123',
            email: 'student@example.com',
            displayName: 'Student Name',
            role: 'student'
        };

        describe('getAllAssignmentRequests', () => {
            it('should return all requests sorted by date', async () => {
                const req1 = { ...mockRequest, id: 'r1', requestedAt: 100 };
                const req2 = { ...mockRequest, id: 'r2', requestedAt: 200 };

                mockGet.mockResolvedValueOnce({
                    exists: () => true,
                    val: () => ({ r1: req1, r2: req2 })
                });

                const result = await getAllAssignmentRequests();
                expect(result).toHaveLength(2);
                expect(result[0].id).toBe('r2'); // Newer first
                expect(result[1].id).toBe('r1');
            });

            it('should return empty array if no requests', async () => {
                mockGet.mockResolvedValueOnce({
                    exists: () => false,
                    val: () => null
                });

                const result = await getAllAssignmentRequests();
                expect(result).toEqual([]);
            });
        });

        describe('getAssignmentRequestsByTeacher', () => {
            it('should query only the specified teacher requests sorted newest first', async () => {
                const req1 = { ...mockRequest, id: 'r1', teacherId: 'teacher-1', requestedAt: 100 };
                const req2 = { ...mockRequest, id: 'r2', teacherId: 'teacher-1', requestedAt: 300 };
                const other = { ...mockRequest, id: 'r3', teacherId: 'teacher-2', requestedAt: 500 };

                mockGet.mockResolvedValueOnce({
                    exists: () => true,
                    val: () => ({ r1: req1, r2: req2, r3: other }),
                });

                const result = await getAssignmentRequestsByTeacher('teacher-1');

                expect(mockOrderByChild).toHaveBeenCalledWith('teacherId');
                expect(mockEqualTo).toHaveBeenCalledWith('teacher-1');
                expect(result.map((r) => r.id)).toEqual(['r2', 'r1']);
            });

            it('should return empty array when teacherId is empty', async () => {
                const result = await getAssignmentRequestsByTeacher('');
                expect(result).toEqual([]);
                expect(mockGet).not.toHaveBeenCalled();
            });

            it('should propagate database errors instead of returning empty array', async () => {
                mockGet.mockRejectedValueOnce(new Error('Requests unavailable'));

                await expect(getAssignmentRequestsByTeacher('teacher-1')).rejects.toThrow('Requests unavailable');
            });
        });

        describe('approveStudentRequest', () => {
            it('should approve request and create assignment', async () => {
                // 1. Get request
                const mockRequestSnapshot = {
                    exists: () => true,
                    val: () => mockRequest
                };
                mockGet.mockResolvedValueOnce(mockRequestSnapshot);

                // 2. Find student (Mock userService)
                const mockStudentUser = { uid: 'student-123', email: 'student@example.com', displayName: 'Student Name' };
                (getUserByEmail as any).mockResolvedValue(mockStudentUser);

                // Existing assignments are checked before the atomic root update.
                mockGet.mockResolvedValueOnce({ exists: () => false, val: () => null });
                mockUpdate.mockResolvedValueOnce(undefined);

                const result = await approveStudentRequest('request-123', 'admin-1');

                expect(result.success).toBe(true);
                expect(mockUpdate).toHaveBeenCalled();
                const updateArgs = mockUpdate.mock.calls[0];
                expect(updateArgs[1]).toHaveProperty('student_requests/request-123');
                expect(updateArgs[1]['student_requests/request-123']).toMatchObject({
                    status: 'approved', studentId: 'student-123', assignmentId: 'mock-id-123',
                });
                expect(notifyCommittedEvent).toHaveBeenCalledWith({ eventKind: 'assignment-approved',
                    requestId: 'request-123', occurredAt: expect.any(Number) });
                expect(mockUpdate.mock.invocationCallOrder[0]).toBeLessThan(
                    vi.mocked(notifyCommittedEvent).mock.invocationCallOrder[0]!,
                );
                expect(updateArgs[1]).toHaveProperty('student_teacher_assignments/mock-id-123');
                expect(updateArgs[1]).toHaveProperty('student_teacher_links/teacher-1/student-123', true);
                expect(updateArgs[1]).toHaveProperty('assignment_history/mock-id-123');
            });

            it('keeps committed approval successful when notice delivery fails', async () => {
                mockGet.mockResolvedValueOnce({ exists: () => true, val: () => mockRequest });
                (getUserByEmail as any).mockResolvedValueOnce({ uid: 'student-123' });
                mockGet.mockResolvedValueOnce({ exists: () => false, val: () => null });
                mockUpdate.mockResolvedValueOnce(undefined);
                vi.mocked(notifyCommittedEvent).mockImplementationOnce(() => { throw new Error('notice unavailable'); });
                await expect(approveStudentRequest('request-123', 'admin-1')).resolves.toEqual({ success: true });
            });

            it('does not notify when the approval commit fails', async () => {
                mockGet.mockResolvedValueOnce({ exists: () => true, val: () => mockRequest });
                (getUserByEmail as any).mockResolvedValueOnce({ uid: 'student-123' });
                mockGet.mockResolvedValueOnce({ exists: () => false, val: () => null });
                mockUpdate.mockRejectedValueOnce(new Error('write denied'));
                await expect(approveStudentRequest('request-123', 'admin-1')).resolves.toMatchObject({ success: false });
                expect(notifyCommittedEvent).not.toHaveBeenCalled();
            });

            it('should handle student not found', async () => {
                mockGet.mockResolvedValueOnce({
                    exists: () => true,
                    val: () => mockRequest
                });

                (getUserByEmail as any).mockResolvedValueOnce(null);

                const result = await approveStudentRequest('request-123', 'admin-1');

                expect(result.success).toBe(false);
                expect(result.error).toContain('not found');
            });

            it('should handle non-pending requests', async () => {
                mockGet.mockResolvedValueOnce({
                    exists: () => true,
                    val: () => ({ ...mockRequest, status: 'approved' })
                });

                const result = await approveStudentRequest('request-123', 'admin-1');

                expect(result.success).toBe(false);
                expect(result.error).toContain('not pending');
            });
        });

        describe('denyStudentRequest', () => {
            it('should deny request', async () => {
                mockGet.mockResolvedValueOnce({
                    exists: () => true,
                    val: () => mockRequest
                });

                mockUpdate.mockResolvedValueOnce(undefined);

                const result = await denyStudentRequest('request-123', 'admin-1');

                expect(result.success).toBe(true);
                if (mockUpdate.mock.calls.length === 0) {
                    console.error('mockUpdate was NOT called for deny');
                }

                expect(mockUpdate).toHaveBeenCalled();
                const updateArgs = mockUpdate.mock.calls[0];
                expect(updateArgs[1]).toMatchObject({ status: 'denied' });
            });
        });
    });
});
