import { useRef, useState } from 'react'
import { supportFileSize } from './SupportMessages.jsx'

const types = {
  'application/pdf': /\.pdf$/i, 'image/jpeg': /\.jpe?g$/i,
  'image/png': /\.png$/i, 'video/mp4': /\.mp4$/i,
}

export function validateSupportFile(file) {
  if (!file) return ''
  if (!types[file.type]?.test(file.name)) return 'Choose a PDF, JPEG, PNG or MP4 file.'
  if (!file.size || file.size > 5 * 1024 * 1024) return 'Choose a nonempty file no larger than 5 MB.'
  if (file.name.length > 255 || /[\\/\x00-\x1f\x7f]/.test(file.name)) return 'Choose a file with a valid filename.'
  return ''
}

export default function SupportComposer({ draft, sending, sendFailed, progress, disabled, onEdit, onSend, onCancel }) {
  const input = useRef(null)
  const [validation, setValidation] = useState('')
  const length = Array.from(draft.body).length
  function selectFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const error = validateSupportFile(file)
    setValidation(error)
    if (!error) onEdit({ file })
  }
  function submit(event) {
    event.preventDefault()
    if (disabled || sending || length > 4000 || (!draft.body.trim() && !draft.file)) return
    onSend()
  }
  return (
    <form className="support-composer" onSubmit={submit}>
      <label htmlFor="support-message-input" className="visually-hidden">Message to support</label>
      <textarea id="support-message-input" value={draft.body} onChange={event => onEdit({ body: event.target.value })}
        rows={2} placeholder="Write a message…" disabled={disabled || sending} aria-describedby="support-draft-help" />
      <div id="support-draft-help" className="support-draft-help">
        <span>PDF, JPEG, PNG, MP4 · max 5 MB</span><span>{length}/4000</span>
      </div>
      {draft.file && (
        <div className="support-file-preview">
          <i className="bi bi-paperclip" aria-hidden="true" />
          <span>{draft.file.name} <small>({supportFileSize(draft.file.size)})</small></span>
          <button type="button" disabled={disabled || sending} aria-label="Remove attachment"
            onClick={() => { setValidation(''); onEdit({ file: null }) }}>Remove</button>
        </div>
      )}
      {validation && <p role="alert" className="support-error">{validation}</p>}
      {sending && (
        <div role="status" className="support-upload">
          {draft.file ? (progress === null ? 'Uploading attachment…' : 'Uploading attachment: ' + progress + '%') : 'Sending message…'}
          {draft.file && <progress aria-label="Attachment upload progress" max={100} value={progress ?? undefined} />}
        </div>
      )}
      <div className="support-composer-actions">
        <input ref={input} type="file" hidden accept=".pdf,.jpg,.jpeg,.png,.mp4,application/pdf,image/jpeg,image/png,video/mp4"
          aria-label="Select support attachment" onChange={selectFile} disabled={disabled || sending} />
        <button type="button" className="btn btn-outline-primary btn-sm" disabled={disabled || sending}
          onClick={() => input.current?.click()}><i className="bi bi-paperclip" aria-hidden="true" /> Attach file</button>
        {sending
          ? <button type="button" className="btn btn-outline-primary btn-sm" onClick={onCancel}>Cancel send</button>
          : <button type="submit" className="btn btn-primary btn-sm"
            disabled={disabled || length > 4000 || (!draft.body.trim() && !draft.file)}>
            {sendFailed ? 'Retry send' : 'Send message'}
          </button>}
      </div>
    </form>
  )
}
