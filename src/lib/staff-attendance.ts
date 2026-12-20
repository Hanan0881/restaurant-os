export type Shift = { name: string; start: string; end: string };
export type AttendanceStatus = 'Present' | 'Absent' | 'Late' | 'On leave' | 'Day off';

export const shiftPresets: Shift[] = [
  { name: 'Morning', start: '09:00', end: '17:00' },
  { name: 'Evening', start: '16:00', end: '00:00' },
  { name: 'Night', start: '22:00', end: '06:00' },
  { name: 'Full day', start: '09:00', end: '22:00' },
];

export function shiftMinutes(start: string, end: string): number | null {
  const parse = (value: string) => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
    const [hours, minutes] = value.split(':').map(Number);
    return hours * 60 + minutes;
  };
  const a = parse(start), b = parse(end);
  if (a === null || b === null || a === b) return null;
  return (b - a + 1440) % 1440;
}
