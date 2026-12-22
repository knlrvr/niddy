// niddy never stores source code: records and maps name files, never hold their text. This
// module enforces that. Writers refuse a `sourcesContent` field (source maps carry one, so it's
// the likeliest way for source to slip in), and findSourceLeaks scans finished records and maps
// for any line of the files they name. `niddy doctor` runs the scan on the last run and the maps.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// A line this long with code punctuation in it is code, not a path, a title or a version.
// Shorter lines ("}", "return null;") are too common to say anything.
const MIN_LINE = 24;
const CODE = /[(){};=<>]/;

/** Throws if serialized JSON has a `sourcesContent` field anywhere. */
export function refuseSourcesContent(json: string, what: string): void {
  // In serialized JSON a quote inside a string is escaped, so this only matches a key.
  if (/"sourcesContent"\s*:/.test(json)) throw new Error(`niddy refused to write ${what}: it holds a sourcesContent field, and niddy never stores source code.`);
}

/** The lines of each file that would identify its text if they turned up somewhere. */
export function sourceLines(files: Map<string, string>): Map<string, string> {
  const lines = new Map<string, string>();
  for (const [file, text] of files) {
    text.split('\n').forEach((raw, i) => {
      const line = raw.trim();
      if (line.length >= MIN_LINE && CODE.test(line) && !lines.has(line)) lines.set(line, `${file}:${i + 1}`);
    });
  }
  return lines;
}

/**
 * Where a JSON value holds source: a `sourcesContent` key, or a string containing one of `lines`
 * (from sourceLines). Each leak is described by its JSON path.
 */
export function findSourceLeaks(value: unknown, lines: Map<string, string>): string[] {
  const leaks: string[] = [];
  const visit = (v: unknown, at: string) => {
    if (typeof v === 'string') {
      for (const [line, where] of lines) {
        if (v.includes(line)) {
          leaks.push(`${at || '(top)'} holds a line of ${where}`);
          return;
        }
      }
    } else if (Array.isArray(v)) {
      v.forEach((item, i) => visit(item, `${at}[${i}]`));
    } else if (v && typeof v === 'object') {
      for (const [key, item] of Object.entries(v)) {
        const here = at ? `${at}.${key}` : key;
        if (key === 'sourcesContent') leaks.push(`${here} is a sourcesContent field`);
        visit(key, `${here} (key)`);
        visit(item, here);
      }
    }
  };
  visit(value, '');
  return leaks;
}

// A URL's query and fragment can hold a token, a signed URL's signature or an API key, and the
// part before the host can hold a user name and password. niddy keeps neither.
const URL_PARTS = /\b([a-z][a-z0-9+.-]*:\/\/)(?:[^\s/?#@"'<>]*@)?([^\s?#"'<>]*)(?:[?#][^\s"'<>]*)?/gi;

/** `s` with every URL in it cut to its scheme, host and path. */
export function withoutUrlSecrets(s: string): string {
  return s.replace(URL_PARTS, '$1$2');
}

export type PrivacyScan = { records: number; maps: number; events: number; leaks: string[] };

/**
 * Scans the records in each `runDirs` and the maps in each `mapDirs` for source. The files they
 * name are read from `root`; a file that's gone can't be compared, and is skipped.
 */
export function scanForSource(root: string, runDirs: string[], mapDirs: string[]): PrivacyScan {
  const docs: { name: string; value: unknown; files: string[] }[] = [];
  let events = 0;
  for (const dir of runDirs.filter((d) => fs.existsSync(d))) {
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
      const value = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { touched?: string[]; executed?: string[]; evaluated?: string[] };
      docs.push({ name: path.join(dir, f), value, files: [...(value.touched ?? []), ...(value.executed ?? []), ...(value.evaluated ?? [])] });
    }
    // Event recordings hold console text and kept response bodies, so they're scanned too.
    const eventsDir = path.join(dir, 'events');
    if (fs.existsSync(eventsDir)) {
      for (const f of fs.readdirSync(eventsDir).filter((f) => f.endsWith('.json'))) {
        docs.push({ name: path.join(eventsDir, f), value: JSON.parse(fs.readFileSync(path.join(eventsDir, f), 'utf8')), files: [] });
        events++;
      }
    }
  }
  let maps = 0;
  for (const dir of mapDirs.filter((d) => fs.existsSync(d))) {
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json.gz'))) {
      const value = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString('utf8')) as { files?: Record<string, unknown> };
      docs.push({ name: path.join(dir, f), value, files: Object.keys(value.files ?? {}) });
      maps++;
    }
  }

  // Every document is checked against every file the run names, not only its own: a record
  // could hold the text of a file another test touched.
  const files = new Map<string, string>();
  for (const file of new Set(docs.flatMap((d) => d.files))) {
    const full = path.resolve(root, file);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) files.set(file, fs.readFileSync(full, 'utf8'));
  }
  const lines = sourceLines(files);
  const leaks = docs.flatMap((d) => findSourceLeaks(d.value, lines).map((l) => `${path.relative(root, d.name)}: ${l}`));
  return { records: docs.length - maps - events, maps, events, leaks };
}
