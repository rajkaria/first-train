import { describe, expect, it } from 'vitest';
import { parseJunitXml, readReportFile } from '../src/train/report-file.js';

const REPO = 'acme/app';
const ROOT = '/home/runner/work/app/app/';

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe('report-file JUnit XML', () => {
  it('lists failing tests with failure or error and ignores skipped ones', () => {
    const xml = `<testsuites>
      <testsuite name="unit" tests="4" failures="2">
        <testcase classname="test/a.test.ts" name="adds &amp; &#65; &#x42;" file="${ROOT}test/a.test.ts">
          <failure message="expected 3">boom</failure>
        </testcase>
        <testcase classname="test/a.test.ts" name="works" file="${ROOT}test/a.test.ts" />
        <testcase classname="test/a.test.ts" name="throws" file="${ROOT}test/a.test.ts">
          <error type="Error">bad</error>
        </testcase>
        <testcase classname="test/a.test.ts" name="skipped one" file="${ROOT}test/a.test.ts">
          <skipped />
        </testcase>
      </testsuite>
    </testsuites>`;
    expect(parseJunitXml(xml, REPO)).toEqual([
      'test/a.test.ts > adds & A B',
      'test/a.test.ts > throws',
    ]);
    expect(readReportFile(bytes(xml), 'junit.xml', REPO)).toEqual([
      'test/a.test.ts > adds & A B',
      'test/a.test.ts > throws',
    ]);
  });

  it('finds testcases inside nested suites', () => {
    const xml = `<testsuites>
      <testsuite name="outer">
        <testsuite name="inner">
          <testcase classname="suite.inner" name="fails" file="test/b.test.ts">
            <failure message="nope" />
          </testcase>
          <testcase classname="suite.inner" name="skipped" file="test/b.test.ts">
            <skipped />
          </testcase>
        </testsuite>
      </testsuite>
      <testsuite name="test/c.test.ts">
        <testcase name="plain"><error /></testcase>
      </testsuite>
    </testsuites>`;
    expect(parseJunitXml(xml, REPO)).toEqual([
      'test/b.test.ts > suite.inner fails',
      'test/c.test.ts > plain',
    ]);
  });

  it('returns null for broken XML without throwing', () => {
    expect(parseJunitXml('<testsuite><testcase name="a" file="test/a.test.ts"><failure>', REPO)).toBeNull();
    expect(parseJunitXml('not xml at all', REPO)).toBeNull();
    expect(parseJunitXml('<testsuite><testcase name=oops></testcase></testsuite>', REPO)).toBeNull();
    expect(parseJunitXml('<testsuite></wrong></testsuite>', REPO)).toBeNull();
    expect(parseJunitXml('<testsuite><testcase name="a" file="test/a.test.ts"/></testsuite>', REPO)).toBeNull();
    expect(readReportFile(bytes('<testsuite><testcase'), 'junit.xml', REPO)).toBeNull();
  });

  it('does not expand custom entities or blow up on an entity bomb', () => {
    const entities = Array.from({ length: 12 }, (_, i) => `<!ENTITY e${i} "${'x'.repeat(20)}">`).join('');
    const xml = `<!DOCTYPE testsuite [${entities}]>
      <testsuite><testcase classname="test/a.test.ts" name="&e0; &amp; &#65;" file="test/a.test.ts"><failure /></testcase></testsuite>`;
    const start = Date.now();
    const failures = parseJunitXml(xml, REPO);
    expect(Date.now() - start).toBeLessThan(1000);
    expect(failures).toEqual(['test/a.test.ts > &e0; & A']);
    expect(failures?.[0]).not.toContain('xxxxxxxx');
  });

  it('still reads JSON reports for other file names', () => {
    const report = {
      testResults: [
        {
          name: `${ROOT}test/a.test.ts`,
          status: 'failed',
          assertionResults: [{ fullName: 'math adds', status: 'failed' }],
        },
      ],
    };
    expect(readReportFile(bytes(JSON.stringify(report)), 'report.json', REPO)).toEqual([
      'test/a.test.ts > math adds',
    ]);
    expect(readReportFile(bytes('{'), 'report.json', REPO)).toBeNull();
  });
});
