const MAX_REPORT_BYTES = 30 * 1024 * 1024;

const STANDARD_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function normalizeName(name: string): string {
  return name.replace(/\\/g, '/').replace(/^\.\//, '');
}

function checkoutRoot(repo: string): string {
  const name = repo.slice(repo.indexOf('/') + 1);
  return `/home/runner/work/${name}/${name}/`;
}

function relativeFile(path: string, root: string): string {
  const clean = path.replace(/\\/g, '/');
  if (clean.startsWith(root)) return clean.slice(root.length);
  if (clean.startsWith('/')) return clean.slice(1);
  return clean.replace(/^\.\//, '');
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function testName(assertion: Record<string, unknown>): string {
  if (typeof assertion.fullName === 'string' && assertion.fullName.trim().length > 0) {
    return assertion.fullName.trim();
  }
  const parts: string[] = [];
  if (Array.isArray(assertion.ancestorTitles)) {
    for (const part of assertion.ancestorTitles) {
      if (typeof part === 'string' && part.length > 0) parts.push(part);
    }
  }
  if (typeof assertion.title === 'string' && assertion.title.length > 0) parts.push(assertion.title);
  return parts.join(' ');
}

function readJsonReport(root: unknown, repo: string): string[] | null {
  if (!isObject(root) || !Array.isArray(root.testResults)) return null;
  const base = checkoutRoot(repo);
  const failures: string[] = [];
  const seen = new Set<string>();
  const add = (line: string): void => {
    if (!seen.has(line)) {
      seen.add(line);
      failures.push(line);
    }
  };
  for (const result of root.testResults) {
    if (!isObject(result)) continue;
    const fileName = typeof result.name === 'string' ? relativeFile(result.name, base) : '';
    if (fileName.length === 0) continue;
    let failedTests = 0;
    if (Array.isArray(result.assertionResults)) {
      for (const assertion of result.assertionResults) {
        if (!isObject(assertion)) continue;
        if (assertion.status !== 'failed') continue;
        failedTests += 1;
        const name = testName(assertion);
        add(name.length > 0 ? `${fileName} > ${name}` : `${fileName} > (did not run)`);
      }
    }
    if (failedTests === 0 && result.status === 'failed') {
      add(`${fileName} > (did not run)`);
    }
  }
  return failures.length > 0 ? failures : null;
}

interface XmlTag {
  name: string;
  closing: boolean;
  selfClosing: boolean;
  attrs: Record<string, string>;
}

interface CaseInfo {
  file: string;
  className: string;
  name: string;
  suite: string;
  failed: boolean;
  skipped: boolean;
}

interface JunitState {
  stack: XmlTag[];
  suites: string[];
  current: CaseInfo | null;
  failures: string[];
  seen: Set<string>;
  root: string;
}

function isValidCode(code: number): boolean {
  return Number.isInteger(code) && code >= 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const hex = body.length > 1 && (body[1] === 'x' || body[1] === 'X');
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      return isValidCode(code) ? String.fromCodePoint(code) : whole;
    }
    return STANDARD_ENTITIES[body] ?? whole;
  });
}

function isNameChar(ch: string): boolean {
  return /[A-Za-z0-9_.:-]/.test(ch);
}

function skipSpace(xml: string, start: number): number {
  let j = start;
  while (j < xml.length && /\s/.test(xml[j]!)) j += 1;
  return j;
}

function readAttribute(xml: string, start: number): { name: string; value: string; next: number } {
  let j = start;
  const nameStart = j;
  while (j < xml.length && !/[\s=/>]/.test(xml[j]!)) j += 1;
  if (j === nameStart) throw new Error('bad xml');
  const name = xml.slice(nameStart, j);
  j = skipSpace(xml, j);
  if (xml[j] !== '=') throw new Error('bad xml');
  j = skipSpace(xml, j + 1);
  const quote = xml[j];
  if (quote !== '"' && quote !== "'") throw new Error('bad xml');
  j += 1;
  const valueStart = j;
  while (j < xml.length && xml[j] !== quote) j += 1;
  if (j >= xml.length) throw new Error('bad xml');
  return { name, value: decodeEntities(xml.slice(valueStart, j)), next: j + 1 };
}

function readTag(xml: string, start: number): { tag: XmlTag; next: number } {
  let j = start + 1;
  const closing = xml[j] === '/';
  if (closing) j += 1;
  const nameStart = j;
  while (j < xml.length && isNameChar(xml[j]!)) j += 1;
  if (j === nameStart) throw new Error('bad xml');
  const name = xml.slice(nameStart, j);
  const attrs: Record<string, string> = {};
  let selfClosing = false;
  for (;;) {
    j = skipSpace(xml, j);
    if (j >= xml.length) throw new Error('bad xml');
    if (xml[j] === '>') {
      j += 1;
      break;
    }
    if (xml[j] === '/' && xml[j + 1] === '>') {
      selfClosing = true;
      j += 2;
      break;
    }
    if (closing) throw new Error('bad xml');
    const attribute = readAttribute(xml, j);
    attrs[attribute.name] = attribute.value;
    j = attribute.next;
  }
  if (closing && selfClosing) throw new Error('bad xml');
  return { tag: { name, closing, selfClosing, attrs }, next: j };
}

function skipDeclaration(xml: string, start: number): number {
  let j = start + 2;
  let depth = 0;
  while (j < xml.length) {
    const ch = xml[j];
    if (ch === '[') depth += 1;
    else if (ch === ']') depth = Math.max(0, depth - 1);
    else if (ch === '>' && depth === 0) return j + 1;
    j += 1;
  }
  throw new Error('bad xml');
}

function skipUntil(xml: string, from: number, marker: string): number {
  const end = xml.indexOf(marker, from);
  if (end === -1) throw new Error('bad xml');
  return end + marker.length;
}

function readXmlTags(xml: string): XmlTag[] {
  const tags: XmlTag[] = [];
  let i = 0;
  while (i < xml.length) {
    const open = xml.indexOf('<', i);
    if (open === -1) break;
    if (xml.startsWith('<!--', open)) {
      i = skipUntil(xml, open + 4, '-->');
      continue;
    }
    if (xml.startsWith('<![CDATA[', open)) {
      i = skipUntil(xml, open + 9, ']]>');
      continue;
    }
    if (xml.startsWith('<?', open)) {
      i = skipUntil(xml, open + 2, '?>');
      continue;
    }
    if (xml.startsWith('<!', open)) {
      i = skipDeclaration(xml, open);
      continue;
    }
    const read = readTag(xml, open);
    tags.push(read.tag);
    i = read.next;
  }
  return tags;
}

function testcaseLine(info: CaseInfo, root: string): string {
  const file = info.file.trim();
  const className = info.className.trim();
  const name = info.name.trim();
  const source = file || className || info.suite.trim();
  const location = source.length > 0 ? relativeFile(source, root) : '';
  const sameFile =
    file.length > 0 &&
    (className === file || relativeFile(className, root) === relativeFile(file, root));
  let test = name;
  if (className.length > 0 && !sameFile && className !== source) {
    test = name.length > 0 ? `${className} ${name}` : className;
  } else if (test.length === 0) {
    test = className;
  }
  if (location.length > 0 && test.length > 0) return `${location} > ${test}`;
  return location || test || '(did not run)';
}

function openCase(state: JunitState, tag: XmlTag): void {
  if (state.current !== null) throw new Error('bad xml');
  if (tag.selfClosing) return;
  const suite = [...state.suites].reverse().find((item) => item.length > 0) ?? '';
  state.current = {
    file: tag.attrs.file ?? '',
    className: tag.attrs.classname ?? '',
    name: tag.attrs.name ?? '',
    suite,
    failed: false,
    skipped: false,
  };
}

function openTag(state: JunitState, tag: XmlTag): void {
  if (tag.name === 'testcase') openCase(state, tag);
  else if (tag.name === 'failure' || tag.name === 'error') {
    if (state.current !== null) state.current.failed = true;
  } else if (tag.name === 'skipped') {
    if (state.current !== null) state.current.skipped = true;
  }
  if (tag.name === 'testsuite' && !tag.selfClosing) state.suites.push(tag.attrs.name ?? '');
  if (!tag.selfClosing) state.stack.push(tag);
}

function closeTag(state: JunitState, tag: XmlTag): void {
  const open = state.stack.pop();
  if (!open || open.name !== tag.name) throw new Error('bad xml');
  if (tag.name === 'testsuite') state.suites.pop();
  if (tag.name !== 'testcase') return;
  const info = state.current;
  state.current = null;
  if (info === null || !info.failed || info.skipped) return;
  const line = testcaseLine(info, state.root);
  if (state.seen.has(line)) return;
  state.seen.add(line);
  state.failures.push(line);
}

export function parseJunitXml(xml: string, repo: string): string[] | null {
  try {
    const tags = readXmlTags(xml);
    if (tags.length === 0) return null;
    const state: JunitState = {
      stack: [],
      suites: [],
      current: null,
      failures: [],
      seen: new Set(),
      root: checkoutRoot(repo),
    };
    for (const tag of tags) {
      if (tag.closing) closeTag(state, tag);
      else openTag(state, tag);
    }
    if (state.stack.length > 0 || state.current !== null) return null;
    return state.failures.length > 0 ? state.failures : null;
  } catch {
    return null;
  }
}

export function readReportFile(bytes: Uint8Array, reportPath: string, repo: string): string[] | null {
  if (bytes.byteLength > MAX_REPORT_BYTES) return null;
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (normalizeName(reportPath).toLowerCase().endsWith('.xml')) return parseJunitXml(text, repo);
  try {
    return readJsonReport(JSON.parse(text) as unknown, repo);
  } catch {
    return null;
  }
}
