import { CourseDialogFeedback } from './CourseDialogFeedback';
import React, { useEffect, useState } from 'react';
import { NativeDialog } from '../assignment/NativeDialog';
import { formatCourseVietnamDate } from '../../pages/teacher-courses/coursePresentation';
import './CourseSubsurfaces.css';
import {
  approveCourseRequest,
  getRequestsByCourse,
  processCourseRequest,
} from '../../services/courseRequestManager';
import type { CourseRequest } from '../../types/course.types';
import { useAuth } from '../../hooks/useAuth';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { toast } from '../modern/ToastNotification';

interface RequestReviewListProps {
  courseId: string;
  courseName?: string;
}

export const RequestReviewList: React.FC<RequestReviewListProps> = ({ courseId }) => {
  const { user } = useAuth();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.courses, { trackPageView: false });
  const [requests, setRequests] = useState<CourseRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [processing, setProcessing] = useState<string | null>(null);

  // Denial Modal State
  const [denialRequest, setDenialRequest] = useState<CourseRequest | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setRequests([]);
    setDenialRequest(null);
    getRequestsByCourse(courseId)
      .then((rows) => {
        if (active) setRequests(rows.filter((r) => r.status === 'pending'));
      })
      .catch(() => {
        if (active) setError('Failed to load requests');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [courseId]);
  const handleApprove = async (request: CourseRequest) => {
    if (!user) return;
    trackAction('approveCourseRequest', { requestId: request.id });
    setProcessing(request.id);
    try {
      const processed = await approveCourseRequest(request.id, user.uid);
      if (!processed.success) throw new Error(processed.error || 'Could not process request');
      setRequests((prev) => prev.filter((r) => r.id !== request.id));
      toast.success('Course request approved.');
    } catch (err) {
      toast.error(
        'Failed to approve request: ' + (err instanceof Error ? err.message : 'Unknown error'),
      );
    } finally {
      setProcessing(null);
    }
  };

  const handleDeny = async () => {
    if (!user || !denialRequest) return;
    trackAction('denyCourseRequest', { requestId: denialRequest.id });
    setProcessing(denialRequest.id);
    try {
      const processed = await processCourseRequest(
        denialRequest.id,
        'denied',
        user.uid,
        rejectionReason,
      );
      if (!processed.success) throw new Error(processed.error || 'Could not process request');
      setRequests((prev) => prev.filter((r) => r.id !== denialRequest.id));
      setDenialRequest(null);
      setRejectionReason('');
      toast.success('Course request denied.');
    } catch {
      toast.error('Failed to deny request');
    } finally {
      setProcessing(null);
    }
  };

  const close = () => setDenialRequest(null);
  return (
    <div className="course-subsurface">
      {loading ? (
        <p role="status">Loading requests...</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : !requests.length ? (
        <p className="course-panel">No pending requests</p>
      ) : (
        <div className="course-table">
          <table>
            <thead>
              <tr>
                {['Student', 'Type', 'Requested', 'Expires', 'Actions'].map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td>
                    <strong>{r.studentName || 'Unknown Student'}</strong>
                    <small>{r.studentId}</small>
                  </td>
                  <td>{r.type === 'join' ? 'Enrollment' : 'Unenrollment'}</td>
                  <td>{formatCourseVietnamDate(r.requestedAt)}</td>
                  <td>
                    {formatCourseVietnamDate(r.expiresAt)}
                    {r.expiresAt < Date.now() && <small>Expired</small>}
                  </td>
                  <td>
                    <div className="course-row">
                      <button
                        aria-label="Approve request"
                        disabled={!!processing}
                        onClick={() => handleApprove(r)}
                      >
                        Approve
                      </button>
                      <button
                        aria-label="Deny request"
                        disabled={!!processing}
                        onClick={() => {
                          setRejectionReason('');
                          setDenialRequest(r);
                        }}
                      >
                        Deny
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <NativeDialog
        opened={!!denialRequest}
        onClose={close}
        title="Deny Request"
        busy={!!processing}
        size="sm"
        className="teacher-modal-dialog"
      >
        <CourseDialogFeedback />
        <div className="course-subsurface">
          Deny the {denialRequest?.type} request from{' '}
          {denialRequest?.studentName || denialRequest?.studentId}?
          <label>
            Rejection Reason (Optional)
            <input value={rejectionReason} onChange={(e) => setRejectionReason(e.target.value)} />
          </label>
          <div className="teacher-confirm-dialog__actions">
            <button onClick={close} disabled={!!processing}>
              Cancel
            </button>
            <button className="is-danger" disabled={!!processing} onClick={handleDeny}>
              Reject Request
            </button>
          </div>
        </div>
      </NativeDialog>
    </div>
  );
};
