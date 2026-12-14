import React from 'react';
import { IconAlertTriangle, IconSchool } from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from './assignment/NativeDialog';
import { AudioModeSelector } from './test/AudioModeSelector';
import './teacher-ui/TeacherMaterialsModals.css';

const ClassSelectionModal = ({ opened, onClose, onConfirm, classes, selectedClassId, onClassChange, isListening, selectedAudioMode, onAudioModeChange, lastUsedAudioMode, showAudioModeError, examMode, onExamModeChange }) => (
  <NativeDialog opened={opened} onClose={onClose} title={isListening ? 'Start Listening Test Session' : 'Start Session'} className="tm-modal tm-modal--md">
    <div className="tm-stack">
      <p className="tm-muted">Would you like to link this session to a specific class?</p>
      <label className="tm-field">
        <span className="tm-label">Select Class (Optional)</span>
        <select ref={setNativeDialogAutofocus} className="tm-select" value={selectedClassId ?? ''} onChange={(event) => onClassChange(event.target.value || null)}>
          <option value="">No class (standalone session)</option>
          {classes.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {isListening && (
        <div className="tm-stack tm-stack--tight">
          <label className="tm-label">Audio Mode <span className="tm-required">*</span></label>
          <AudioModeSelector value={selectedAudioMode} onChange={onAudioModeChange} required disabled={false} lastUsedMode={lastUsedAudioMode} />
          {showAudioModeError && <div role="alert" className="tm-callout tm-callout--error"><IconAlertTriangle size={17} aria-hidden="true" /><span>You must select an audio mode to start the test</span></div>}
        </div>
      )}
      <div className={`tm-switch-card${examMode ? ' is-on' : ''}`}>
        <label className="tm-switch-card__row" style={{ justifyContent: 'flex-start' }}>
          <input type="checkbox" className="tm-switch-card__input" checked={examMode} onChange={(event) => onExamModeChange(event.target.checked)} />
          <span className="tm-stack tm-stack--tight">
            <span className="tm-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IconSchool size={17} aria-hidden="true" />
              <span>Exam Mode</span>
            </span>
            <span className="tm-muted">Disable all student accommodations for this session</span>
          </span>
        </label>
        {examMode && (
          <div className="tm-switch-card__impact" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <IconAlertTriangle size={16} aria-hidden="true" style={{ flex: '0 0 auto' }} />
            <span>Student accommodations (extra time, unlimited replays, etc.) will not apply</span>
          </div>
        )}
      </div>
      <div className="tm-footer tm-footer--inline"><div className="tm-footer__actions">
        <button type="button" className="tm-btn" onClick={onClose}>Cancel</button>
        <button type="button" className="tm-btn tm-btn--primary" onClick={onConfirm}>Start Session</button>
      </div></div>
    </div>
  </NativeDialog>
);

export default ClassSelectionModal;
