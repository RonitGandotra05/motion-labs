export interface CaptionCue {
  start: number;
  end: number;
  text: string;
}

const timestamp = '(\\d{2,}:[0-5]\\d:[0-5]\\d[,.]\\d{1,3})';
const cueTiming = new RegExp(`^${timestamp}\\s+-->\\s+${timestamp}(?:\\s+.*)?$`);
const fromTimestamp = (value: string) => {
  const [hours, minutes, seconds, fraction] = value.split(/[:,.]/);
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(`0.${fraction}`);
};

export function parseSrt(contents: string): CaptionCue[] {
  const normalized = contents.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) throw new Error('The subtitle file is empty.');
  return normalized.split(/\n[\t ]*\n+/).map((block, index) => {
    const lines = block.split('\n');
    if (/^\d+$/.test(lines[0].trim())) lines.shift();
    const timing = cueTiming.exec(lines.shift()?.trim() ?? '');
    const text = lines.join('\n').replace(/<\/?(?:i|b|u|font)(?:\s[^>]*)?>/gi, '').trim();
    if (!timing || !text) throw new Error(`Subtitle cue ${index + 1} is missing its time range or text.`);
    const start = fromTimestamp(timing[1]);
    const end = fromTimestamp(timing[2]);
    if (!Number.isFinite(end) || end <= start) throw new Error(`Subtitle cue ${index + 1} must end after it starts.`);
    return { start, end, text };
  }).sort((a, b) => a.start - b.start || a.end - b.end);
}

function toTimestamp(time: number) {
  const ms = Math.max(0, Math.round(time * 1000));
  const pad = (value: number, size = 2) => String(value).padStart(size, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

export function formatSrt(cues: CaptionCue[]) {
  return cues.filter(cue => cue.text.trim() && Number.isFinite(cue.start) && Number.isFinite(cue.end) &&
    Math.round(cue.end * 1000) > Math.round(cue.start * 1000))
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .map((cue, index) => `${index + 1}\n${toTimestamp(cue.start)} --> ${toTimestamp(cue.end)}\n${cue.text.trim().replace(/\n\s*\n/g, '\n')}\n`)
    .join('\n');
}

export const captionFontSize = (frameHeight: number, size?: number) => frameHeight * (size ?? 44) / 1080;
