// One duration format for the whole frontend: minutes regrouped into days, hours and minutes, leaving out the parts
// that are zero. A day is 24 hours here (a plain regrouping of the minutes the server sends), not a working day.

const MINUTES_PER_DAY = 1440;

function split(totalMinutes) {
  const total = Math.max(0, Math.round(Math.abs(Number(totalMinutes))));
  return {
    days: Math.floor(total / MINUTES_PER_DAY),
    hours: Math.floor((total % MINUTES_PER_DAY) / 60),
    minutes: total % 60,
  };
}

/** 45 -> "45 min", 90 -> "1 h 30 min", 120 -> "2 h", 1500 -> "1 d 1 h", 17288 -> "12 d 8 min". */
export function dhmText(totalMinutes) {
  const { days, hours, minutes } = split(totalMinutes);
  const parts = [days && `${days} d`, hours && `${hours} h`, minutes && `${minutes} min`].filter(Boolean);
  if (!parts.length) return '0 min';
  return `${Number(totalMinutes) < 0 ? '-' : ''}${parts.join(' ')}`;
}

/** The same, in words: "1 day 2 hours 5 minutes", "4 hours", "1 minute". */
export function dhmWords(totalMinutes) {
  const { days, hours, minutes } = split(totalMinutes);
  const unit = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const parts = [days && unit(days, 'day'), hours && unit(hours, 'hour'), minutes && unit(minutes, 'minute')].filter(Boolean);
  return parts.length ? parts.join(' ') : '0 minutes';
}
