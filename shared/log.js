// shared/log.js — logger estruturado com cores ANSI para Railway/terminais modernos
'use strict'

// ── Cores ANSI ────────────────────────────────────────────────────────────────
const R      = '\x1b[0m'
const BOLD   = '\x1b[1m'
const DIM    = '\x1b[2m'
const RED    = '\x1b[31m'
const GREEN  = '\x1b[32m'
const YELLOW = '\x1b[33m'
const BLUE   = '\x1b[34m'
const MAGENTA= '\x1b[35m'
const CYAN   = '\x1b[36m'
const GRAY   = '\x1b[90m'

const c = {
  red:     s => `${RED}${s}${R}`,
  green:   s => `${GREEN}${s}${R}`,
  yellow:  s => `${YELLOW}${s}${R}`,
  blue:    s => `${BLUE}${s}${R}`,
  magenta: s => `${MAGENTA}${s}${R}`,
  cyan:    s => `${CYAN}${s}${R}`,
  gray:    s => `${GRAY}${s}${R}`,
  bold:    s => `${BOLD}${s}${R}`,
  dim:     s => `${DIM}${s}${R}`,
}

// ── Timestamp ─────────────────────────────────────────────────────────────────
function ts() {
  return c.gray(new Date().toLocaleTimeString('pt-BR', { hour12: false }))
}

// ── Tag do módulo ─────────────────────────────────────────────────────────────
const MODULE_COLORS = {
  API:    CYAN,
  WORKER: MAGENTA,
  CRON:   BLUE,
  DB:     GRAY,
}
function moduleTag(mod) {
  const col = MODULE_COLORS[mod] || GRAY
  return `${c.gray('[')}${col}${BOLD}${mod.padEnd(6)}${R}${c.gray(']')}`
}

// ── Pares key=value coloridos ─────────────────────────────────────────────────
function kv(pairs) {
  if (!pairs || typeof pairs !== 'object') return ''
  const parts = Object.entries(pairs)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${c.gray(k + '=')}${c.cyan(String(v))}`)
  return parts.length ? '  ' + parts.join(c.gray('  ')) : ''
}

// ── Separador visual ──────────────────────────────────────────────────────────
function separator(label = '') {
  const line = '─'.repeat(label ? 2 : 60)
  if (!label) return console.log(c.gray(line))
  console.log(c.gray('─── ') + c.bold(label) + c.gray(' ' + '─'.repeat(Math.max(0, 56 - label.length))))
}

// ── API de log pública ────────────────────────────────────────────────────────

function ok(mod, msg, pairs) {
  console.log(`${ts()} ${moduleTag(mod)} ${c.green('✓')} ${msg}${kv(pairs)}`)
}

function info(mod, msg, pairs) {
  console.log(`${ts()} ${moduleTag(mod)} ${c.blue('›')} ${msg}${kv(pairs)}`)
}

function warn(mod, msg, pairs) {
  console.warn(`${ts()} ${moduleTag(mod)} ${c.yellow('⚠')} ${c.yellow(msg)}${kv(pairs)}`)
}

function error(mod, msg, pairs) {
  console.error(`${ts()} ${moduleTag(mod)} ${c.red('✗')} ${c.red(msg)}${kv(pairs)}`)
}

// Eventos de campanha — destaque visual
function campaign(mod, msg, pairs) {
  console.log(`${ts()} ${moduleTag(mod)} ${c.blue('◈')} ${c.bold(msg)}${kv(pairs)}`)
}

// Rate limiter / AIMD — destaque amarelo/vermelho
function rate(mod, msg, pairs) {
  console.log(`${ts()} ${moduleTag(mod)} ${c.yellow('⟳')} ${c.yellow(msg)}${kv(pairs)}`)
}

// Startup de serviço
function boot(mod, msg, pairs) {
  separator()
  console.log(`${ts()} ${moduleTag(mod)} ${c.green('🚀')} ${c.bold(c.green(msg))}${kv(pairs)}`)
  separator()
}

module.exports = { ok, info, warn, error, campaign, rate, boot, separator, kv }
