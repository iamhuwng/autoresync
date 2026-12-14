import { useRef } from 'react';
import { useDialogToastTarget } from '../modern/ToastNotification';

// Native dialogs make the page toast host inert. Keep the shared queue in the top layer.
export function CourseDialogFeedback() {
  const host = useRef<HTMLDivElement>(null);
  useDialogToastTarget(host, true);
  return <div className="course-dialog-feedback" ref={host} />;
}
