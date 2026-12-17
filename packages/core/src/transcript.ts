/**
 * Meeting transcripts and dictated debriefs: plain-text helpers shared by the
 * server and the browser. A transcript can arrive as a WebVTT or SRT caption
 * file (Zoom, Meet), as a Granola or Wispr Flow export, or as pasted text.
 */

const TIMING =
  /^\s*(\d{1,2}:)?\d{1,2}:\d{2}([.,]\d{1,3})?\s*-->\s*(\d{1,2}:)?\d{1,2}:\d{2}([.,]\d{1,3})?.*$/;
const CUE_NUMBER = /^\s*\d+\s*$/;
const BARE_TIME = /^\s*\[?\(?(\d{1,2}:)?\d{1,2}:\d{2}\)?\]?\s*$/;
const LEADING_TIME = /^\s*\[?\(?(\d{1,2}:)?\d{1,2}:\d{2}([.,]\d{1,3})?\)?\]?\s*/;
/** `<v Sarah Chen>Hello` (WebVTT voice tags). */
const VOICE_TAG = /^<v(?:\.[\w.-]+)?\s+([^>]+)>(.*?)(?:<\/v>)?$/i;

/**
 * Strip caption-file noise (WEBVTT header, cue numbers, timings, voice tags)
 * and join consecutive lines from the same speaker. Plain text passes through
 * nearly untouched.
 */
export function cleanTranscript(input: string): string {
  const raw = (input ?? '').replace(/\r\n?/g, '\n').replace(/﻿/g, '');
  const isCaptions = /^\s*WEBVTT/.test(raw) || raw.split('\n').some((l) => TIMING.test(l));
  const lines: string[] = [];
  let skippingBlock = false;
  for (const original of raw.split('\n')) {
    let line = original.trimEnd();
    if (isCaptions) {
      if (/^\s*WEBVTT/.test(line)) continue;
      if (/^(NOTE|STYLE|REGION)\b/.test(line.trim())) {
        skippingBlock = true;
        continue;
      }
      if (skippingBlock) {
        if (!line.trim()) skippingBlock = false;
        continue;
      }
      if (TIMING.test(line) || CUE_NUMBER.test(line)) continue;
      const v = VOICE_TAG.exec(line.trim());
      if (v) line = `${v[1]!.trim()}: ${v[2]!.trim()}`;
      line = line.replace(/<\/?[^>]+>/g, '');
    } else {
      if (BARE_TIME.test(line)) continue;
      line = line.replace(LEADING_TIME, '');
    }
    lines.push(line.trim());
  }

  // Join caption fragments: a line with no speaker continues the one before.
  const out: string[] = [];
  let lastSpeaker: string | null = null;
  for (const line of lines) {
    if (!line) {
      if (!isCaptions && out.length && out[out.length - 1] !== '') out.push('');
      continue;
    }
    const sp = speakerOf(line);
    if (isCaptions && out.length) {
      if (sp && sp.name === lastSpeaker) {
        out[out.length - 1] += ` ${sp.text}`;
        continue;
      }
      if (!sp) {
        out[out.length - 1] += ` ${line}`;
        continue;
      }
    }
    out.push(line);
    if (sp) lastSpeaker = sp.name;
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SPEAKER =
  /^([A-Z][\p{L}\p{N}'’.-]*(?:\s+[A-Z][\p{L}\p{N}'’.-]*){0,3})\s*(?:\(\d{1,2}:\d{2}(?::\d{2})?\))?\s*:\s+(.*)$/u;
const NOT_A_SPEAKER = new Set([
  'note',
  'notes',
  'summary',
  'action items',
  'next steps',
  'agenda',
  'decision',
  'decisions',
  'todo',
  'to do',
  'q',
  'a',
  'question',
  'answer',
  'me',
  'speaker',
  'unknown',
  'http',
  'https',
]);

function speakerOf(line: string): { name: string; text: string } | null {
  const m = SPEAKER.exec(line);
  if (!m) return null;
  const name = m[1]!.trim();
  if (NOT_A_SPEAKER.has(name.toLowerCase()) || /^Speaker\s*\d+$/i.test(name)) return null;
  return { name, text: m[2]!.trim() };
}

/**
 * The speakers named in a transcript ("Sarah Chen: …"), most lines first.
 * Generic labels ("Speaker 1", "Summary") are left out.
 */
export function transcriptSpeakers(text: string): string[] {
  const counts = new Map<string, number>();
  for (const line of (text ?? '').split('\n')) {
    const sp = speakerOf(line.trim());
    if (sp) counts.set(sp.name, (counts.get(sp.name) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, n]) => n >= 1)
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name)
    .slice(0, 20);
}

/** Longest transcript sent to Claude or kept in a note, in characters. */
export const MAX_TRANSCRIPT_CHARS = 120_000;

/** Files the transcript box takes. */
export const TRANSCRIPT_FILE_TYPES =
  '.txt,.md,.markdown,.vtt,.srt,text/plain,text/markdown,text/vtt';
