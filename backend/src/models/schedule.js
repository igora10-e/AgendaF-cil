/** Regras puras de jornada (sem acesso a banco). Horários em America/Sao_Paulo. */
import { addDays, dayKey, parse } from '../config/time.js';

export { defaultSchedule } from '../services/providerService.js';

export const weekday = (value) => (parse(`${dayKey(value)}T12:00:00`).getUTCDay() + 6) % 7;

/** O intervalo [start,end) cabe no expediente do dia e não cruza a pausa? */
export function insideSchedule(schedule, start, end) {
  const key = dayKey(start);
  const day = schedule[weekday(start)];
  if (!day?.enabled || key !== dayKey(end)) return false;
  if (start < parse(`${key}T${day.start}`) || end > parse(`${key}T${day.end}`)) return false;
  if (
    day.has_break &&
    start < parse(`${key}T${day.break_end}`) &&
    end > parse(`${key}T${day.break_start}`)
  )
    return false;
  return true;
}

export { addDays, dayKey };
