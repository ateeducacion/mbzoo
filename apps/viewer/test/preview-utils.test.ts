import { describe, expect, test } from 'bun:test'

import {
  ALLOWED_URI_REGEXP,
  contentKind,
  decodeRefPath,
  formatBytes,
  formatDate,
  formatNumber,
  guessMime,
  H5P_CSP,
  injectCsp,
  injectHead,
  pageNavScript,
  parseNavigationRequest,
  placeholderizeEmbeds,
  resolveRelative,
  SANDBOX_CSP,
  SCORM_CSP,
  splitBytes,
  splitRef,
} from '../src/lib/preview-utils.ts'

describe('formatBytes', () => {
  test('scales units', () => {
    expect(formatBytes(512, 'en')).toBe('512\u00a0B')
    expect(formatBytes(2048, 'en')).toBe('2\u00a0KB')
    expect(formatBytes(5.25 * 1024 * 1024, 'en')).toBe('5.3\u00a0MB')
    expect(formatBytes(3 * 1024 ** 3, 'es')).toBe('3\u00a0GB')
    expect(formatBytes(1024 ** 5, 'en')).toBe('1,024\u00a0TB')
  })

  test('uses octets in French (Mo, Go, To)', () => {
    expect(formatBytes(512, 'fr')).toBe('512\u00a0o')
    expect(formatBytes(2048, 'fr')).toBe('2\u00a0Ko')
    expect(formatBytes(5.5 * 1024 * 1024, 'fr')).toBe('5,5\u00a0Mo')
    expect(formatBytes(3 * 1024 ** 3, 'fr')).toBe('3\u00a0Go')
    expect(formatBytes(2 * 1024 ** 4, 'fr-CA')).toBe('2\u00a0To')
  })

  test('splits value and unit for the summary tile', () => {
    expect(splitBytes(5.5 * 1024 * 1024, 'fr')).toEqual({ value: '5,5', unit: 'Mo' })
  })
})

describe('formatNumber', () => {
  test('groups digits and picks the decimal mark for the UI language', () => {
    expect(formatNumber(1234, 'en')).toBe('1,234')
    expect(formatNumber(1234, 'es')).toBe('1234')
    expect(formatNumber(12345, 'es')).toBe('12.345')
    expect(formatNumber(12345, 'fr')).toBe('12\u202f345')
    expect(formatNumber(48.25, 'en', 1)).toBe('48.3')
    expect(formatNumber(48.25, 'es', 1)).toBe('48,3')
    expect(formatNumber(48.25, 'fr', 1)).toBe('48,3')
  })

  test('drops fraction digits by default and never prints NaN', () => {
    expect(formatNumber(7.9, 'en')).toBe('8')
    expect(formatNumber(Number.NaN, 'en')).toBe('')
  })
})

describe('formatDate', () => {
  test('names the month in the UI language, including a regional tag', () => {
    expect(formatDate(1700000000, 'en')).toBe('14 Nov 2023')
    expect(formatDate(1700000000, 'es')).toBe('14 nov 2023')
    expect(formatDate(1700000000, 'fr')).toBe('14 nov. 2023')
    expect(formatDate(1700000000, 'fr-FR')).toBe('14 nov. 2023')
  })
})

describe('guessMime', () => {
  test('maps known extensions and falls back to octet-stream', () => {
    expect(guessMime('a.PDF')).toBe('application/pdf')
    expect(guessMime('photo.jpeg')).toBe('image/jpeg')
    expect(guessMime('data.bin')).toBe('application/octet-stream')
    expect(guessMime('noextension')).toBe('application/octet-stream')
  })
})

describe('injectCsp', () => {
  test('injects into existing head', () => {
    const out = injectCsp('<html><head><title>t</title></head></html>', SANDBOX_CSP)
    expect(out).toContain('<meta http-equiv="Content-Security-Policy"')
    expect(out.indexOf('<meta')).toBeLessThan(out.indexOf('<title>'))
  })
  test('wraps headless documents and bare fragments', () => {
    expect(injectCsp('<html><body>x</body></html>', 'csp')).toContain('<head>')
    expect(injectCsp('<p>frag</p>', 'csp').startsWith('<meta')).toBe(true)
  })
})

describe('resolveRelative', () => {
  test('resolves sibling, subdirectory, parent and absolute refs', () => {
    expect(resolveRelative('', 'css/site.css')).toBe('css/site.css')
    expect(resolveRelative('pages/', './img/a.png')).toBe('pages/img/a.png')
    expect(resolveRelative('pages/deep/', '../shared/x.js')).toBe('pages/shared/x.js')
    expect(resolveRelative('pages/', '/top.css')).toBe('top.css')
  })
})

describe('sandbox CSP invariants', () => {
  // H5P_CSP is intentionally a separate, narrower constant (ADR-0018). These
  // lock what both must always deny, so widening one for archive HTML cannot
  // silently widen what backup-provided H5P code may load.
  for (const [name, csp] of [
    ['SANDBOX_CSP', SANDBOX_CSP],
    ['H5P_CSP', H5P_CSP],
  ] as const) {
    test(`${name} denies network egress, framing and form posts`, () => {
      expect(csp).toContain("default-src 'none'")
      expect(csp).toContain("connect-src 'none'")
      expect(csp).toContain("frame-src 'none'")
      expect(csp).toContain("form-action 'none'")
      expect(csp).not.toContain('*')
      expect(csp).not.toMatch(/https?:/)
    })
  }

  test('H5P_CSP exceeds SANDBOX_CSP only by unsafe-eval in script-src', () => {
    const sources = (csp: string, directive: string): string[] =>
      csp
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith(`${directive} `))
        ?.slice(directive.length + 1)
        .split(/\s+/) ?? []
    // The one permitted widening: real H5P content types (MultiChoice,
    // QuestionSet, InteractiveVideo) evaluate strings during attach, and the
    // player runs on an opaque origin with no network, storage or parent
    // access — so eval grants no reach (ADR-0031, same argument as ADR-0032).
    // Everything else must stay within SANDBOX_CSP.
    for (const directive of ['img-src', 'style-src', 'script-src', 'media-src', 'font-src']) {
      const wide = new Set(sources(SANDBOX_CSP, directive))
      if (directive === 'script-src') wide.add("'unsafe-eval'")
      for (const source of sources(H5P_CSP, directive)) {
        expect(`${directive}:${source}`).toBe(
          `${directive}:${wide.has(source) ? source : '<not allowed by SANDBOX_CSP>'}`,
        )
      }
    }
    expect(sources(H5P_CSP, 'script-src')).toContain("'unsafe-eval'")
    expect(H5P_CSP).toContain("connect-src 'none'")
  })
})

describe('splitRef', () => {
  test('separates path, query and fragment', () => {
    expect(splitRef('page2.html')).toEqual({ path: 'page2.html', hash: '' })
    expect(splitRef('page2.html#deep')).toEqual({ path: 'page2.html', hash: '#deep' })
    expect(splitRef('page2.html?v=1#deep')).toEqual({ path: 'page2.html', hash: '#deep' })
    expect(splitRef('#top')).toEqual({ path: '', hash: '#top' })
  })
})

describe('resolveRelative with query and fragment', () => {
  test('drops both so a file record can match', () => {
    expect(resolveRelative('/site/', 'page2.html#deep')).toBe('site/page2.html')
    expect(resolveRelative('/site/', '../other/page2.html?v=1')).toBe('other/page2.html')
  })
})

describe('parseNavigationRequest', () => {
  const TOKEN = 'a5f1c3d2-0000-4000-8000-000000000000'
  const ok = { source: 'mbzoo', type: 'navigate', token: TOKEN, page: 'page2.html' }

  test('accepts a well-formed MBZoo navigation message', () => {
    expect(parseNavigationRequest(ok, TOKEN)).toBe('page2.html')
  })

  test('rejects hostile shapes', () => {
    expect(parseNavigationRequest(null, TOKEN)).toBeUndefined()
    expect(parseNavigationRequest(undefined, TOKEN)).toBeUndefined()
    expect(parseNavigationRequest('navigate', TOKEN)).toBeUndefined()
    expect(parseNavigationRequest(42, TOKEN)).toBeUndefined()
    expect(parseNavigationRequest([], TOKEN)).toBeUndefined()
    expect(parseNavigationRequest({ ...ok, source: undefined }, TOKEN)).toBeUndefined()
    expect(parseNavigationRequest({ ...ok, source: 'other' }, TOKEN)).toBeUndefined()
    expect(parseNavigationRequest({ ...ok, type: 'exec' }, TOKEN)).toBeUndefined()
    expect(parseNavigationRequest({ ...ok, page: 42 }, TOKEN)).toBeUndefined()
    expect(parseNavigationRequest({ ...ok, page: '' }, TOKEN)).toBeUndefined()
    expect(parseNavigationRequest({ ...ok, page: 'a'.repeat(513) }, TOKEN)).toBeUndefined()
  })

  test('refuses a message that does not echo this document token', () => {
    // The document a hostile frame navigated itself to keeps the same
    // WindowProxy, but never saw the token (ADR-0022).
    expect(parseNavigationRequest({ ...ok, token: 'wrong' }, TOKEN)).toBeUndefined()
    const { token: _dropped, ...withoutToken } = ok
    expect(parseNavigationRequest(withoutToken, TOKEN)).toBeUndefined()
    // An empty expected token never matches, so a render without one is inert.
    expect(parseNavigationRequest({ ...ok, token: '' }, '')).toBeUndefined()
  })

  test('is not fooled by a prototype-polluted payload', () => {
    const evil: unknown = JSON.parse(
      `{"__proto__":{"source":"mbzoo","type":"navigate","token":"${TOKEN}","page":"p.html"}}`,
    )
    expect(parseNavigationRequest(evil, TOKEN)).toBeUndefined()
  })
})

describe('decodeRefPath', () => {
  test('decodes percent-escapes and survives a malformed one', () => {
    expect(decodeRefPath('a%20b.html')).toBe('a b.html')
    expect(decodeRefPath('m%C3%A1quina.html')).toBe('máquina.html')
    // A lone % would make decodeURIComponent throw inside the message handler.
    expect(decodeRefPath('100%.html')).toBe('100%.html')
  })
})

describe('pageNavScript', () => {
  const TOKEN = 'a5f1c3d2-0000-4000-8000-000000000000'

  test('never breaks out of its own script element', () => {
    const script = pageNavScript(TOKEN)
    expect(script.match(/<\/script>/gi)).toHaveLength(1)
    expect(script.endsWith('</script>')).toBe(true)
  })

  test('asks the parent instead of navigating itself, and echoes the token', () => {
    const script = pageNavScript(TOKEN)
    expect(script).toContain('preventDefault')
    expect(script).toContain('postMessage')
    expect(script).toContain('data-mbz-page')
    expect(script).toContain(TOKEN)
  })

  test('a hostile token cannot terminate the script or inject syntax', () => {
    const script = pageNavScript('</script><img src=x onerror=alert(1)>')
    expect(script.match(/<\/script>/gi)).toHaveLength(1)
    expect(script.endsWith('</script>')).toBe(true)
  })

  test('only the live page attribute is a navigation hook, not the inert one', () => {
    expect(pageNavScript(TOKEN)).toContain('[data-mbz-page]')
  })

  test('the CSP meta precedes any script injected into a sandboxed page', () => {
    // injectHead prepends, so whatever is injected last ends up first. A
    // script placed before the CSP meta would run before the policy applied.
    const built = injectCsp(
      injectHead('<html><head></head><body></body></html>', pageNavScript(TOKEN)),
      SANDBOX_CSP,
    )
    expect(built.indexOf('Content-Security-Policy')).toBeLessThan(built.indexOf('<script'))
  })
})

describe('ALLOWED_URI_REGEXP', () => {
  const allows = (uri: string): boolean => ALLOWED_URI_REGEXP.test(uri)

  test('lets through the schemes MBZoo needs, including its own blob URLs', () => {
    expect(allows('blob:http://localhost/9f2c')).toBe(true)
    expect(allows('https://example.org/x')).toBe(true)
    expect(allows('mailto:someone@example.org')).toBe(true)
    // Relative references must survive: course HTML is full of them.
    expect(allows('../page.html')).toBe(true)
    expect(allows('#section')).toBe(true)
  })

  test('still refuses the schemes that execute', () => {
    // Widening the policy for blob: must not widen it for anything else —
    // this is the single sanitization path (ADR-0012).
    expect(allows('javascript:alert(1)')).toBe(false)
    expect(allows('JaVaScRiPt:alert(1)')).toBe(false)
    expect(allows('vbscript:msgbox(1)')).toBe(false)
    expect(allows('data:text/html,<script>alert(1)</script>')).toBe(false)
  })
})

describe('contentKind office MIME types (#51)', () => {
  test('names Word, slide and sheet MIME types by what they are', () => {
    const ooxml = 'application/vnd.openxmlformats-officedocument'
    const odf = 'application/vnd.oasis.opendocument'
    const kinds = [
      'application/msword',
      `${ooxml}.wordprocessingml.document`,
      `${odf}.text`,
      'application/vnd.ms-powerpoint',
      `${ooxml}.presentationml.presentation`,
      `${odf}.presentation`,
      'application/vnd.ms-excel',
      `${ooxml}.spreadsheetml.sheet`,
      `${odf}.spreadsheet`,
    ].map((mime) => contentKind(mime, 'stored'))
    expect(kinds).toEqual([
      'Document',
      'Document',
      'Document',
      'Slides',
      'Slides',
      'Slides',
      'Spreadsheet',
      'Spreadsheet',
      'Spreadsheet',
    ])
  })

  test('the MIME type still wins over a misleading extension', () => {
    expect(contentKind('application/vnd.ms-excel', 'report.docx')).toBe('Spreadsheet')
  })
})

describe('placeholderizeEmbeds', () => {
  const BLOB = 'blob:http://localhost/9f2c-1'
  const register = (): ((url: string) => string) => {
    let n = 0
    return () => `handle-${++n}`
  }

  test('promotes an embedded PDF the sanitizer would otherwise delete', () => {
    expect(
      placeholderizeEmbeds(
        `<object data="${BLOB}" type="application/pdf">alt</object>`,
        register(),
      ),
    ).toBe('<div data-mbz-embed="handle-1"></div>')
    expect(placeholderizeEmbeds(`<embed src="${BLOB}" type="application/pdf">`, register())).toBe(
      '<div data-mbz-embed="handle-1"></div>',
    )
    expect(placeholderizeEmbeds(`<iframe src="${BLOB}"></iframe>`, register())).toBe(
      '<div data-mbz-embed="handle-1"></div>',
    )
  })

  test('never writes the URL into the document', () => {
    // DOMPurify keeps data-* attributes, so a backup can author its own
    // data-mbz-embed. If the attribute held a URL, hydration would be
    // reading an attacker-chosen one out of the DOM.
    const out = placeholderizeEmbeds(`<object data="${BLOB}"></object>`, register())
    expect(out).not.toContain(BLOB)
    expect(out).not.toContain('blob:')
  })

  test('promotes a remote embed so it can be named rather than deleted', () => {
    // The sanitizer removes an <iframe> outright, so a page whose only
    // content is an embedded video reports itself empty. Promoting it lets
    // MBZoo say where the content lives. It is still never loaded: the
    // handle resolves to a link, and nothing is fetched (ADR-0009).
    expect(placeholderizeEmbeds('<iframe src="https://evil.example/x"></iframe>', register())).toBe(
      '<div data-mbz-embed="handle-1"></div>',
    )
  })

  test('leaves anything that is neither a stored file nor a remote target', () => {
    // Untouched here means still dropped by the sanitizer.
    const relative = '<object data="notes.pdf"></object>'
    expect(placeholderizeEmbeds(relative, register())).toBe(relative)
    const none = '<object type="application/pdf"></object>'
    expect(placeholderizeEmbeds(none, register())).toBe(none)
    // A scheme that executes must never become a link MBZoo builds.
    const script = '<object data="javascript:alert(1)"></object>'
    expect(placeholderizeEmbeds(script, register())).toBe(script)
    const protocolRelative = '<iframe src="//evil.example/x"></iframe>'
    expect(placeholderizeEmbeds(protocolRelative, register())).toBe(protocolRelative)
  })

  test('a hostile target cannot break out of the attribute it is written into', () => {
    const evil = '<object data="blob:x&quot; onload=&quot;alert(1)"></object>'
    expect(placeholderizeEmbeds(evil, register())).toBe(evil)
    const spaced = '<object data="blob:http://x/a b"></object>'
    expect(placeholderizeEmbeds(spaced, register())).toBe(spaced)
  })

  test('keeps surrounding content and handles several embeds', () => {
    const html = `<p>before</p><object data="${BLOB}"></object><p>after</p>`
    expect(placeholderizeEmbeds(html, register())).toBe(
      '<p>before</p><div data-mbz-embed="handle-1"></div><p>after</p>',
    )
  })
})

describe('SCORM_CSP', () => {
  test("differs from SANDBOX_CSP by 'unsafe-eval' in script-src and nothing else", () => {
    const parts = (csp: string): Map<string, string[]> =>
      new Map(
        csp
          .split(';')
          .map((p) => p.trim().split(/\s+/))
          .map(([name, ...sources]) => [name ?? '', sources]),
      )
    const base = parts(SANDBOX_CSP)
    const scorm = parts(SCORM_CSP)
    expect([...scorm.keys()]).toEqual([...base.keys()])
    for (const [name, sources] of base) {
      const got = scorm.get(name) ?? []
      if (name === 'script-src') expect(got).toEqual([...sources, "'unsafe-eval'"])
      else expect(got).toEqual(sources)
    }
    // The network stays shut: eval changes how package code may run, never what it may reach.
    expect(SCORM_CSP).toContain("connect-src 'none'")
    expect(SCORM_CSP).toContain("frame-src 'none'")
  })
})

describe('contentKind', () => {
  test('names a file by its MIME type first', () => {
    expect(contentKind('text/html', 'x')).toBe('Website')
    expect(contentKind('application/pdf', 'x')).toBe('PDF')
    expect(contentKind('IMAGE/PNG', 'x')).toBe('Image')
    expect(contentKind('video/mp4', 'x')).toBe('Video')
    expect(contentKind('audio/ogg', 'x')).toBe('Audio')
    expect(contentKind('application/zip', 'x')).toBe('Archive')
    expect(
      contentKind('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'x'),
    ).toBe('Document')
    expect(contentKind('application/vnd.ms-powerpoint', 'x')).toBe('Slides')
    expect(contentKind('application/vnd.ms-excel', 'x')).toBe('Spreadsheet')
    expect(contentKind('text/plain', 'x')).toBe('Text')
  })

  test('falls back to the extension when the MIME type says nothing', () => {
    const kinds = ['a.htm', 'a.PDF', 'a.h5p', 'a.elpx', 'a.elp', 'a.scorm', 'a.odt', 'a.pptx']
      .concat(['a.csv', 'a.md', 'a.json'])
      .map((name) => contentKind('', name))
    expect(kinds).toEqual([
      'Website',
      'PDF',
      'H5P package',
      'eXeLearning 4.x',
      'eXeLearning 2.x',
      'Archive',
      'Document',
      'Slides',
      'Spreadsheet',
      'Text',
      'Text',
    ])
  })

  test('anything else is a plain file', () => {
    expect(contentKind('application/octet-stream', 'blob.bin')).toBe('File')
    expect(contentKind('', 'noextension')).toBe('File')
  })
})
