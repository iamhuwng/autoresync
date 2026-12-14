import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ExtendCourseModal } from './ExtendCourseModal';
import { extendCourseDuration } from '../../services/enrollmentManager';
const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services/enrollmentManager',()=>({extendCourseDuration:vi.fn()}));
vi.mock('../modern/ToastNotification',()=>({toast}));
const renderModal=(props:Partial<React.ComponentProps<typeof ExtendCourseModal>>={})=>render(<ExtendCourseModal opened={true} onClose={vi.fn()} classCourseId="link1" onSuccess={vi.fn()} {...props}/>);
beforeEach(()=>{vi.clearAllMocks();(extendCourseDuration as any).mockResolvedValue({success:true});});
describe('ExtendCourseModal',()=>{
 it('submits extension request',async()=>{const success=vi.fn();renderModal({onSuccess:success});fireEvent.change(screen.getByLabelText('Extend by'),{target:{value:'10'}});fireEvent.click(screen.getByRole('button',{name:'Extend'}));await waitFor(()=>expect(extendCourseDuration).toHaveBeenCalledWith('link1',{value:10,unit:'days'}));expect(success).toHaveBeenCalled();});
 it.each(['0','-2'])('rejects invalid duration %s',async(value)=>{renderModal();fireEvent.change(screen.getByLabelText('Extend by'),{target:{value}});fireEvent.click(screen.getByRole('button',{name:'Extend'}));expect(await screen.findByRole('alert')).toHaveTextContent('positive whole number');expect(extendCourseDuration).not.toHaveBeenCalled();});
 it('disables submit without class course id',()=>{renderModal({classCourseId:null});expect(screen.getByRole('button',{name:'Extend'})).toBeDisabled();});
 it('shows service failure toast',async()=>{(extendCourseDuration as any).mockResolvedValue({success:false,error:'Failed'});renderModal();fireEvent.click(screen.getByRole('button',{name:'Extend'}));await waitFor(()=>expect(toast.error).toHaveBeenCalledWith('Failed'));});
});