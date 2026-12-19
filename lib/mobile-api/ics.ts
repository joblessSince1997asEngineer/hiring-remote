import type { Interview, Job } from '@prisma/client'
import { invalidState } from './errors'

const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const escapeIcs = (s: string) =>
  s.replace(/\\/g, '\\\\').replace(/,/g, '\\,').replace(/;/g, '\;').replace(/\r?\n/g, '\\n')

/** Lines longer than 75 octets must be folded (RFC 5545 §3.1). */
function fold(line: string): string {
  const out: string[] = []
  let rest = line
  while (Buffer.byteLength(rest, 'utf8') > 75) {
    let cut = 75
    while (Buffer.byteLength(rest.slice(0, cut), 'utf8') > 75) cut--
    out.push(rest.slice(0, cut))
    rest = ' ' + rest.slice(cut)
  }
  out.push(rest)
  return out.join('\r\n')
}

/**
 * The same calendar file the website offers ("Add to calendar"): a 1-hour
 * event with reminders 24 h and 1 h before. `notes` are the notes meant for
 * whoever downloads it.
 */
export function interviewIcs(interview: Interview & { job: Job | null }, notes: string | null): Response {
  if (!interview.scheduledDate || interview.status === 'cancelled') {
    throw invalidState('This interview has no scheduled time yet.')
  }
  const start = new Date(interview.scheduledDate)
  const end = new Date(start.getTime() + 60 * 60 * 1000)
  const summary = `Interview: ${interview.job?.title || 'Interview'}${interview.job?.company ? ` @ ${interview.job.company}` : ''}`
  const description = [notes ? `Notes: ${notes}` : '', interview.videoLink ? `Video call: ${interview.videoLink}` : '']
    .filter(Boolean)
    .join('\n\n')

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Remote Hirring//Interview//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:interview-${interview.id}@remotehirring.com`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${escapeIcs(summary)}`,
    `DESCRIPTION:${escapeIcs(description)}`,
    interview.videoLink ? `LOCATION:${escapeIcs(interview.videoLink)}` : '',
    'STATUS:CONFIRMED',
    'BEGIN:VALARM',
    'TRIGGER:-PT24H',
    'ACTION:DISPLAY',
    'DESCRIPTION:Interview reminder',
    'END:VALARM',
    'BEGIN:VALARM',
    'TRIGGER:-PT1H',
    'ACTION:DISPLAY',
    'DESCRIPTION:Interview starting soon',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .filter(Boolean)
    .map(fold)
    .join('\r\n')

  return new Response(ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="interview-${interview.id.slice(-6)}.ics"`,
      'Cache-Control': 'no-store',
    },
  })
}
