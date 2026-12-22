import { describe, expect, it } from 'vitest'
import { checkFile, formatFileSize } from './file-checks.ts'
import { MAX_FILE_BYTES } from './filesApi.ts'

describe('formatFileSize', () => {
  it('uses bytes, KB, MB and drops a useless .0', () => {
    expect(formatFileSize(1)).toBe('1 B')
    expect(formatFileSize(1023)).toBe('1023 B')
    expect(formatFileSize(1024)).toBe('1 KB')
    expect(formatFileSize(1536)).toBe('1.5 KB')
    expect(formatFileSize(1_234_567)).toBe('1.2 MB')
    expect(formatFileSize(MAX_FILE_BYTES)).toBe('25 MB')
  })

  it('picks the unit after rounding, so it never reads 1024 KB', () => {
    expect(formatFileSize(1_048_575)).toBe('1 MB')
    expect(formatFileSize(1_048_064)).toBe('1023.5 KB')
    expect(formatFileSize(1_073_741_823)).toBe('1 GB')
    expect(formatFileSize(1_073_741_824 * 3)).toBe('3 GB')
  })
})

describe('checkFile', () => {
  it('maps the extension to the kind and the canonical content type, whatever the case', () => {
    expect(checkFile({ name: 'Graphs.pdf', size: 10 })).toEqual({ ok: true, kind: 'pdf', contentType: 'application/pdf' })
    expect(checkFile({ name: 'Old.DOC', size: 10 })).toEqual({ ok: true, kind: 'doc', contentType: 'application/msword' })
    expect(checkFile({ name: 'Essay.Docx', size: 10 })).toMatchObject({ ok: true, kind: 'docx' })
  })

  it('accepts the smallest and the largest allowed size', () => {
    expect(checkFile({ name: 'a.pdf', size: 1 }).ok).toBe(true)
    expect(checkFile({ name: 'a.pdf', size: MAX_FILE_BYTES }).ok).toBe(true)
  })

  it('refuses other extensions, no extension and a missing name', () => {
    for (const name of ['notes.txt', 'archive.pdf.zip', 'pdf', 'photo.png', 'Makefile']) {
      expect(checkFile({ name, size: 10 })).toEqual({
        ok: false,
        message: 'Only PDF, DOC and DOCX files can be attached.',
      })
    }
    expect(checkFile({ name: '.pdf', size: 10 })).toMatchObject({ ok: false })
  })

  it('refuses empty and oversize files with a message that says why', () => {
    expect(checkFile({ name: 'a.pdf', size: 0 })).toEqual({ ok: false, message: 'This file is empty.' })
    expect(checkFile({ name: 'a.pdf', size: MAX_FILE_BYTES + 1 })).toEqual({
      ok: false,
      message: 'This file is too large. The limit is 25 MB per file.',
    })
  })

  it('counts characters like the server (NFC, trimmed, code points), not UTF-16 units', () => {
    // 251 emoji are 502 UTF-16 units but 251 characters: 255 with ".pdf".
    expect(checkFile({ name: `${'😀'.repeat(251)}.pdf`, size: 10 }).ok).toBe(true)
    expect(checkFile({ name: `${'😀'.repeat(252)}.pdf`, size: 10 }).ok).toBe(false)
    // "é" written as e + combining accent is two units, one character after NFC.
    expect(checkFile({ name: `${'é'.repeat(251)}.pdf`, size: 10 }).ok).toBe(true)
    // Spaces around the name are trimmed first.
    expect(checkFile({ name: `  ${'a'.repeat(251)}.pdf  `, size: 10 }).ok).toBe(true)
  })

  it('refuses names longer than 255 characters', () => {
    expect(checkFile({ name: `${'a'.repeat(251)}.pdf`, size: 10 }).ok).toBe(true)
    expect(checkFile({ name: `${'a'.repeat(252)}.pdf`, size: 10 })).toMatchObject({
      ok: false,
      message: expect.stringContaining('255'),
    })
  })
})
