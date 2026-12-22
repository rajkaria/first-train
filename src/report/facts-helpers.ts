export type Obj = Record<string, unknown>;

export function obj(value: unknown): Obj | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Obj) : null;
}

export function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function str(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

export function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function roundUsd(value: number): number {
  return Number(value.toFixed(4));
}

export function strings(value: unknown): string[] {
  return arr(value).map((item) => str(item)).filter((item) => item !== '');
}

export function carId(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'string') return String(value);
  const record = obj(value);
  if (record === null) return '';
  const id = str(record.id);
  if (id !== '') return id;
  const numbers = arr(record.numbers).map((item) => str(item)).filter((item) => item !== '');
  if (numbers.length > 0) return numbers.join('+');
  return str(record.number);
}

export function idNumbers(id: string): number[] {
  const out: number[] = [];
  for (const part of id.split('+')) {
    if (/^\d+$/.test(part.trim())) out.push(Number(part.trim()));
  }
  return out;
}
