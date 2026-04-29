
import { CheckCircle, XCircle } from 'lucide-react'

export function ToastList({ toasts }) {
  return (
    <div className="toast-wrap">
      {toasts.map(t => (
        <div key={t.id} className={`toast toast-${t.type}`}>
          {t.type === 'ok'
            ? <CheckCircle size={14} color="var(--green)" />
            : <XCircle size={14} color="var(--red)" />}
          {t.msg}
        </div>
      ))}
    </div>
  )
}
