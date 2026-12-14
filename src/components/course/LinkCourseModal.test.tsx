import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { LinkCourseModal } from './LinkCourseModal';
import { getCoursesByOwner } from '../../services/courseManager';
import { linkCourseToClass } from '../../services/enrollmentManager';
const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services/courseManager',()=>({getCoursesByOwner:vi.fn()}));
vi.mock('../../services/enrollmentManager',()=>({linkCourseToClass:vi.fn()}));
vi.mock('../modern/ToastNotification',()=>({ toast }));
const renderModal=(props:Partial<React.ComponentProps<typeof LinkCourseModal>>={})=>render(<LinkCourseModal opened={true} onClose={vi.fn()} classId="class1" teacherId="teacher1" onSuccess={vi.fn()} {...props}/>);
const courses=[{id:'c1',name:'Course 1',code:'C1',archivedAt:null},{id:'c2',name:'Course 2',code:'C2',archivedAt:null},{id:'old',name:'Archived',code:'OLD',archivedAt:123}];
beforeEach(()=>{vi.clearAllMocks();(getCoursesByOwner as any).mockResolvedValue(courses);(linkCourseToClass as any).mockResolvedValue({success:true});});
describe('LinkCourseModal',()=>{
 it('loads and excludes archived courses',async()=>{renderModal();await waitFor(()=>expect(screen.getByText('Course 1')).toBeInTheDocument());expect(screen.queryByText('Archived')).not.toBeInTheDocument();});
 it('shows load error and retries',async()=>{(getCoursesByOwner as any).mockRejectedValueOnce(new Error('fail')).mockResolvedValueOnce(courses);renderModal();await waitFor(()=>expect(screen.getByText('Failed to load your courses.')).toBeInTheDocument());fireEvent.click(screen.getByRole('button',{name:'Retry'}));await waitFor(()=>expect(screen.getByText('Course 1')).toBeInTheDocument());});
 it('filters, selects, and submits',async()=>{const success=vi.fn();renderModal({onSuccess:success});await waitFor(()=>expect(screen.getByText('Course 1')).toBeInTheDocument());fireEvent.change(screen.getByPlaceholderText('Search your courses...'),{target:{value:'course 2'}});expect(screen.queryByText('Course 1')).not.toBeInTheDocument();fireEvent.click(screen.getByText('Course 2'));fireEvent.click(screen.getByRole('button',{name:'Link Course'}));await waitFor(()=>expect(linkCourseToClass).toHaveBeenCalledWith('class1','c2',{value:1,unit:'months'},true));expect(success).toHaveBeenCalled();});
 it('shows service failure toast',async()=>{(linkCourseToClass as any).mockResolvedValue({success:false,error:'No access'});renderModal();await waitFor(()=>screen.getByText('Course 1'));fireEvent.click(screen.getByText('Course 1'));fireEvent.click(screen.getByRole('button',{name:'Link Course'}));await waitFor(()=>expect(toast.error).toHaveBeenCalledWith('No access'));});
 it('resets when reopened',async()=>{const {rerender}=renderModal();await waitFor(()=>screen.getByText('Course 1'));fireEvent.change(screen.getByPlaceholderText('Search your courses...'),{target:{value:'Course 2'}});rerender(<LinkCourseModal opened={false} onClose={vi.fn()} classId="class1" teacherId="teacher1" onSuccess={vi.fn()}/>);rerender(<LinkCourseModal opened={true} onClose={vi.fn()} classId="class1" teacherId="teacher1" onSuccess={vi.fn()}/>);expect(screen.getByPlaceholderText('Search your courses...')).toHaveValue('');});
});