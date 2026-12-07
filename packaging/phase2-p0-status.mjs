/** Materialize the Phase 2 P0 registry without upgrading missing evidence to a pass. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { PHASE2_PRODUCT_RELEASE, sanitizeError } from './phase2-delivery-lib.mjs'

const projectRoot = resolve(import.meta.dirname, '..')
const checklistPath = join(projectRoot, 'packaging/phase2-p0-checklist.json')
const defaultReportPath = join(projectRoot, 'reports/phase2-p0-status.json')

function projectPath(path) {
  const pathFromRoot = relative(projectRoot, resolve(path)).split(sep).join('/')
  if (pathFromRoot === '..' || pathFromRoot.startsWith('../')) {
    throw new Error('report path escapes the Roost project')
  }
  return pathFromRoot
}

function validateEvidence(item) {
  if (!Array.isArray(item.evidence)) {
    return ['evidence must be an array']
  }
  if (item.status !== 'passed') return []
  const errors = []
  if (item.evidence.length === 0) errors.push('passed item requires evidence')
  if (typeof item.verifiedAt !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T/u.test(item.verifiedAt)) {
    errors.push('passed item requires an ISO verifiedAt timestamp')
  }
  for (const evidence of item.evidence) {
    if (typeof evidence !== 'string' || evidence.trim() === '') {
      errors.push('evidence entries must be non-empty strings')
      continue
    }
    if (!/[/\\]/u.test(evidence) || /^[a-z]+:/iu.test(evidence)) continue
    if (!existsSync(join(projectRoot, evidence))) {
      errors.push(`evidence file is missing: ${evidence}`)
    }
  }
  return errors
}

function validateAutomationEvidence(item) {
  const errors = []
  if (item.automationEvidence !== undefined && !Array.isArray(item.automationEvidence)) {
    errors.push('automationEvidence must be an array')
    return errors
  }
  if (item.notes !== undefined && typeof item.notes !== 'string') {
    errors.push('notes must be a string')
  }
  for (const evidence of item.automationEvidence || []) {
    if (typeof evidence !== 'string' || evidence.trim() === '') {
      errors.push('automationEvidence entries must be non-empty strings')
      continue
    }
    if (!/[/\\]/u.test(evidence) || /^[a-z]+:/iu.test(evidence)) continue
    if (!existsSync(join(projectRoot, evidence))) {
      errors.push(`automation evidence file is missing: ${evidence}`)
    }
  }
  return errors
}

async function main() {
  const { values } = parseArgs({
    options: {
      report: { type: 'string' },
    },
    allowPositionals: false,
  })
  const reportPath = resolve(projectRoot, values.report ?? defaultReportPath)
  const reportRelative = projectPath(reportPath)
  const checklist = JSON.parse(readFileSync(checklistPath, 'utf8'))
  const report = {
    schemaVersion: 1,
    kind: 'roost-phase2-p0-status',
    recordedAt: new Date().toISOString(),
    timezone: 'Asia/Shanghai',
    candidateProductRelease: PHASE2_PRODUCT_RELEASE,
    status: 'not-verified',
    checklist: projectPath(checklistPath),
    automationSummary: checklist.automationSummary ?? null,
    summary: {},
    items: [],
    notVerified: [],
  }

  try {
    if (checklist.candidateProductRelease !== PHASE2_PRODUCT_RELEASE) {
      throw new Error('P0 checklist candidate release does not match the product candidate')
    }
    if (!Array.isArray(checklist.items) || checklist.items.length === 0) {
      throw new Error('P0 checklist has no items')
    }
    const ids = new Set()
    for (const item of checklist.items) {
      if (typeof item.id !== 'string' || item.id === '') {
        throw new Error('P0 checklist item id is missing')
      }
      if (ids.has(item.id)) throw new Error(`duplicate P0 item: ${item.id}`)
      ids.add(item.id)
      if (!['pending', 'blocked', 'passed'].includes(item.status)) {
        throw new Error(`invalid P0 status for ${item.id}: ${item.status}`)
      }
      const evidenceErrors = [
        ...validateEvidence(item),
        ...validateAutomationEvidence(item),
      ]
      const effectiveStatus = evidenceErrors.length === 0 ? item.status : 'blocked'
      report.items.push({
        id: item.id,
        group: item.group,
        label: item.label,
        status: effectiveStatus,
        evidence: item.evidence,
        automationEvidence: item.automationEvidence ?? [],
        notes: item.notes ?? '',
        verifiedAt: item.verifiedAt ?? null,
        errors: evidenceErrors,
      })
      if (effectiveStatus !== 'passed') {
        report.notVerified.push(item.id)
      }
    }
    report.summary = {
      total: report.items.length,
      passed: report.items.filter(item => item.status === 'passed').length,
      pending: report.items.filter(item => item.status === 'pending').length,
      blocked: report.items.filter(item => item.status === 'blocked').length,
    }
    report.status = report.notVerified.length === 0 ? 'passed' : 'not-verified'
  } catch (error) {
    report.status = 'failed'
    report.failure = sanitizeError(error, projectRoot)
  }

  mkdirSync(dirname(reportPath), { recursive: true })
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  process.stdout.write(`${JSON.stringify({
    status: report.status,
    report: reportRelative,
    summary: report.summary,
    notVerified: report.notVerified,
    failure: report.failure,
  })}\n`)
  if (report.status === 'failed') process.exitCode = 1
}

await main()
