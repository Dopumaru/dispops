import { useState, useEffect, useRef, useCallback } from 'react'
import { api } from '../lib/api'
import { Send, Upload, X, StopCircle, History, Zap, Table2, Pause, Play, Eye, Image, Video, Mic, FileText, Clock, BookTemplate, Copy, AlertTriangle, Users, Bot } from 'lucide-react'
import { SpeedSlider, getDefaultRate, getLimits } from '../components/SpeedSlider'
import { TemplatePickerModal } from './Templates'
import { MessageEditor as MsgEditor } from '../components/MessageEditor'

/* ── StatusBadge ──────────────────────────────────────────────────────────────────────── */
function StatusBadge({ status }) {
  const map = {
    pending:        ['badge-yellow', 'Pendente'],
    fetching_leads: ['badge-blue',   'Buscando leads'],
    running:        ['badge-blue',   'Rodando'],
    paused:         ['badge-yellow', 'Pausado'],
    completed:      ['badge-green',  'Concluído'],
    done:           ['badge-green',  'Concluído'],
    canceled:       ['badge-gray',   'Cancelado'],
    interrupted:    ['badge-gray',   'Interrompido'],
    failed:         ['badge-red',    'Falhou'],
  }
  const [cls, label] = map[status] || ['badge-gray', status]
  return <span className={`badge ${cls}`}>{label}</span>
}

// ... restante do arquivo permanece igual ao que já está na main
